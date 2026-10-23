// Google Drive sync. The tracker is mirrored to one file in the account's hidden
// Chrono app folder (drive.appdata scope: Chrono can only see its own file).
//
// Change detection uses Integrity.contentHash, which ignores save metadata, so the
// question for every sync is simply: which side differs from the content both
// sides last agreed on (lastSyncedHash)?
//   neither    -> nothing to do          local only -> upload
//   remote only-> download and apply     both       -> ask (the loser is kept)
// Nothing is ever overwritten without a recovery copy: pulls go through the
// repository's protected snapshot, and a kept-local conflict saves Drive's copy
// to the drive-conflicts folder.
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const REVOKE_URL = 'https://oauth2.googleapis.com/revoke';
const DRIVE = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
const SCOPE = 'https://www.googleapis.com/auth/drive.appdata';
const FILE_NAME = 'chrono-tracker.json';
const FILE_FIELDS = 'id,name,modifiedTime,size,appProperties';
const AUTH_TIMEOUT_MS = 5 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 30_000;

const base64url = buffer => Buffer.from(buffer).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

class DriveError extends Error {
  constructor(message, { status = 0, code = '' } = {}) { super(message); this.status = status; this.code = code; }
}

function createDriveSync({
  userDataPath,
  bundledCredentialsPath = null,
  Integrity,
  getRepository,
  getWindow = () => null,
  openExternal = async () => {},
  showMessageBox = async () => ({ response: 2 }),
  encrypt = value => Buffer.from(String(value), 'utf8').toString('base64'),
  decrypt = value => Buffer.from(String(value), 'base64').toString('utf8'),
  fetchImpl = globalThis.fetch,
  onApplied = () => {},
  onStatus = () => {},
  log = () => {},
  appVersion = 'unknown',
  hostname = os.hostname(),
}) {
  const statePath = path.join(userDataPath, 'drive-sync.json');
  const conflictsPath = path.join(userDataPath, 'drive-conflicts');
  let state = readState();
  let accessToken = null;
  let accessTokenExpiresAt = 0;
  let queue = Promise.resolve();
  let busy = false;
  let connecting = null;

  function readState() {
    try { const parsed = JSON.parse(fs.readFileSync(statePath, 'utf8')); return parsed && typeof parsed === 'object' ? parsed : {}; }
    catch { return {}; }
  }
  function writeState(patch) {
    state = { ...state, ...patch };
    const temporary = `${statePath}.tmp-${process.pid}-${crypto.randomUUID()}`;
    fs.mkdirSync(userDataPath, { recursive: true });
    fs.writeFileSync(temporary, `${JSON.stringify(state, null, 2)}\n`);
    fs.renameSync(temporary, statePath);
    emitStatus();
  }

  function bundledCredentials() {
    if (!bundledCredentialsPath) return null;
    try {
      const raw = JSON.parse(fs.readFileSync(bundledCredentialsPath, 'utf8'));
      const source = raw.installed || raw.web || raw;
      return source.client_id ? { clientId: String(source.client_id), clientSecret: String(source.client_secret || '') } : null;
    } catch { return null; }
  }
  function credentials() {
    if (state.clientId) return { clientId: state.clientId, clientSecret: state.clientSecretEnc ? decrypt(state.clientSecretEnc) : '' };
    return bundledCredentials();
  }
  function refreshToken() { try { return state.refreshTokenEnc ? decrypt(state.refreshTokenEnc) : null; } catch { return null; } }

  function status() {
    return {
      configured: Boolean(credentials()?.clientId),
      bundledCredentials: Boolean(bundledCredentials()),
      clientId: state.clientId || '',
      connected: Boolean(state.refreshTokenEnc),
      email: state.email || null,
      name: state.name || null,
      autoSync: state.autoSync !== false,
      lastSyncAt: state.lastSyncAt || null,
      lastAction: state.lastAction || null,
      lastError: state.lastError || null,
      conflict: Boolean(state.conflict),
      busy: busy || Boolean(connecting),
      remoteModifiedTime: state.remoteModifiedTime || null,
    };
  }
  function emitStatus() { try { onStatus(status()); } catch { /* status listeners are best-effort */ } }

  // ---------- HTTP ----------
  async function request(url, { method = 'GET', headers = {}, body, auth = true, raw = false } = {}) {
    const send = async () => {
      const token = auth ? await getAccessToken() : null;
      const response = await fetchImpl(url, {
        method, body,
        headers: { ...headers, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      return response;
    };
    let response = await send();
    if (auth && response.status === 401) { accessToken = null; response = await send(); }
    if (!response.ok) {
      let detail = '';
      try { const json = await response.json(); detail = json?.error?.message || json?.error_description || json?.error || ''; } catch { /* non-JSON error body */ }
      throw new DriveError(`Google Drive ${method} failed (${response.status})${detail ? `: ${detail}` : ''}`, { status: response.status });
    }
    if (raw) return response;
    return response.status === 204 ? null : response.json();
  }

  async function tokenRequest(params) {
    const response = await fetchImpl(TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(params).toString(),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    const json = await response.json().catch(() => ({}));
    if (!response.ok) throw new DriveError(json.error_description || json.error || `Google sign-in failed (${response.status})`, { status: response.status, code: json.error || '' });
    return json;
  }

  async function getAccessToken() {
    if (accessToken && Date.now() < accessTokenExpiresAt - 60_000) return accessToken;
    const refresh = refreshToken();
    const creds = credentials();
    if (!refresh && state.refreshTokenEnc) {
      // Saved on another computer or Windows account: the encryption key differs.
      const message = 'Chrono couldn’t read the saved Google sign-in on this computer. Connect Google Drive again.';
      writeState({ refreshTokenEnc: null, lastError: message });
      throw new DriveError(message, { code: 'unreadable_token' });
    }
    if (!refresh || !creds) throw new DriveError('Google Drive is not connected.', { code: 'not_connected' });
    try {
      const json = await tokenRequest({ client_id: creds.clientId, client_secret: creds.clientSecret, refresh_token: refresh, grant_type: 'refresh_token' });
      accessToken = json.access_token;
      accessTokenExpiresAt = Date.now() + (Number(json.expires_in) || 3600) * 1000;
      return accessToken;
    } catch (error) {
      if (error.code === 'invalid_grant') {
        writeState({ refreshTokenEnc: null, lastError: 'Google access was removed or expired. Connect Google Drive again.' });
        throw new DriveError('Google access was removed or expired. Connect Google Drive again.', { code: 'invalid_grant' });
      }
      throw error;
    }
  }

  // ---------- OAuth (loopback + PKCE) ----------
  async function authorize(creds) {
    const verifier = base64url(crypto.randomBytes(48));
    const challenge = base64url(crypto.createHash('sha256').update(verifier).digest());
    const expectedState = base64url(crypto.randomBytes(18));
    const server = http.createServer();
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
    const redirectUri = `http://127.0.0.1:${server.address().port}`;
    const page = (title, text) => `<!doctype html><meta charset="utf-8"><title>${title}</title><body style="font:15px -apple-system,'Segoe UI',system-ui,sans-serif;background:#1e1e1e;color:rgba(255,255,255,.9);display:grid;place-items:center;height:100vh;margin:0"><div style="text-align:center"><h1 style="font-size:22px;margin:0 0 8px">${title}</h1><p style="color:rgba(235,235,245,.6);margin:0">${text}</p></div>`;
    try {
      const code = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new DriveError('Google sign-in timed out. Try connecting again.', { code: 'timeout' })), AUTH_TIMEOUT_MS);
        server.on('request', (req, res) => {
          const url = new URL(req.url, redirectUri);
          if (url.pathname !== '/') { res.writeHead(404); res.end(); return; }
          const finish = (ok, message) => {
            res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
            res.end(ok ? page('Chrono is connected', 'You can close this tab and return to Chrono.') : page('Chrono could not connect', message));
          };
          if (url.searchParams.get('state') !== expectedState) { finish(false, 'The sign-in response did not match. Try again from Chrono.'); return; }
          clearTimeout(timer);
          const error = url.searchParams.get('error');
          if (error) { finish(false, 'Google sign-in was canceled.'); reject(new DriveError(error === 'access_denied' ? 'Google sign-in was canceled.' : `Google sign-in failed: ${error}`, { code: error })); return; }
          finish(true);
          resolve(url.searchParams.get('code'));
        });
        const params = new URLSearchParams({
          client_id: creds.clientId, redirect_uri: redirectUri, response_type: 'code', scope: SCOPE,
          code_challenge: challenge, code_challenge_method: 'S256', state: expectedState,
          access_type: 'offline', prompt: 'consent',
        });
        Promise.resolve(openExternal(`${AUTH_URL}?${params}`)).catch(error => { clearTimeout(timer); reject(error); });
      });
      return await tokenRequest({ client_id: creds.clientId, client_secret: creds.clientSecret, code, code_verifier: verifier, grant_type: 'authorization_code', redirect_uri: redirectUri });
    } finally {
      server.close();
    }
  }

  async function connect() {
    if (connecting) return connecting;
    const creds = credentials();
    if (!creds?.clientId) throw new DriveError('Add a Google OAuth client ID first.', { code: 'not_configured' });
    connecting = (async () => {
      emitStatus();
      const tokens = await authorize(creds);
      if (!tokens.refresh_token) throw new DriveError('Google did not return offline access. Remove Chrono from your Google account’s third-party access, then connect again.');
      accessToken = tokens.access_token;
      accessTokenExpiresAt = Date.now() + (Number(tokens.expires_in) || 3600) * 1000;
      // A different account starts from scratch: its file is unrelated to the last one.
      writeState({ refreshTokenEnc: encrypt(tokens.refresh_token), fileId: null, lastSyncedHash: null, conflict: false, lastError: null });
      try {
        const about = await request(`${DRIVE}/about?fields=user(displayName,emailAddress)`);
        writeState({ email: about?.user?.emailAddress || null, name: about?.user?.displayName || null });
      } catch (error) { log(`drive about failed: ${error.message}`); }
      const win = getWindow();
      if (win && !win.isDestroyed()) { if (win.isMinimized()) win.restore(); win.focus(); }
    })();
    try { await connecting; }
    finally { connecting = null; emitStatus(); }
    return sync({ interactive: true, reason: 'connect' });
  }

  async function disconnect() {
    const refresh = refreshToken();
    accessToken = null;
    writeState({ refreshTokenEnc: null, email: null, name: null, fileId: null, lastSyncedHash: null, conflict: false, lastError: null, lastAction: null, remoteModifiedTime: null });
    if (refresh) {
      try { await fetchImpl(REVOKE_URL, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token: refresh }).toString(), signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) }); }
      catch (error) { log(`drive revoke failed: ${error.message}`); }
    }
    return status();
  }

  function setCredentials({ clientId, clientSecret } = {}) {
    const id = String(clientId || '').trim();
    const secret = String(clientSecret || '').trim();
    if (id && !/^[\w.-]+\.apps\.googleusercontent\.com$/.test(id)) throw new DriveError('That doesn’t look like a Google OAuth client ID (it ends in .apps.googleusercontent.com).');
    const changed = id !== (state.clientId || '');
    accessToken = null;
    writeState({ clientId: id || null, clientSecretEnc: secret ? encrypt(secret) : null, ...(changed ? { refreshTokenEnc: null, email: null, name: null, fileId: null, lastSyncedHash: null } : {}) });
    return status();
  }

  function setAutoSync(enabled) { writeState({ autoSync: Boolean(enabled) }); return status(); }

  // ---------- Drive file ----------
  async function findRemote() {
    if (state.fileId) {
      try {
        const file = await request(`${DRIVE}/files/${encodeURIComponent(state.fileId)}?fields=${FILE_FIELDS},trashed`);
        if (file && !file.trashed) return file;
      } catch (error) { if (error.status !== 404) throw error; }
    }
    const q = encodeURIComponent(`name='${FILE_NAME}' and trashed=false`);
    const list = await request(`${DRIVE}/files?spaces=appDataFolder&q=${q}&orderBy=modifiedTime%20desc&pageSize=10&fields=files(${FILE_FIELDS})`);
    return list?.files?.[0] || null;
  }

  async function download(fileId) {
    const response = await request(`${DRIVE}/files/${encodeURIComponent(fileId)}?alt=media`, { raw: true });
    const text = await response.text();
    let payload;
    try { payload = JSON.parse(text); } catch (error) { throw new DriveError(`The tracker on Google Drive could not be read: ${error.message}`); }
    const validation = Integrity.validatePayload(payload);
    if (!validation.valid) throw new DriveError(`The tracker on Google Drive failed validation and was not applied: ${validation.errors.join(' ')}`);
    return payload;
  }

  async function upload(payload, hash, fileId) {
    const boundary = `chrono-${crypto.randomUUID()}`;
    const metadata = { name: FILE_NAME, mimeType: 'application/json', appProperties: { contentHash: hash, device: String(hostname).slice(0, 60), appVersion: String(appVersion).slice(0, 30) } };
    if (!fileId) metadata.parents = ['appDataFolder'];
    const body = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(payload)}\r\n--${boundary}--`;
    const url = fileId
      ? `${UPLOAD}/files/${encodeURIComponent(fileId)}?uploadType=multipart&fields=${FILE_FIELDS}`
      : `${UPLOAD}/files?uploadType=multipart&fields=${FILE_FIELDS}`;
    return request(url, { method: fileId ? 'PATCH' : 'POST', headers: { 'Content-Type': `multipart/related; boundary=${boundary}` }, body });
  }

  // ---------- Sync ----------
  const describe = (payload, when) => {
    const summary = Integrity.summarize(payload);
    const dates = (payload?.days || []).map(day => day.date).filter(Boolean).sort();
    const hours = (summary.assignedBlocks / 2).toLocaleString(undefined, { maximumFractionDigits: 1 });
    const range = dates.length ? `${dates[0]} to ${dates[dates.length - 1]}` : 'no days';
    return `${hours} logged hours, ${range}${when ? `, last saved ${new Date(when).toLocaleString()}` : ''}`;
  };

  function applyRemote(payload, expectedLocalHash) {
    const repository = getRepository();
    const current = repository.load();
    const currentHash = current ? Integrity.contentHash(current) : null;
    if (currentHash !== expectedLocalHash) throw new DriveError('Chrono saved a new edit while syncing. It will sync again shortly.', { code: 'local_moved' });
    const { _chrono, ...content } = payload;
    repository.save(content, { reason: 'drive-sync', protectedSnapshot: Boolean(current) });
    onApplied();
  }

  function keepConflictCopy(payload) {
    fs.mkdirSync(conflictsPath, { recursive: true });
    const file = path.join(conflictsPath, `drive-copy-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
    Integrity.atomicWriteVerified(file, payload);
    return file;
  }

  async function resolveConflict({ local, localHash, remote, remotePayload, remoteHash, firstLink }) {
    const win = getWindow();
    const { response } = await showMessageBox(win && !win.isDestroyed() ? win : null, {
      type: 'question',
      title: 'Google Drive sync',
      message: firstLink ? 'Google Drive already has a Chrono tracker.' : 'Your tracker changed on this computer and on another device.',
      detail: `Google Drive: ${describe(remotePayload, remote.modifiedTime)}${remote.appProperties?.device ? ` (from ${remote.appProperties.device})` : ''}\nThis computer: ${describe(local, local?._chrono?.savedAt)}\n\nChoose which tracker to keep. The other one is saved as a recovery copy, so nothing is lost.`,
      buttons: ['Use Google Drive version', 'Keep this computer’s version', 'Decide later'],
      defaultId: 0,
      cancelId: 2,
      noLink: true,
    });
    if (response === 0) {
      applyRemote(remotePayload, localHash);
      writeState({ lastSyncedHash: remoteHash, fileId: remote.id, conflict: false, remoteModifiedTime: remote.modifiedTime || null });
      return 'pulled';
    }
    if (response === 1) {
      const copy = keepConflictCopy(remotePayload);
      log(`drive conflict: kept local; Drive copy saved to ${copy}`);
      const uploaded = await upload(local, localHash, remote.id);
      writeState({ lastSyncedHash: localHash, fileId: uploaded.id, conflict: false, remoteModifiedTime: uploaded.modifiedTime || null });
      return 'pushed';
    }
    writeState({ conflict: true });
    return 'conflict';
  }

  async function runSync({ interactive = false, pushOnly = false } = {}) {
    if (!state.refreshTokenEnc) return 'off';
    if (state.conflict && !interactive) return 'conflict';
    const repository = getRepository();
    const local = repository.load();
    const localHash = local ? Integrity.contentHash(local) : null;
    const base = state.lastSyncedHash || null;
    const remote = await findRemote();

    if (!remote) {
      if (!local) return 'none';
      const uploaded = await upload(local, localHash, null);
      writeState({ lastSyncedHash: localHash, fileId: uploaded.id, remoteModifiedTime: uploaded.modifiedTime || null });
      return 'pushed';
    }
    const claimedRemoteHash = remote.appProperties?.contentHash || null;
    if (claimedRemoteHash && claimedRemoteHash === localHash) {
      writeState({ lastSyncedHash: localHash, fileId: remote.id, conflict: false, remoteModifiedTime: remote.modifiedTime || null });
      return 'in-sync';
    }
    const localChanged = localHash !== base;
    const remoteChanged = !claimedRemoteHash || claimedRemoteHash !== base;
    if (!remoteChanged) {
      if (!localChanged || !local) return 'in-sync';
      const uploaded = await upload(local, localHash, remote.id);
      writeState({ lastSyncedHash: localHash, fileId: uploaded.id, remoteModifiedTime: uploaded.modifiedTime || null });
      return 'pushed';
    }
    if (pushOnly) return 'deferred';
    const remotePayload = await download(remote.id);
    const remoteHash = Integrity.contentHash(remotePayload);
    if (remoteHash === localHash) {
      writeState({ lastSyncedHash: localHash, fileId: remote.id, conflict: false, remoteModifiedTime: remote.modifiedTime || null });
      return 'in-sync';
    }
    if (!local || !localChanged) {
      applyRemote(remotePayload, localHash);
      writeState({ lastSyncedHash: remoteHash, fileId: remote.id, conflict: false, remoteModifiedTime: remote.modifiedTime || null });
      return 'pulled';
    }
    return resolveConflict({ local, localHash, remote, remotePayload, remoteHash, firstLink: !base });
  }

  function sync(options = {}) {
    const run = queue.catch(() => {}).then(async () => {
      busy = true; emitStatus();
      try {
        const action = await runSync(options);
        if (!['off', 'conflict', 'deferred'].includes(action)) writeState({ lastSyncAt: new Date().toISOString(), lastAction: action, lastError: null });
        else emitStatus();
        return { action, status: status() };
      } catch (error) {
        log(`drive sync failed: ${error.stack || error}`);
        const message = error.name === 'TimeoutError' ? 'Google Drive did not respond. Chrono will try again.' : error.message;
        if (error.code !== 'local_moved') writeState({ lastError: message });
        return { action: 'error', error: message, status: status() };
      } finally {
        busy = false; emitStatus();
      }
    });
    queue = run;
    return run;
  }

  return { status, setCredentials, setAutoSync, connect, disconnect, sync, statePath, conflictsPath, FILE_NAME };
}

module.exports = { createDriveSync, DriveError };
