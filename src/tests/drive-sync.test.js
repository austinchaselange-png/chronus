const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Integrity = require('../data-integrity');
const { createDriveSync } = require('../drive-sync');

const initial = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'initial-data.json'), 'utf8'));
const clone = value => JSON.parse(JSON.stringify(value));
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

// A tiny in-memory Drive: one appDataFolder, multipart uploads, alt=media downloads.
function fakeDrive() {
  const files = new Map();
  let nextId = 1, tick = 0;
  const calls = [];
  let failNext401 = false;
  async function fetchImpl(url, init = {}) {
    const method = init.method || 'GET';
    const u = new URL(url);
    calls.push(`${method} ${u.pathname}${u.searchParams.get('alt') ? '?alt=media' : ''}`);
    if (u.href.startsWith('https://oauth2.googleapis.com/token')) return json({ access_token: `token-${++tick}`, expires_in: 3600 });
    if (u.href.startsWith('https://oauth2.googleapis.com/revoke')) return new Response(null, { status: 200 });
    if (failNext401 && init.headers?.Authorization) { failNext401 = false; return json({ error: { message: 'expired' } }, 401); }
    if (u.pathname.startsWith('/upload/drive/v3/files')) {
      const boundary = /boundary=(.+)$/.exec(init.headers['Content-Type'])[1];
      const parts = String(init.body).split(`--${boundary}`).slice(1, 3).map(part => part.slice(part.indexOf('\r\n\r\n') + 4).replace(/\r\n$/, ''));
      const metadata = JSON.parse(parts[0]);
      const id = method === 'PATCH' ? u.pathname.split('/').pop() : `file-${nextId++}`;
      if (method === 'POST') assert.deepEqual(metadata.parents, ['appDataFolder']);
      const file = { id, name: metadata.name, modifiedTime: new Date(Date.now() + ++tick * 1000).toISOString(), appProperties: metadata.appProperties, content: parts[1] };
      files.set(id, file);
      const { content, ...meta } = file;
      return json(meta);
    }
    if (u.pathname === '/drive/v3/files') {
      assert.equal(u.searchParams.get('spaces'), 'appDataFolder');
      return json({ files: [...files.values()].map(({ content, ...meta }) => meta).reverse() });
    }
    const match = /^\/drive\/v3\/files\/([^/]+)$/.exec(u.pathname);
    if (match) {
      const file = files.get(decodeURIComponent(match[1]));
      if (!file) return json({ error: { message: 'not found' } }, 404);
      if (u.searchParams.get('alt') === 'media') return new Response(file.content, { status: 200 });
      const { content, ...meta } = file;
      return json({ ...meta, trashed: false });
    }
    if (u.pathname === '/drive/v3/about') return json({ user: { emailAddress: 'me@example.com', displayName: 'Me' } });
    throw new Error(`unexpected request ${method} ${url}`);
  }
  return { files, calls, fetchImpl, expireOnce: () => { failNext401 = true; }, setRemote(id, payload) { const file = files.get(id); file.content = JSON.stringify(payload); file.appProperties = { ...file.appProperties, contentHash: Integrity.contentHash(payload) }; file.modifiedTime = new Date(Date.now() + ++tick * 1000).toISOString(); } };
}

function device(drive, { name, payload = initial, answers = [], seedState = {} } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `chrono-drive-${name}-`));
  const repository = Integrity.createRepository({ filePath: path.join(dir, 'time-tracker.json'), backupsPath: path.join(dir, 'backups'), appVersion: 'test' });
  if (payload) repository.save(clone(payload), { reason: 'save' });
  fs.writeFileSync(path.join(dir, 'drive-sync.json'), JSON.stringify({ clientId: 'test.apps.googleusercontent.com', clientSecretEnc: Buffer.from('secret').toString('base64'), refreshTokenEnc: Buffer.from('refresh').toString('base64'), ...seedState }));
  const dialogs = [];
  let applied = 0;
  const sync = createDriveSync({
    userDataPath: dir, Integrity, getRepository: () => repository, fetchImpl: drive.fetchImpl, hostname: name,
    showMessageBox: async (_win, options) => { dialogs.push(options); return { response: answers.shift() ?? 2 }; },
    onApplied: () => { applied++; },
  });
  return { dir, repository, sync, dialogs, get applied() { return applied; } };
}
const edit = (repository, mutate) => { const payload = repository.load(); delete payload._chrono; payload.preferences = { ...(payload.preferences || {}) }; mutate(payload); repository.save(payload, { reason: 'save' }); };
const firstAssignable = payload => { const day = payload.days.find(d => Array.isArray(d.slots)); return day; };

