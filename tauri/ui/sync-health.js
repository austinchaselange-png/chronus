'use strict';

// Sync health and encrypted copies (1.2).
//  • Off-PC copy: whether this computer's tracker has a copy off this PC, through Google
//    Drive or the sync folder (Settings › Beta), and when that was last confirmed. Settings ›
//    Sync shows it. When changes have been only on this PC for more than a day, the sidebar
//    says so and a Windows notification comes once a day. A few minutes behind right after
//    an edit is normal and says nothing.
//  • Encryption: a passphrase that seals both copies (sync_crypto.rs). This PC's own files
//    are unchanged; the passphrase is kept encrypted for the Windows account.
(function (root) {
  const DAY_MS = 24 * 60 * 60 * 1000;

  /** "3 min ago", "5 h ago", "2 days ago", or null. */
  function ago(iso, now = Date.now()) {
    const at = Date.parse(iso || '');
    if (!Number.isFinite(at)) return null;
    const minutes = Math.max(0, Math.round((now - at) / 60000));
    if (minutes < 1) return 'just now';
    if (minutes < 60) return `${minutes} min ago`;
    const hours = Math.round(minutes / 60);
    return hours < 48 ? `${hours} h ago` : `${Math.round(hours / 24)} days ago`;
  }

  /**
   * { level, title, detail } for `health` (the sync_health command's answer). Levels: 'ok' (a
   * copy matches this PC), 'behind' (changes not copied yet, last copy under a day old),
   * 'stale' (over a day, or never), 'off' (nothing copies the tracker) and 'empty'.
   */
  function summarize(health, folderOn, now = Date.now()) {
    const since = Date.parse(health?.unsyncedSince || '');
    if (!health?.hasTracker) return { level: 'empty', title: 'Nothing to copy yet', detail: '' };
    const channels = [];
    if (health.drive?.on) channels.push({ name: 'Google Drive', ...health.drive });
    if (folderOn && health.folder?.folder) channels.push({ name: 'the sync folder', ...health.folder });
    if (!channels.length)
      return {
        level: 'off',
        title: 'Only on this PC',
        detail:
          'Nothing copies your tracker off this PC. Recovery points are on the same disk, so a failed disk would lose both. Connect Google Drive below, or turn on folder sync in Settings › Beta.',
      };
    const at = c => Date.parse(c.lastSyncAt || '') || 0;
    const current = channels.filter(c => c.current).sort((a, b) => at(b) - at(a));
    if (current.length) {
      const when = ago(current[0].lastSyncAt, now);
      return {
        level: 'ok',
        title: 'Copied off this PC',
        detail: `Your latest changes are in ${current.map(c => c.name).join(' and ')}${when ? ` (checked ${when})` : ''}.`,
      };
    }
    const last = Math.max(...channels.map(at));
    const error = channels.map(c => c.lastError).find(Boolean);
    const conflict = channels.some(c => c.conflict);
    // Measured from the first change that isn't off this PC, when Chronus knows it (1.2.1);
    // otherwise from the last good sync.
    const from = Number.isFinite(since) ? since : last;
    const stale = !from || now - from > DAY_MS;
    const changed = Number.isFinite(since) ? ago(new Date(since).toISOString(), now) : null;
    const copied = last ? ago(new Date(last).toISOString(), now) : null;
    const why = conflict
      ? ' Sync is paused until you choose which version to keep.'
      : error
        ? ` Last error: ${String(error).replace(/\s+$/, '')}`
        : '';
    return {
      level: stale ? 'stale' : 'behind',
      title: stale ? 'Recent changes are only on this PC' : 'Copying your latest changes',
      detail: `${changed ? `Changes from ${changed} are only on this PC. ` : ''}${copied ? `Last copied off this PC ${copied}.` : 'Never copied off this PC yet.'}${why}`,
    };
  }

  /** Whether folder sync is keeping a copy: `folder` from sync_health, checked within a day. */
  function folderCovers(folder, on, now = Date.now()) {
    const at = Date.parse(folder?.lastSyncAt || '');
    return Boolean(on && folder?.folder && !folder.conflict && !folder.lastError && now - at < DAY_MS);
  }

  const gigabytes = bytes => `${(bytes / 1024 ** 3).toFixed(1)} GB`;
  /**
   * What the sidebar (or Open Desk's title bar) has to say, most urgent first: { id, title,
   * detail }. `sync` is summarize()'s answer once it may speak, else null.
   */
  function notices({ save = '', recovery = '', disk = null, sync = null, calendar = null }) {
    const out = [];
    if (save)
      out.push({
        id: 'save',
        title: 'Your latest edit isn’t saved',
        detail: `${save} Chronus keeps trying; leave it open.`,
      });
    if (disk?.low)
      out.push({
        id: 'disk',
        title: 'This PC’s disk is almost full',
        detail: `${gigabytes(disk.freeBytes || 0)} left. Saving and syncing stop working when it runs out.`,
      });
    if (recovery)
      out.push({
        id: 'recovery',
        title: 'Recovery points aren’t being made',
        detail: `Your edits are saved. ${recovery}`,
      });
    if (sync?.level === 'stale') out.push({ id: 'sync', title: sync.title, detail: sync.detail });
    if (calendar?.signedOut)
      out.push({
        id: 'calendar',
        title: 'Google Calendar is signed out',
        detail: 'New events can’t load. Click to connect again.',
      });
    return out;
  }

  const api = { summarize, ago, folderCovers, notices };
  root.ChronoSyncHealth = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (typeof document === 'undefined') return;

  const tauri = root.__TAURI__;
  const $ = (s, r = document) => r.querySelector(s);
  const esc = v =>
    String(v ?? '').replace(
      /[&<>"']/g,
      ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch],
    );
  const S = () => (typeof state !== 'undefined' && state?.preferences ? state : null);
  const folderOn = () => S()?.preferences?.beta?.folderSync === true;
  const call = (cmd, args) =>
    tauri ? tauri.core.invoke(cmd, args) : Promise.reject(new Error('Needs the desktop app'));
  let health = null,
    crypto = null,
    disk = null,
    trouble = { save: '', recovery: '' };
  // The day each notice last went out as a Windows notification.
  const notifiedOn = {};
  // No warnings in the first minutes after Chronus starts: the first syncs haven't run yet,
  // and Google Drive for desktop may still be starting (audit 2026-12-01 #2, D-02).
  const startedAt = Date.now(),
    GRACE_MS = 10 * 60 * 1000;
  const settled = () => Date.now() - startedAt >= GRACE_MS;

  async function refresh() {
    if (!tauri) return;
    try {
      [health, crypto] = await Promise.all([call('sync_health'), call('sync_encryption_status')]);
    } catch {
      health = null;
    }
    paint();
    if (typeof refreshDriveIndicator === 'function') refreshDriveIndicator();
    notify();
  }

  // Free space: at the start and every hour (I-01).
  async function checkDisk() {
    if (!tauri) return;
    disk = await call('disk_space').catch(() => null);
    paintNotices();
    notify();
  }

  api.folderInUse = () => folderOn() && Boolean(health ? health.folder?.folder : tauri);
  api.folderIsCurrent = () => folderCovers(health?.folder, folderOn());

  function current() {
    return summarize(health, folderOn());
  }

  function paint() {
    paintNotices();
    paintCards();
  }

  // The copy off this PC is only mentioned when something is wrong for a day: right after an
  // edit a copy is minutes behind, which is normal.
  function currentNotices() {
    const calendar = window.ChronoCalendar;
    const wanted = S()?.preferences?.calendarOnTimeline !== false || document.body.classList.contains('cal-open');
    return notices({
      ...trouble,
      disk,
      sync: health && settled() && window.ChronoFeatures?.on('syncHealth') !== false ? current() : null,
      calendar: { signedOut: wanted && calendar?.signedOut?.() },
    });
  }
  const OPEN = {
    save: () => call('app_open_data_folder').catch(() => {}),
    disk: () => call('app_open_data_folder').catch(() => {}),
    recovery: () => typeof openSettings === 'function' && openSettings('data'),
    sync: () => typeof openSettings === 'function' && openSettings('sync'),
    calendar: () => window.ChronoCalendar?.open?.(),
    // Open Desk has no sidebar, so its unlogged-time prompt comes here too (I-09).
    gap: () => $('#side-glance [data-nudge="fill"]')?.click(),
  };
  const HINT = {
    save: 'Open Chronus’s data folder',
    disk: 'Open Chronus’s data folder',
    recovery: 'Settings › Data',
    sync: 'Settings › Sync',
    calendar: 'Open the calendar',
    gap: 'Select the latest unlogged time',
  };
  let lastNotices = '';
  function paintNotices() {
    const glance = $('#side-glance');
    if (!glance) return;
    const openDesk = window.ChronoDesk?.layout === '31';
    const list = currentNotices();
    const nudge = openDesk && $('.sg-nudge span', glance);
    if (nudge) list.push({ id: 'gap', title: nudge.textContent.trim(), detail: nudge.title });
    let box = $('#app-notices');
    if (!box) {
      box = document.createElement('div');
      box.id = 'app-notices';
      box.className = 'app-notices';
      box.setAttribute('role', 'status');
      box.addEventListener('click', event => {
        const chip = event.target.closest('[data-notice]');
        if (chip) OPEN[chip.dataset.notice]?.();
      });
    }
    // Under the day tiles, or in the title bar when there's no sidebar.
    if (openDesk) {
      const bar = $('.tb-center');
      if (box.parentElement !== bar) bar?.append(box);
    } else if (box.previousElementSibling !== glance) glance.after(box);
    // The title bar has room for one: the most urgent, with the rest in its tooltip.
    const all = list.map(n => `${n.title}\n${n.detail}`).join('\n\n');
    const markup = (openDesk ? list.slice(0, 1) : list)
      .map(
        n =>
          `<button type="button" class="side-sync-health is-${n.id}" data-notice="${n.id}" title="${esc(openDesk ? all : HINT[n.id])}"><b>${esc(n.title)}</b><span>${esc(n.detail)}</span></button>`,
      )
      .join('');
    if (markup === lastNotices) return;
    lastNotices = markup;
    box.innerHTML = markup;
    window.dispatchEvent(new Event('chrono:notices'));
  }
  function healthCardHTML() {
    const now = current();
    return `<div class="settings-group sync-health is-${now.level}" id="sync-health-card"><h2>Off-PC copy</h2><div class="form-group"><div class="form-row"><div class="form-label"><div>${esc(now.title)}</div><div class="form-detail">${esc(now.detail)}</div></div><div class="form-control"><span class="sync-health-dot" aria-hidden="true"></span></div></div></div></div>`;
  }

  // Whether each copy off this PC is encrypted, and whether this PC can open it (1.2.1).
  function copiesHTML() {
    const lines = [];
    const folder = health?.folder,
      drive = health?.drive;
    if (folder?.folder && typeof folder.sealed === 'boolean')
      lines.push(
        folder.sealed
          ? folder.opens === false
            ? 'The copy in your sync folder is encrypted, and this PC can’t open it: enter the passphrase you set on your other PC.'
            : 'The copy in your sync folder is encrypted.'
          : 'The copy in your sync folder is not encrypted.',
      );
    if (drive?.connected && typeof drive.sealed === 'boolean')
      lines.push(
        drive.sealed ? 'The copy on Google Drive is encrypted.' : 'The copy on Google Drive is not encrypted.',
      );
    return lines.length
      ? `<div class="form-row sync-copies"><div class="form-label">${lines.map(l => `<div class="form-detail${l.includes('can’t open') ? ' is-warning' : ''}">${esc(l)}</div>`).join('')}</div></div>`
      : '';
  }

  function cryptoCardHTML() {
    const c = crypto || { enabled: false, hasPassphrase: false };
    const status = c.enabled
      ? 'On: the copies on Google Drive and in the sync folder are encrypted.'
      : c.hasPassphrase
        ? 'Off: copies are written as plain JSON. This PC still remembers the passphrase, to read copies encrypted earlier.'
        : 'Off: copies are written as plain JSON.';
    const field = `<input type="password" id="sync-passphrase" autocomplete="new-password" spellcheck="false" placeholder="${c.hasPassphrase ? 'New passphrase' : 'Passphrase'}" aria-label="Sync passphrase" minlength="8">`;
    const buttons = c.enabled
      ? `${field}<button class="button" data-sync-crypto="change">Change</button><button class="button" data-sync-crypto="off">Turn Off</button>`
      : `${field}<button class="button primary" data-sync-crypto="on">Encrypt Copies</button>${c.hasPassphrase ? '<button class="button" data-sync-crypto="forget">Forget Passphrase</button>' : ''}`;
    return `<div class="settings-group" id="sync-crypto-card"><h2>Encryption</h2><div class="form-group"><div class="form-row"><div class="form-label"><div>Encrypt the copies off this PC</div><div class="form-detail">${esc(status)}</div></div><div class="form-control inline sync-crypto-controls">${buttons}</div></div>${copiesHTML()}</div><p class="section-foot">With a passphrase, Google and anyone with the sync folder see only encrypted data. Use the same passphrase on each PC, and update Chronus on every PC first: older versions can’t read encrypted copies. Chronus can’t recover a forgotten passphrase, but this PC’s tracker and recovery points are never encrypted, so nothing here is lost.</p></div>`;
  }

  function paintCards() {
    const pane = document.querySelector('.settings-v2 [data-pane="sync"]');
    if (!pane) return;
    const typing = document.activeElement?.id === 'sync-passphrase';
    const healthCard = $('#sync-health-card', pane);
    if (healthCard) healthCard.outerHTML = healthCardHTML();
    else pane.insertAdjacentHTML('afterbegin', healthCardHTML());
    // The encryption card is left alone while someone types a passphrase into it.
    if (typing) return;
    const card = $('#sync-crypto-card', pane);
    if (card) card.outerHTML = cryptoCardHTML();
    else $('#sync-health-card', pane).insertAdjacentHTML('afterend', cryptoCardHTML());
  }

  // A Windows notification too, once a day each, for what can cost data while Chronus is in
  // the tray. A failed save is retried within seconds, so it is left to the page.
  async function notify() {
    if (!tauri) return;
    const today = typeof localDateKey === 'function' ? localDateKey() : new Date().toDateString();
    for (const notice of currentNotices()) {
      if (!['disk', 'recovery', 'sync'].includes(notice.id) || notifiedOn[notice.id] === today) continue;
      notifiedOn[notice.id] = today;
      try {
        const granted = await tauri.core.invoke('plugin:notification|is_permission_granted');
        if (granted === false && (await tauri.core.invoke('plugin:notification|request_permission')) !== 'granted')
          return;
        await tauri.core.invoke('plugin:notification|notify', {
          options: {
            title: `Chronus: ${notice.title.charAt(0).toLowerCase()}${notice.title.slice(1)}`,
            body: notice.detail,
          },
        });
      } catch {
        /* notifications unavailable: the page still says so */
      }
    }
  }

  // Both copies are written again with the new setting on their next sync.
  function syncSoon() {
    if (typeof scheduleDriveSync === 'function') scheduleDriveSync(1000);
    root.ChronoFolderSync?.run?.();
    setTimeout(refresh, 8000);
  }

  document.addEventListener('click', async event => {
    const button = event.target.closest?.('[data-sync-crypto]');
    if (!button) return;
    const action = button.dataset.syncCrypto,
      input = $('#sync-passphrase'),
      passphrase = input?.value || '';
    if ((action === 'on' || action === 'change') && !passphrase && !(action === 'on' && crypto?.hasPassphrase)) {
      toast('Type a passphrase of at least 8 characters first.');
      input?.focus();
      return;
    }
    if (action === 'forget' || action === 'off') {
      const ok =
        typeof showDialog !== 'function' ||
        (await showDialog({
          title: action === 'off' ? 'Stop encrypting the copies?' : 'Forget the passphrase?',
          message:
            action === 'off'
              ? 'The copies on Google Drive and in the sync folder will be written again as plain JSON, readable by anyone with access to them.'
              : 'This PC won’t be able to read a copy that is still encrypted. Your tracker on this PC is not affected.',
          actions: [
            { label: 'Cancel', value: 'cancel', role: 'cancel' },
            { label: action === 'off' ? 'Turn Off' : 'Forget', value: 'ok', role: 'default' },
          ],
        })) === 'ok';
      if (!ok) return;
    }
    button.disabled = true;
    try {
      crypto = await call('sync_encryption_set', {
        passphrase: action === 'forget' ? null : passphrase || null,
        enabled: action === 'on' || action === 'change',
      });
      if (input) input.value = '';
      toast(
        {
          on: 'Encrypting the copies off this PC',
          change: 'Passphrase changed',
          off: 'Copies will be written unencrypted',
          forget: 'Passphrase forgotten',
        }[action],
      );
      syncSoon();
    } catch (error) {
      toast(String(error?.message || error));
    } finally {
      button.disabled = false;
      paint();
    }
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Enter' && event.target.id === 'sync-passphrase')
      $('[data-sync-crypto="on"], [data-sync-crypto="change"]')?.click();
  });

  if (typeof onRendered === 'function') onRendered(paint);
  if (tauri?.event) tauri.event.listen('drive:status', () => setTimeout(refresh, 500));
  root.addEventListener('chrono:ready', () => {
    setTimeout(refresh, 5000);
    setTimeout(checkDisk, 3000);
  });
  setInterval(checkDisk, 60 * 60 * 1000);
  root.addEventListener('chrono:save-trouble', event => {
    trouble = event.detail;
    paintNotices();
    notify();
    if (trouble.save || trouble.recovery) checkDisk();
  });
  for (const name of ['chrono:calendar-status', 'chrono:desk-layout', 'chrono:glance'])
    root.addEventListener(name, paintNotices);
  root.addEventListener('chrono:synced', () => setTimeout(refresh, 500));
  root.addEventListener('chrono:features', paint);
  setInterval(refresh, 5 * 60 * 1000);
  // Once the grace period is over, look again straight away.
  setTimeout(refresh, GRACE_MS + 1000);
})(typeof window === 'undefined' ? globalThis : window);
