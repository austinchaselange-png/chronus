'use strict';

// Unlogged-time reminders. The sidebar nudge lives in shell.js; this sends an
// optional Windows notification when the last N hours of waking time are empty
// (Settings › General › Reminders). Its buttons (1.2) name your three most recent
// activities: clicking one logs the empty hours with it, without opening Chronus. Nothing is
// logged unless you click.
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

  // The activities on the reminder's buttons: your three most recent (1.2).
  function recentActivities(limit) {
    const s = appState();
    return (s?.preferences?.recentActivities || [])
      .map(code => s.categories.find(c => c.code === code && c.active && c.code !== 'X'))
      .filter(Boolean)
      .slice(0, limit);
  }

  // A reminder whose buttons log the unlogged hours with one of your recent activities,
  // without opening Chronus. Without buttons (no recent activities, or no Windows toast),
  // the plain notification.
  // What the active-app rules say the run was (Reminder buttons follow your apps, 1.2.1): the
  // activity most of its half-hours point to, or null.
  async function appSuggestion(run) {
    const s = appState();
    if (!tauri || window.ChronoFeatures?.on('smartReminders') === false || !window.ChronoAppSense?.match) return null;
    if (s?.preferences?.beta?.appSense !== true) return null;
    try {
      const date = localDateKey();
      const slots = (await tauri.core.invoke('app_sense_get', { from: date, to: date }))[date] || {};
      const votes = new Map();
      for (let i = run.from; i <= run.to; i++) {
        const found = window.ChronoAppSense.match(slots[i]);
        if (found) votes.set(found.code, (votes.get(found.code) || 0) + 1);
      }
      const best = [...votes].sort((a, b) => b[1] - a[1])[0]?.[0];
      return best ? s.categories.find(c => c.code === best && c.active) || null : null;
    } catch {
      return null;
    }
  }

  async function remind(title, body, run) {
    const suggested = await appSuggestion(run);
    const choices = suggested
      ? [suggested, ...recentActivities(3).filter(c => c.code !== suggested.code)].slice(0, 3)
      : recentActivities(3);
    const buttons = choices.map(c => ({
      id: JSON.stringify({ log: c.code, date: localDateKey(), from: run.from, to: run.to }),
      label: c.name,
    }));
    if (tauri && buttons.length && window.ChronoFeatures?.on('reminderButtons') !== false) {
      try {
        await tauri.core.invoke('notify_actions', { title, body: `${body} Log it as:`, actions: buttons });
        return;
      } catch {
        /* fall back to the plain notification */
      }
    }
    notify(title, body);
  }

  // A button on the reminder: log the run, as long as it is still empty. Time logged since
  // the reminder is kept; only the empty half-hours at its end are filled.
  async function logFromReminder(request) {
    const s = appState(),
      day = s?.days.find(d => d.date === request.date),
      category = s?.categories.find(c => c.code === request.log);
    if (!day || !category || typeof selectSlots !== 'function' || typeof assignSelection !== 'function') return;
    let from = request.to;
    while (from > request.from && !day.slots[from - 1]) from--;
    if (day.slots[request.to]) {
      toast('That time was logged since the reminder.');
      return;
    }
    if (await selectSlots(request.date, from, request.to)) {
      assignSelection(category.code);
      const length = (request.to - from + 1) / 2;
      toast(`Logged ${length % 1 ? length.toFixed(1) : length} h of ${category.name}`);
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
    remind('Time to log in Chronus', `The last ${len % 1 ? len.toFixed(1) : len} hours aren’t logged yet.`, run);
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
    tauri.event.listen('notify:action', event => {
      try {
        const request = JSON.parse(String(event.payload || ''));
        if (request && typeof request.log === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(request.date))
          logFromReminder({ ...request, from: Math.max(0, request.from | 0), to: Math.min(47, request.to | 0) });
      } catch {
        /* not ours */
      }
    });
  }
  setTimeout(check, 60 * 1000);
})();