test('first sync uploads the tracker into the hidden app folder', async () => {
  const drive = fakeDrive();
  const a = device(drive, { name: 'desk' });
  const result = await a.sync.sync();
  assert.equal(result.action, 'pushed');
  assert.equal(drive.files.size, 1);
  const [file] = drive.files.values();
  assert.equal(file.name, 'chrono-tracker.json');
  assert.equal(file.appProperties.contentHash, Integrity.contentHash(a.repository.load()));
  assert.equal((await a.sync.sync()).action, 'in-sync');
});

test('local edits upload to the same file; remote edits download and keep a recovery point', async () => {
  const drive = fakeDrive();
  const a = device(drive, { name: 'desk' });
  await a.sync.sync();
  edit(a.repository, p => { firstAssignable(p).notes = Array(48).fill(''); firstAssignable(p).notes[3] = 'from desk'; });
  assert.equal((await a.sync.sync()).action, 'pushed');
  assert.equal(drive.files.size, 1, 'no second file is created');

  const b = device(drive, { name: 'laptop', payload: null });
  assert.equal((await b.sync.sync()).action, 'pulled', 'a computer with no tracker takes Drive’s');
  assert.equal(b.applied, 1);
  assert.equal(firstAssignable(b.repository.load()).notes[3], 'from desk');

  edit(b.repository, p => { firstAssignable(p).notes[4] = 'from laptop'; });
  assert.equal((await b.sync.sync()).action, 'pushed');
  const before = a.repository.listRevisions().length;
  assert.equal((await a.sync.sync()).action, 'pulled');
  assert.equal(firstAssignable(a.repository.load()).notes[4], 'from laptop');
  assert.ok(a.repository.listRevisions().length > before, 'the replaced local tracker was kept as a recovery point');
  assert.equal(a.dialogs.length, 0, 'one-sided changes never ask');
});

test('both sides changed: the person chooses, and the losing copy is preserved', async () => {
  const drive = fakeDrive();
  const a = device(drive, { name: 'desk', answers: [1] });
  await a.sync.sync();
  const b = device(drive, { name: 'laptop', payload: null, answers: [0] });
  await b.sync.sync();
  edit(a.repository, p => { p.preferences.timelineZoom = 70; });
  edit(b.repository, p => { p.preferences.timelineZoom = 90; });
  assert.equal((await b.sync.sync()).action, 'pushed');

  // Desk keeps its own version: Drive's copy is saved to drive-conflicts first.
  assert.equal((await a.sync.sync()).action, 'pushed');
  assert.equal(a.dialogs.length, 1);
  assert.match(a.dialogs[0].detail, /from laptop/);
  const copies = fs.readdirSync(a.sync.conflictsPath);
  assert.equal(copies.length, 1);
  assert.equal(JSON.parse(fs.readFileSync(path.join(a.sync.conflictsPath, copies[0]), 'utf8')).preferences.timelineZoom, 90);

  // Laptop now conflicts too and takes Drive's (desk's) version.
  edit(b.repository, p => { p.preferences.timelineZoom = 95; });
  assert.equal((await b.sync.sync()).action, 'pulled');
  assert.equal(b.repository.load().preferences.timelineZoom, 70);
});

