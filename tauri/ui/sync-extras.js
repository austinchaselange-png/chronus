'use strict';

// Beta sync features (1.0.3):
//  • Merge changes from both sides: when this computer and the other copy both
//    changed, Google Drive sync and folder sync merge them cell by cell instead of
//    asking which whole tracker to keep. A cell changed differently on both sides
//    still asks, as before. (The merge itself runs in Rust: merge.rs.)
//  • Folder sync: keeps the tracker in a folder that Google Drive for desktop (or
//    any sync app) syncs, e.g. G:\My Drive\Chronus. No Google sign-in needed.
//    Runs like Drive sync: shortly after edits settle, every 5 minutes, when the
//    window comes back, and before quitting.
(function () {
  const tauri = window.__TAURI__;
  const $ = (s, r = document) => r.querySelector(s);
  const esc = v =>
    String(v ?? '').replace(
      /[&<>"']/g,
      ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch],
    );
  const S = () => (typeof state !== 'undefined' && state?.preferences ? state : null);
  const beta = k => S()?.preferences?.beta?.[k] === true;
  const call = (cmd, args) =>
    tauri ? tauri.core.invoke(cmd, args) : Promise.reject(new Error('Needs the desktop app'));
  const setBeta = (k, v) => {
    state.preferences.beta = { ...(state.preferences.beta || {}), [k]: v };
    save();
  };
  const AFTER_EDIT_MS = 20000,
    POLL_MS = 5 * 60 * 1000;
  let status = null,
    timer = null,
    running = null,
    lastRun = 0;

  const when = iso => {
    if (!iso) return 'never';
    const d = new Date(iso);
    return isNaN(d)
      ? 'never'
      : d.toLocaleString(undefined, {
          month: 'short',
          day: 'numeric',
          hour: 'numeric',
          minute: '2-digit',
          ...(window.TimeTrackerCore?.hourCycle?.() || {}),
        });
  };
  const ACTIONS = {
    pushed: 'Copied to the sync folder',
    pulled: 'Updated from the sync folder',
    merged: 'Merged changes from both sides',
    'in-sync': 'Already up to date',
    none: 'Nothing to sync yet',
    conflict: 'Sync paused until you choose a version',
    retry: 'Something changed mid-sync; trying again shortly',
    off: 'Folder sync is off',
  };

  function idle() {
    return typeof driveIdle === 'function' ? driveIdle() : !document.querySelector('#note-sheet, #chrono-dialog');
  }

  async function refreshStatus() {
    if (!tauri) return null;
    try {
      status = await call('folder_sync_status');
    } catch {
      status = null;
    }
    paint();
    return status;
  }

  async function run({ interactive = false, pushOnly = false } = {}) {
    if (!tauri || !beta('folderSync') || !status?.folder) return null;
    if (running) return running;
    lastRun = Date.now();
    running = (async () => {
      try {
        const result = await call('folder_sync_run', { options: { interactive, pushOnly, merge: beta('smartMerge') } });
        status = result.status;
        if (result.action === 'retry') schedule(15000);
        if (interactive) toast(result.action === 'error' ? result.error : ACTIONS[result.action] || 'Synced');
        else if (result.action === 'merged') toast('Merged changes from the sync folder');
        return result;
      } catch (error) {
        if (interactive) toast(String(error?.message || error));
        return null;
      } finally {
        running = null;
        paint();
        // Settings › Sync's off-PC copy card refreshes (sync-health.js).
        window.dispatchEvent(new Event('chrono:synced'));
      }
    })();
    return running;
  }

  function schedule(delay = AFTER_EDIT_MS) {
    if (!beta('folderSync') || !status?.folder || status.conflict) return;
    clearTimeout(timer);
    timer = setTimeout(async () => {
      timer = null;
      if (!idle()) {
        schedule(8000);
        return;
      }
      await run();
    }, delay);
  }

  window.addEventListener('chrono:edited', () => schedule());
  window.addEventListener('focus', () => {
    if (Date.now() - lastRun > 60000) schedule(1500);
  });
  setInterval(() => {
    if (Date.now() - lastRun >= POLL_MS - 1000) schedule(0);
  }, 60000);
  window.addEventListener('chrono:ready', async () => {
    await refreshStatus();
    if (beta('folderSync')) schedule(4000);
  });

  // Sync health asks for a run after the encryption setting changes.
  window.ChronoFolderSync = { run: () => run(), refresh: refreshStatus };

  // Before quitting, after Drive's push: copy this computer's edits to the folder, within
  // what is left of the one budget both pushes share (pushBeforeQuit in app.js). Not at
  // sign-out or shutdown: then only the local save runs (audit 2026-12-01, C-01).
  if (typeof addBeforeQuitPush === 'function')
    addBeforeQuitPush(async () => {
      if (!beta('folderSync') || !status?.folder || status.conflict) return;
      setSaveState('Syncing to the sync folder…');
      await run({ pushOnly: true });
    });

  /* ---------- Settings › Beta ---------- */
  const sw = (id, on) => `<input class="switch" type="checkbox" id="${id}" ${on ? 'checked' : ''}>`;
  function paneHTML() {
    const b = S()?.preferences?.beta || {},
      f = status?.folder,
      sug = status?.suggested;
    const folderRow = b.folderSync
      ? `<div class="form-row"><div class="form-label"><div>Folder</div><div class="form-detail" id="fs-detail">${esc(detailText())}</div></div><div class="form-control inline"><button type="button" class="button small" id="fs-pick">${f ? 'Change…' : 'Choose…'}</button>${!f && sug ? `<button type="button" class="button small" id="fs-use-suggested" title="${esc(sug)}">Use My Drive</button>` : ''}<button type="button" class="button small" id="fs-now" ${f ? '' : 'disabled'}>Sync now</button>${status?.conflict ? '<button type="button" class="button small" id="fs-conflicts">Open copies</button>' : ''}</div></div>`
      : '';
    return (
      `<div class="settings-group" id="beta-sync"><h2>Sync</h2><div class="form-group">` +
      settingsRow(
        'Merge changes from both sides',
        'When this computer and your other copy both changed, Google Drive sync and folder sync combine them cell by cell. Only a half-hour changed differently on both sides still asks which version to keep. Your version from before each merge is kept as a recovery point.',
        sw('beta-merge', b.smartMerge),
      ) +
      settingsRow(
        'Folder sync',
        'Keep your tracker in a folder that Google Drive for desktop syncs (for example G:\\My Drive\\Chronus), the way MacroTrack does. No Google sign-in or setup.',
        sw('beta-folder', b.folderSync),
      ) +
      folderRow +
      `</div><p class="section-foot">Folder sync and Settings › Sync (Google Drive) can be used together or on their own.</p></div>`
    );
  }
  function detailText() {
    if (!status?.folder)
      return status?.suggested
        ? `Found Google Drive at ${status.suggested.replace(/\\Chronus$/, '')}.`
        : 'Choose a folder that another app keeps in sync.';
    const parts = [status.folder];
    if (!status.available) parts.push('not available right now');
    if (status.conflict) parts.push('paused: both sides changed, choose with Sync now');
    else if (status.lastError) parts.push(status.lastError);
    else parts.push(`last synced ${when(status.lastSyncAt)}`);
    return parts.join(' · ');
  }
  function paint() {
    const el = $('#fs-detail');
    if (el) el.textContent = detailText();
  }
  function redraw() {
    const old = $('#beta-sync');
    if (!old) return;
    old.outerHTML = paneHTML();
  }

  document.addEventListener('change', async e => {
    if (e.target.id === 'beta-merge') setBeta('smartMerge', e.target.checked);
    if (e.target.id === 'beta-folder') {
      setBeta('folderSync', e.target.checked);
      await refreshStatus();
      redraw();
      if (e.target.checked && status?.folder) schedule(1000);
    }
  });
  document.addEventListener('click', async e => {
    const id = e.target.closest?.('button')?.id;
    if (id === 'fs-pick') {
      try {
        status = await call('folder_sync_pick');
      } catch (err) {
        toast(String(err));
      }
      redraw();
      if (status?.folder) run({ interactive: true });
    }
    if (id === 'fs-use-suggested' && status?.suggested) {
      try {
        status = await call('folder_sync_set', { path: status.suggested });
      } catch (err) {
        toast(String(err));
      }
      redraw();
      run({ interactive: true });
    }
    if (id === 'fs-now') {
      await run({ interactive: true });
      redraw();
    }
    if (id === 'fs-conflicts') call('folder_sync_open_conflicts').catch(() => {});
  });
  if (typeof onRendered === 'function')
    onRendered(() => {
      if ($('#beta-sync') && !status) refreshStatus().then(redraw);
    });

  window.ChronoSyncExtras = { paneHTML, run, refreshStatus, status: () => status };
})();
