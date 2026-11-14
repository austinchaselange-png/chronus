'use strict';

// Unlogged-time reminders. The sidebar nudge lives in shell.js; this sends an
// optional Windows notification when the last N hours of waking time are empty
// (Settings › General › Reminders). It never changes tracker data.
(function () {
  const tauri = window.__TAURI__;
  let notifiedRun = '';
  const appState = () => (typeof state !== 'undefined' && state?.days ? state : null);

  async function notify(title, body) {
    if (!tauri) return;
    try {
      const granted = await tauri.core.invoke('plugin:notification|is_permission_granted');
      if (granted === false) {
        const p = await tauri.core.invoke('plugin:notification|request_permission');
        if (p !== 'granted') return;
      }
      await tauri.core.invoke('plugin:notification|notify', { options: { title, body } });
    } catch {
      /* notifications unavailable: the sidebar nudge still shows */
    }
  }

  function check() {
    const s = appState();
    const hours = Number(s?.preferences?.reminderHours) || 0;
    if (!s || !hours || typeof unloggedRunsToday !== 'function') return;
    const now = new Date(),
      h = now.getHours() + now.getMinutes() / 60;
    // Quiet overnight: 8 AM – 11 PM, or the hours chosen in Settings › Beta › Limits and reminders.
    const hours_ = window.ChronoLimits?.reminderWindow?.() || { start: 8, end: 23 };
    if (h < hours_.start || h >= hours_.end) return;
    const upto = now.getHours() * 2 + Math.floor(now.getMinutes() / 30) - 1;
    const run = unloggedRunsToday(hours_.start * 2).find(r => r.to === upto); // from the start hour, ending now
    if (!run || (run.to - run.from + 1) / 2 < hours) return;
    const key = `${localDateKey()}:${run.from}`;
    if (key === notifiedRun) return;
    notifiedRun = key;
    const len = (run.to - run.from + 1) / 2;
    notify('Time to log in Chronus', `The last ${len % 1 ? len.toFixed(1) : len} hours aren’t logged yet.`);
  }
  setInterval(check, 5 * 60 * 1000);

  // Tray icon: keep its "Log This Half-Hour As" list in step with recent activities,
  // and do the logging here so undo, saving and recovery work as usual.
  let sentRecent = '';
  function syncTray() {
    const s = appState();
    if (!tauri || !s) return;
    const recent = (s.preferences.recentActivities || [])
      .map(code => s.categories.find(c => c.code === code && c.active))
      .filter(Boolean)
      .slice(0, 8)
      .map(c => ({ code: c.code, name: c.name }));
    const key = JSON.stringify(recent);
    if (key === sentRecent) return;
    sentRecent = key;
    tauri.core.invoke('tray_set_recent', { items: recent }).catch(() => {});
  }
  setInterval(syncTray, 20000);
  setTimeout(syncTray, 3000);
  if (tauri?.event) {
    tauri.event.listen('tray:log', async event => {
      const code = String(event.payload || ''),
        now = new Date(),
        slot = now.getHours() * 2 + Math.floor(now.getMinutes() / 30);
      if (typeof selectSlots !== 'function' || typeof assignSelection !== 'function') return;
      if (await selectSlots(localDateKey(), slot, slot)) {
        assignSelection(code);
        syncTray();
      }
    });
    tauri.event.listen('tray:find', () => window.ChronoQuickFind?.open());
  }
  setTimeout(check, 60 * 1000);
})();