test('"Decide later" pauses automatic sync until resolved interactively', async () => {
  const drive = fakeDrive();
  const a = device(drive, { name: 'desk', answers: [2, 0] });
  await a.sync.sync();
  const b = device(drive, { name: 'laptop', payload: null });
  await b.sync.sync();
  edit(a.repository, p => { p.preferences.textScale = 110; });
  edit(b.repository, p => { p.preferences.textScale = 120; });
  await b.sync.sync();
  assert.equal((await a.sync.sync()).action, 'conflict');
  assert.equal(a.sync.status().conflict, true);
  assert.equal((await a.sync.sync()).action, 'conflict', 'automatic sync stays paused without asking again');
  assert.equal(a.dialogs.length, 1);
  assert.equal((await a.sync.sync({ interactive: true })).action, 'pulled');
  assert.equal(a.sync.status().conflict, false);
  assert.equal(a.repository.load().preferences.textScale, 120);
});

test('linking a second computer with identical content needs no choice', async () => {
  const drive = fakeDrive();
  const a = device(drive, { name: 'desk' });
  await a.sync.sync();
  const b = device(drive, { name: 'laptop' });
  assert.equal((await b.sync.sync()).action, 'in-sync');
  assert.equal(b.dialogs.length, 0);
});

test('push-only (closing) never downloads or asks', async () => {
  const drive = fakeDrive();
  const a = device(drive, { name: 'desk' });
  await a.sync.sync();
  const b = device(drive, { name: 'laptop', payload: null });
  await b.sync.sync();
  edit(b.repository, p => { p.preferences.textScale = 90; });
  await b.sync.sync();
  edit(a.repository, p => { p.preferences.textScale = 130; });
  drive.calls.length = 0;
  assert.equal((await a.sync.sync({ pushOnly: true })).action, 'deferred');
  assert.ok(!drive.calls.some(call => call.endsWith('?alt=media')));
  assert.equal(a.dialogs.length, 0);
});

test('an invalid Drive file is refused and the local tracker is untouched', async () => {
  const drive = fakeDrive();
  const a = device(drive, { name: 'desk' });
  await a.sync.sync();
  const [file] = drive.files.values();
  const broken = clone(initial); broken.days = 'nope';
  drive.setRemote(file.id, broken);
  const before = Integrity.contentHash(a.repository.load());
  const result = await a.sync.sync();
  assert.equal(result.action, 'error');
  assert.match(result.error, /failed validation/);
  assert.equal(Integrity.contentHash(a.repository.load()), before);
  assert.match(a.sync.status().lastError, /failed validation/);
});

test('an expired access token is refreshed and the request retried', async () => {
  const drive = fakeDrive();
  const a = device(drive, { name: 'desk' });
  await a.sync.sync();
  edit(a.repository, p => { p.preferences.textScale = 105; });
  drive.expireOnce();
  assert.equal((await a.sync.sync()).action, 'pushed');
});

test('a pull is abandoned if the page saved an edit meanwhile', async () => {
  const drive = fakeDrive();
  const a = device(drive, { name: 'desk' });
  await a.sync.sync();
  const b = device(drive, { name: 'laptop', payload: null });
  await b.sync.sync();
  edit(b.repository, p => { p.preferences.textScale = 115; });
  await b.sync.sync();
  // Simulate an edit landing on disk while the download is in flight.
  const original = drive.fetchImpl;
  const raced = device({ ...drive, fetchImpl: async (url, init) => { const response = await original(url, init); if (String(url).includes('alt=media')) edit(raced.repository, p => { p.preferences.timelineZoom = 33; }); return response; } }, { name: 'desk2', seedState: JSON.parse(fs.readFileSync(path.join(a.dir, 'drive-sync.json'), 'utf8')) });
  const result = await raced.sync.sync();
  assert.equal(result.action, 'error');
  assert.equal(raced.repository.load().preferences.timelineZoom, 33, 'the local edit survives');
  assert.equal(raced.applied, 0);
});

test('client IDs are checked and changing the client signs out', async () => {
  const drive = fakeDrive();
  const a = device(drive, { name: 'desk' });
  assert.throws(() => a.sync.setCredentials({ clientId: 'not-a-client', clientSecret: 'x' }), /client ID/);
  assert.equal(a.sync.status().connected, true);
  a.sync.setCredentials({ clientId: 'other.apps.googleusercontent.com', clientSecret: 'y' });
  assert.equal(a.sync.status().connected, false);
  assert.equal((await a.sync.sync()).action, 'off');
});
