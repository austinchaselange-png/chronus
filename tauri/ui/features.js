'use strict';

// Switches for the newer features (Settings › Beta › New features). Each is on unless you
// switch it off; the choice is kept in preferences.beta.features, so it syncs like the other
// Beta switches. A feature that's off changes nothing: no menu items, no tiles, no prompts, and
// its data (day tags, say) stays in the tracker for when it's switched back on.
(function (root) {
  const FEATURES = [
    {
      key: 'dayTags',
      name: 'Day tags',
      detail:
        'Tag what kind of day it was: Workday, Rest day, Vacation or your own (right-click a half-hour, or a day in Month), or have a tag repeat on weekdays. A tag can give goals the day off or leave its days out of averages, and Overview can show only days with a tag. Set them up in Settings › Activities.',
    },
    {
      key: 'syncHealth',
      name: 'Off-PC copy warnings',
      detail:
        'A note in the sidebar and a daily notification when your changes have been only on this PC for a day. Settings › Sync always shows the state.',
    },
    {
      key: 'quickActions',
      name: 'Ctrl+K actions',
      detail: 'Quick Find also runs actions: log an activity now, go to a date, focus timer, export, sync.',
    },
    {
      key: 'reminderButtons',
      name: 'Reminder buttons',
      detail: 'The unlogged-time notification has buttons that log the empty hours without opening Chronus.',
    },
    {
      key: 'smartReminders',
      name: 'Reminder buttons follow your apps',
      detail:
        'With Active-app suggestions on, the first button is what your apps say you were doing (“Code.exe → Work”).',
    },
    {
      key: 'lastYear',
      name: 'Compare with last year',
      detail: 'Weekly Review shows the change from the same week, month or year a year before.',
    },
    {
      key: 'goalHistory',
      name: 'Goal history',
      detail: 'Weekly Review shows whether each goal was met in each of the last 12 weeks, months or years.',
    },
    {
      key: 'phoneInbox',
      name: 'Log from your phone',
      detail:
        'Lines your phone adds to inbox.txt in the sync folder (“2-4pm study”) are offered for logging when Chronus syncs.',
    },
    {
      key: 'pcSleep',
      name: 'Sleep from PC sleep',
      detail: 'After the PC slept overnight, offers to log that time as Sleep. Nothing is logged unless you say so.',
    },
    {
      key: 'commandLine',
      name: 'Command-line logging',
      detail: 'Chrono.exe --log "2-4pm study" logs from scripts, Stream Deck, AutoHotkey or Task Scheduler.',
    },
    {
      key: 'saveOnHide',
      name: 'Save when hidden',
      detail: 'Saves straight away when Chronus goes to the tray or loses focus, so less is left to save at shutdown.',
    },
    {
      key: 'assistantLink',
      name: 'Link with ChatGPT dot',
      detail:
        'Keeps a short summary of your time and your Things lists, and a receipt for each Chrono.exe --log or --things, in a folder that a ChatGPT dot (or another assistant) allowed to use this PC can read. Settings › Accounts copies the instructions for your dot. Off removes the folder.',
    },
    {
      key: 'reliability',
      name: 'Reliability panel',
      detail: 'Settings › About shows how the last shutdowns and syncs went, from Chronus’s own logs.',
    },
  ];
  const keys = new Set(FEATURES.map(f => f.key));

  /** Whether `key` is on in `state` (on unless switched off). */
  function on(key, s = typeof state !== 'undefined' ? state : null) {
    return s?.preferences?.beta?.features?.[key] !== false;
  }

  const api = { FEATURES, on };
  root.ChronoFeatures = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (typeof document === 'undefined') return;

  const esc = v =>
    String(v ?? '').replace(
      /[&<>"']/g,
      ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch],
    );

  function cardHTML() {
    const rows = FEATURES.map(
      f =>
        `<div class="form-row"><div class="form-label"><div>${esc(f.name)}</div><div class="form-detail">${esc(f.detail)}</div></div><div class="form-control"><input class="switch" type="checkbox" data-feature="${f.key}" aria-label="${esc(f.name)}" ${on(f.key) ? 'checked' : ''}></div></div>`,
    ).join('');
    return `<div class="settings-group" id="features-card"><h2>New features</h2><div class="form-group">${rows}</div><p class="section-foot">On unless you switch them off. Switching one off hides it and keeps its data.</p></div>`;
  }
  function paint() {
    const pane = document.querySelector('.settings-v2 [data-pane="beta"]');
    if (!pane) return;
    const card = pane.querySelector('#features-card');
    if (card) card.outerHTML = cardHTML();
    else pane.insertAdjacentHTML('afterbegin', cardHTML());
  }
  document.addEventListener('change', event => {
    const key = event.target.dataset?.feature;
    if (!key || !keys.has(key) || typeof state === 'undefined') return;
    const beta = state.preferences.beta || {};
    state.preferences.beta = { ...beta, features: { ...(beta.features || {}), [key]: event.target.checked } };
    if (typeof save === 'function') save();
    // Each feature repaints what it shows (tiles, dots, menus) on this.
    root.dispatchEvent(new CustomEvent('chrono:features', { detail: { key, on: event.target.checked } }));
    root.ChronoGlance?.refresh();
  });
  if (typeof onRendered === 'function') onRendered(paint);
  else root.addEventListener('chrono:rendered', paint);
})(typeof window === 'undefined' ? globalThis : window);
