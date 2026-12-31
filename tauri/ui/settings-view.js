'use strict';

// Settings: tabs, panes and their handlers. Moved out of app.js; it shares
// app.js globals and loads right after it.
const ACCENT_PRESETS = [
  ['#0a84ff', 'Blue'],
  ['#5e5ce6', 'Indigo'],
  ['#ff375f', 'Pink'],
  ['#ff453a', 'Red'],
  ['#ff9f0a', 'Orange'],
  ['#ffd60a', 'Yellow'],
  ['#30d158', 'Green'],
  ['#8e8e93', 'Graphite'],
];
function settingsRow(label, detail, control, extra = '') {
  return `<div class="form-row ${extra}"><div class="form-label"><div>${label}</div>${detail ? `<div class="form-detail">${detail}</div>` : ''}</div><div class="form-control">${control}</div></div>`;
}
// The Group cell: a text field (type a new group) with a button that lists every group.
function groupCellHTML(group) {
  return `<div class="group-cell"><input class="group-field" type="text" data-field="group" value="${esc(group)}" aria-label="Group" autocomplete="off" spellcheck="false"><button type="button" class="group-pick" data-group-pick tabindex="-1" aria-label="Choose a group" title="Choose a group"><svg viewBox="0 0 16 16" width="10" height="10" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m4 6 4 4 4-4"/></svg></button></div>`;
}
function segmentedChoice(name, value, options) {
  return `<div class="segmented choice-segmented" role="radiogroup" data-choice="${name}">${options.map(([v, label]) => `<button type="button" role="radio" aria-checked="${v === value}" class="${v === value ? 'active' : ''}" data-choice-value="${esc(v)}">${esc(label)}</button>`).join('')}</div>`;
}
// Settings tabs: id, label, icon tint and a 24-px line glyph.
function betaPaneHTML() {
  const card = (title, body, foot = '') =>
    `<div class="settings-group"><h2>${title}</h2><div class="form-group">${body}</div>${foot ? `<p class="section-foot">${foot}</p>` : ''}</div>`;
  const b = state.preferences.beta || {},
    sw = (id, on) => `<input class="switch" type="checkbox" id="${id}" ${on !== false ? 'checked' : ''}>`;
  return (
    card(
      'Beta features',
      settingsRow(
        'Project tags',
        'Tag time with a project (right-click › Tag with project…, or Alt+P). Things projects show up too, with hours per project on the Overview and in Things.',
        sw('beta-projects', b.projects),
      ) +
        settingsRow(
          'Plan vs actual',
          'Remembers what you planned, marks planned time you logged differently, and adds a Plan vs actual card.',
          sw('beta-plan', b.planActual),
        ) +
        settingsRow(
          'Smart fill',
          'When you select empty past time, suggests what you usually log then.',
          sw('beta-smart', b.smartFill),
        ) +
        settingsRow(
          'Idle detection',
          'After time away from the PC, offers to log it.',
          sw('beta-idle', b.idle) +
            ` <select id="beta-idle-min">${[30, 60, 120, 180].map(m => `<option value="${m}" ${(b.idleMinutes || 120) === m ? 'selected' : ''}>${m < 60 ? m + ' min' : m / 60 + ' h'}</option>`).join('')}</select>`,
        ) +
        // 1.0.3 additions (off until switched on).
        (window.ChronoNL?.paneRow?.() || '') +
        (window.ChronoTimeBlocking?.paneRow?.() || ''),
      'These may change. Each one only changes your data when you choose something.',
    ) +
    (window.ChronoSyncExtras?.paneHTML?.() || '') +
    (window.ChronoAppSense?.paneHTML?.() || '') +
    (window.ChronoLimits?.paneHTML?.() || '') +
    card(
      'Reminders',
      settingsRow(
        'Unlogged-time nudge',
        'The note above the sidebar tiles when today has unlogged time.',
        sw('beta-nudge', state.preferences.gapNudge),
      ),
    )
  );
}
const SETTINGS_TABS = [
  [
    'general',
    'General',
    '#8e8e93',
    '<circle cx="12" cy="12" r="3"/><path d="M12 2.8v2.4M12 18.8v2.4M2.8 12h2.4M18.8 12h2.4M5.5 5.5l1.7 1.7M16.8 16.8l1.7 1.7M5.5 18.5l1.7-1.7M16.8 7.2l1.7-1.7"/>',
  ],
  [
    'timeline',
    'Timeline',
    '#0a84ff',
    '<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M3 10h18M9 10v10M15 10v10"/>',
  ],
  [
    'goals',
    'Goals',
    '#ff9f0a',
    '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.5"/><circle cx="12" cy="12" r=".8" fill="currentColor"/>',
  ],
  [
    'activities',
    'Activities',
    '#30d158',
    '<path d="M12 3.5 3.5 8 12 12.5 20.5 8z"/><path d="m3.5 12 8.5 4.5 8.5-4.5M3.5 16l8.5 4.5 8.5-4.5"/>',
  ],
  [
    'sidebar',
    'Sidebar',
    '#30b0c7',
    '<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M9.5 4v16M5.6 8.5h1.5M5.6 12h1.5M5.6 15.5h1.5"/>',
  ],
  [
    'accounts',
    'Accounts',
    '#ff9f0a',
    '<circle cx="12" cy="8.5" r="3.5"/><path d="M5 19.5c.8-3.4 3.6-5.5 7-5.5s6.2 2.1 7 5.5"/>',
  ],
  [
    'data',
    'Backups',
    '#5e5ce6',
    '<rect x="3" y="4" width="18" height="5" rx="1.5"/><path d="M5 9v9a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V9M10 13h4"/>',
  ],
  ['sync', 'Sync', '#32ade6', '<path d="M7 18.5a4.5 4.5 0 0 1-.6-9 6 6 0 0 1 11.5 1.5 3.75 3.75 0 0 1-.4 7.5z"/>'],
  [
    'recurring',
    'Recurring',
    '#34c759',
    '<path d="M19 9a7.5 7.5 0 0 0-13.6-2M5 15a7.5 7.5 0 0 0 13.6 2"/><path d="M19.5 4v5h-5M4.5 20v-5h5"/>',
  ],
  [
    'beta',
    'Beta',
    '#bf5af2',
    '<path d="M9 3.5h6M10 3.5v5.2L4.8 18a1.7 1.7 0 0 0 1.5 2.5h11.4a1.7 1.7 0 0 0 1.5-2.5L14 8.7V3.5"/><path d="M7.5 14.5h9"/>',
  ],
  ['about', 'About', '#8e8e93', '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5.5M12 7.6v.1"/>'],
];
let settingsTab = (() => {
  try {
    return localStorage.getItem('chrono.settings.tab') || 'general';
  } catch {
    return 'general';
  }
})();
// Switching tabs only shows another pane: no redraw, so it is instant.
function showSettingsTab(id, { focus = false } = {}) {
  const page = document.querySelector('.settings-v2'),
    target = page?.querySelector(`[data-pane="${id}"]`);
  if (!page || !target) return;
  settingsTab = id;
  try {
    localStorage.setItem('chrono.settings.tab', id);
  } catch {}
  page.dataset.tab = id;
  page.querySelectorAll('.settings-pane').forEach(el => {
    el.hidden = el !== target;
  });
  page.querySelectorAll('[data-settings-tab]').forEach(tab => {
    const on = tab.dataset.settingsTab === id;
    tab.setAttribute('aria-selected', String(on));
    tab.tabIndex = on ? 0 : -1;
    if (on && focus) tab.focus();
  });
  document.getElementById('app')?.scrollTo?.(0, 0);
}
// Opens Settings on a given tab (the Help menu uses it for Sync).
async function openSettings(tab) {
  if (tab) settingsTab = tab;
  if (currentView === 'settings') showSettingsTab(settingsTab);
  else await switchView('settings');
}
document.addEventListener('click', event => {
  const tab = event.target.closest?.('[data-settings-tab]');
  if (tab) showSettingsTab(tab.dataset.settingsTab);
});
document.addEventListener('keydown', event => {
  const tab = event.target.closest?.('[data-settings-tab]');
  if (!tab || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
  const all = [...document.querySelectorAll('[data-settings-tab]')],
    i = all.indexOf(tab),
    next =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? all.length - 1
          : (i + (event.key === 'ArrowRight' ? 1 : -1) + all.length) % all.length;
  event.preventDefault();
  showSettingsTab(all[next].dataset.settingsTab, { focus: true });
});
// Settings › Sidebar: which tiles show under the pages, and in what order.
const TILE_GLYPHS = {
  today:
    '<circle cx="12" cy="12" r="3.6"/><path d="M12 3.5v2M12 18.5v2M3.5 12h2M18.5 12h2M6 6l1.4 1.4M16.6 16.6 18 18M6 18l1.4-1.4M16.6 7.4 18 6"/>',
  week: '<rect x="3.5" y="9.5" width="17" height="5" rx="2.5"/><path d="M9 9.5v5M13.5 9.5v5"/>',
  upcoming: '<path d="M6 21V4M6 4h11l-2.5 4L17 12H6"/>',
  now: '<circle cx="12" cy="12" r="8"/><path d="M12 7.5V12l3 2"/>',
  month: '<rect x="3.5" y="4.5" width="17" height="16" rx="3"/><path d="M3.5 9.5h17M8 3v3M16 3v3"/>',
  sleep: '<path d="M18.5 14.5A7 7 0 0 1 9.5 5.5a7 7 0 1 0 9 9z"/>',
  streak:
    '<path d="M12 21c-3.6 0-6-2.4-6-5.6 0-3.2 2.4-4.8 3.4-7.9.9 1.6 1.8 2.4 2.9 2.7-.2-2.6.6-5 2.6-6.7.4 3.6 5.1 6 5.1 11.6 0 3.4-3.4 5.9-8 5.9z"/>',
  goals:
    '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.5"/><circle cx="12" cy="12" r=".8" fill="currentColor"/>',
  things: '<rect x="4" y="4" width="16" height="16" rx="4.2"/><path d="m8.3 12.3 2.6 2.6 5-5.6"/>',
};
const TILE_ARROWS = {
  up: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m7 14 5-5 5 5"/></svg>',
  down: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m7 10 5 5 5-5"/></svg>',
};
function sidebarTileRowsHTML() {
  const all = window.ChronoGlance?.tiles || [];
  const on = (state.preferences.sidebarTiles || []).filter(id => all.some(t => t[0] === id));
  const ordered = [...on.map(id => all.find(t => t[0] === id)), ...all.filter(t => !on.includes(t[0]))];
  return ordered
    .map(([id, name, detail, tint]) => {
      const i = on.indexOf(id),
        shown = i >= 0;
      return `<div class="form-row tile-row${shown ? '' : ' is-off'}" data-tile="${id}"><span class="tile-icon" style="--tint:${tint}"><svg viewBox="0 0 24 24" aria-hidden="true">${TILE_GLYPHS[id] || ''}</svg></span><div class="form-label"><div>${esc(name)}</div><div class="form-detail">${esc(detail)}</div></div><div class="form-control tile-controls">${shown ? `<button type="button" class="rv-btn" data-tile-move="-1" aria-label="Move ${esc(name)} up" title="Move up" ${i === 0 ? 'disabled' : ''}>${TILE_ARROWS.up}</button><button type="button" class="rv-btn" data-tile-move="1" aria-label="Move ${esc(name)} down" title="Move down" ${i === on.length - 1 ? 'disabled' : ''}>${TILE_ARROWS.down}</button>` : ''}<input class="switch" type="checkbox" data-tile-toggle="${id}" ${shown ? 'checked' : ''} aria-label="Show ${esc(name)}"></div></div>`;
    })
    .join('');
}
const SIDEBAR_PAGES = [
  ['monthly', 'Month', 'Ctrl+2'],
  ['range', 'Range', 'Ctrl+3'],
  ['events', 'Upcoming', 'Ctrl+4'],
  ['dashboard', 'Overview', 'Ctrl+5'],
  ['analysis', 'Insights', 'Ctrl+6'],
  ['notes', 'Notes', 'Ctrl+7'],
  ['review', 'Weekly Review', 'Ctrl+8'],
];
// Hide sidebar pages you don't use, and a section label when all its pages are hidden.
function applyHiddenPages() {
  const hidden = new Set(state?.preferences?.hiddenPages || []);
  document.querySelectorAll('.side-nav [data-view]').forEach(b => {
    b.hidden = hidden.has(b.dataset.view);
  });
  document.querySelectorAll('.side-nav .side-label').forEach(label => {
    // A section emptied by dragging keeps its label, so pages can be dragged back into it.
    let el = label.nextElementSibling,
      pages = 0,
      shown = 0;
    while (el && !el.classList.contains('side-label')) {
      if (el.matches('[data-view]')) {
        pages++;
        if (!el.hidden) shown++;
      }
      el = el.nextElementSibling;
    }
    label.hidden = pages > 0 && shown === 0;
  });
  window.dispatchEvent(new Event('resize')); // re-place the selection highlight
}
window.addEventListener('chrono:ready', applyHiddenPages);
document.addEventListener('change', e => {
  const id = e.target.dataset?.sidebarPage;
  if (!id) return;
  const hidden = new Set(state.preferences.hiddenPages || []);
  e.target.checked ? hidden.delete(id) : hidden.add(id);
  state.preferences.hiddenPages = [...hidden];
  save();
  applyHiddenPages();
});
function sidebarSettingsHTML() {
  const count = state.preferences.sidebarEventCount ?? 3;
  const hidden = new Set(state.preferences.hiddenPages || []);
  const pageRows = SIDEBAR_PAGES.map(([id, name, keys]) =>
    settingsRow(
      name,
      keys,
      `<input class="switch" type="checkbox" data-sidebar-page="${id}" ${hidden.has(id) ? '' : 'checked'}>`,
    ),
  ).join('');
  return (
    `<div class="settings-group" id="sidebar-pages"><h2>Show in sidebar</h2><div class="form-group">${pageRows}</div><p class="section-foot">Hidden pages still open with their shortcut, from the View menu and from Quick Find. Timeline and Settings always show.</p></div>` +
    `<div class="settings-group"><h2>Pages</h2><div class="form-group">${settingsRow(
      'Page icons',
      'Colour gives each page its own tint, like Things. Greyscale keeps the sidebar quiet.',
      segmentedChoice('nav-icons', state.preferences.navIcons === 'mono' ? 'mono' : 'color', [
        ['color', 'Colour'],
        ['mono', 'Greyscale'],
      ]),
    )}</div></div>` +
    `<div class="settings-group"><div class="section-title-row"><h2>Tiles</h2><button class="button small" id="sidebar-tiles-reset">Restore Defaults</button></div><div class="form-group" id="sidebar-tiles">${sidebarTileRowsHTML()}</div><p class="section-foot">Shown tiles sit at the bottom of the sidebar, top to bottom in this order. Turn one on to add it at the end.</p></div>` +
    `<div class="settings-group"><h2>Today tile</h2><div class="form-group">${settingsRow('Top activities to show', 'How many of today’s activities are listed under the bar. 0 shows just the bar.', `<select id="sidebar-today-count">${[0, 1, 2, 3, 4, 5, 6, 7, 8, 10].map(n => `<option value="${n}" ${n === (state.preferences.sidebarTodayCount ?? 5) ? 'selected' : ''}>${n}</option>`).join('')}</select>`)}</div></div>` +
    `<div class="settings-group"><h2>Upcoming tile</h2><div class="form-group">${settingsRow('Events to show', 'Pinned events always show, on top of this many. Hidden events never do.', `<select id="sidebar-event-count">${[0, 1, 2, 3, 4, 5, 6, 8, 10].map(n => `<option value="${n}" ${n === count ? 'selected' : ''}>${n}</option>`).join('')}</select>`)}${settingsRow(
      'Count down in',
      'Auto shows days, then weeks for events more than ten weeks away.',
      `<select id="sidebar-event-unit">${[
        ['auto', 'Auto'],
        ['days', 'Days'],
        ['weeks', 'Weeks'],
        ['months', 'Months'],
      ]
        .map(
          ([v, l]) =>
            `<option value="${v}" ${v === (state.preferences.eventCountdownUnit || 'auto') ? 'selected' : ''}>${l}</option>`,
        )
        .join('')}</select>`,
    )}</div></div>` +
    `<div class="settings-group"><h2>Activities pane</h2><div class="form-group">${settingsRow(
      'Where it shows',
      'In the side panel, Activities takes the right-hand spot that Calendar, Things and MacroTrack use, and opening one of those hides it. Separate keeps it beside the grid, so it can show alongside them.',
      segmentedChoice('rail-mode', state.preferences.activityRailMode === 'separate' ? 'separate' : 'panel', [
        ['panel', 'Side panel'],
        ['separate', 'Separate'],
      ]),
    )}</div></div>`
  );
}
function setSidebarTiles(list) {
  setPreference('sidebarTiles', list);
  window.ChronoGlance?.refresh();
  const box = document.getElementById('sidebar-tiles');
  if (!box) return;
  const focused = document.activeElement,
    tile = focused?.closest?.('[data-tile]')?.dataset.tile,
    which = focused?.dataset?.tileMove ?? (focused?.dataset?.tileToggle ? 'toggle' : null);
  box.innerHTML = sidebarTileRowsHTML();
  // keep keyboard focus on the same control of the same tile
  const row = tile && box.querySelector(`[data-tile="${tile}"]`);
  const again =
    row &&
    (which === 'toggle'
      ? row.querySelector('[data-tile-toggle]')
      : row.querySelector(`[data-tile-move="${which}"]:not(:disabled)`) || row.querySelector('[data-tile-toggle]'));
  again?.focus();
}
document.addEventListener('click', event => {
  const move = event.target.closest?.('#sidebar-tiles [data-tile-move]');
  if (move) {
    const list = [...state.preferences.sidebarTiles],
      id = move.closest('[data-tile]').dataset.tile,
      i = list.indexOf(id),
      j = i + Number(move.dataset.tileMove);
    if (i < 0 || j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
    setSidebarTiles(list);
  } else if (event.target.closest?.('#sidebar-tiles-reset'))
    setSidebarTiles([...(window.ChronoGlance?.defaults || ['today', 'week', 'upcoming'])]);
});
document.addEventListener('change', event => {
  const toggle = event.target.closest?.('#sidebar-tiles [data-tile-toggle]');
  if (toggle) {
    const id = toggle.dataset.tileToggle,
      list = state.preferences.sidebarTiles.filter(x => x !== id);
    setSidebarTiles(toggle.checked ? [...list, id] : list);
  } else if (event.target.id === 'sidebar-today-count') {
    state.preferences.sidebarTodayCount = Number(event.target.value);
    save();
    window.ChronoGlance?.refresh();
  } else if (event.target.id === 'sidebar-event-count') {
    state.preferences.sidebarEventCount = Number(event.target.value);
    save();
    window.ChronoGlance?.refresh();
  } else if (event.target.id === 'sidebar-event-unit') {
    state.preferences.eventCountdownUnit = event.target.value;
    save();
    window.ChronoGlance?.refresh();
  }
});
// Settings › Accounts: every connected service in one place. Filled in after render.
const ACCOUNT_ICONS = {
  calendar: '<img src="assets/gcal-icon@2x.png" width="28" height="28" alt="">',
  // A neutral checklist tile rather than Things' app icon (audit 2026-11-14, #11).
  things:
    '<span class="acct-glyph" style="--tint:#4a8fe7"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="4"/><path d="m8.5 12.3 2.6 2.6 4.6-5.2"/></svg></span>',
  drive:
    '<span class="acct-glyph" style="--tint:#34a853"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M7 18.5a4.5 4.5 0 0 1-.6-9 6 6 0 0 1 11.5 1.5 3.75 3.75 0 0 1-.4 7.5z"/></svg></span>',
};
function accountRow(id, name, detail, actions) {
  return `<div class="form-row acct-row" data-account="${id}"><span class="acct-icon">${ACCOUNT_ICONS[id]}</span><div class="form-label"><div>${name}</div><div class="form-detail acct-detail">${detail}</div></div><div class="form-control acct-actions">${actions}</div></div>`;
}
function accountsPaneHTML() {
  const wait = '<span class="acct-wait">Checking…</span>';
  return `<div class="settings-group"><h2>Connected accounts</h2><div class="form-group" id="accounts-list">${accountRow('calendar', 'Google Calendar', wait, '')}${accountRow('things', 'Things', wait, '')}${Drive ? accountRow('drive', 'Google Drive', wait, '') : ''}</div><p class="section-foot">Each account signs in on its own and is stored encrypted for your Windows account. Calendar is read-only; Things can tick, move and add to-dos; Drive keeps a copy of your tracker.</p></div>`;
}
const ago = ms => {
  if (!ms) return 'never';
  const s = Math.round((Date.now() - ms) / 1000);
  return s < 60
    ? 'just now'
    : s < 3600
      ? `${Math.round(s / 60)} min ago`
      : s < 86400
        ? `${Math.round(s / 3600)} h ago`
        : new Date(ms).toLocaleDateString();
};
async function loadAccounts() {
  const list = document.getElementById('accounts-list');
  if (!list) return;
  const tauri = window.__TAURI__,
    set = (id, detail, actions) => {
      const row = list.querySelector(`[data-account="${id}"]`);
      if (row) row.outerHTML = accountRow(id, row.querySelector('.form-label > div').textContent, detail, actions);
    };
  const dot = on => `<i class="acct-dot ${on ? 'on' : ''}"></i>`;
  const panelBtn = (id, label) => `<button class="button" data-account-open="${id}">${label}</button>`;
  if (!tauri) {
    set('calendar', 'Available in the desktop app.', '');
    set('things', 'Available in the desktop app.', '');
    if (Drive) set('drive', 'Available in the desktop app.', '');
    return;
  }
  tauri.core.invoke('gcal_status').then(
    s =>
      set(
        'calendar',
        s.connected
          ? `${dot(true)}${esc(s.email || 'Connected')} · updated ${ago(s.lastSyncAt)}`
          : `${dot(false)}Not connected`,
        s.connected
          ? panelBtn('calendar', 'Show Calendar') +
              '<button class="button" data-account-signout="calendar">Sign Out</button>'
          : panelBtn('calendar', 'Connect…'),
      ),
    e => set('calendar', esc(e?.message || 'Unavailable'), ''),
  );
  tauri.core.invoke('things_status').then(
    s =>
      set(
        'things',
        s.connected
          ? `${dot(true)}${esc(s.email || 'Connected')} · synced ${ago(s.lastSyncAt)}${s.canWrite ? '' : ' · read-only'}`
          : `${dot(false)}Not connected${s.things3Email ? ' · the Things 3 app is signed in' : ''}`,
        s.connected
          ? panelBtn('things', 'Show Things') + '<button class="button" data-account-signout="things">Sign Out</button>'
          : panelBtn('things', 'Connect…'),
      ),
    e => set('things', esc(e?.message || 'Unavailable'), ''),
  );
  if (Drive)
    Promise.resolve(driveStatus || Drive.status()).then(
      s =>
        set(
          'drive',
          s?.connected
            ? `${dot(true)}${esc(s.email || s.account || 'Connected')}${s.lastSyncAt ? ` · synced ${ago(s.lastSyncAt)}` : ''}`
            : `${dot(false)}Not connected`,
          '<button class="button" data-account-sync>Sync Settings…</button>',
        ),
      () => set('drive', 'Unavailable', ''),
    );
}
document.addEventListener('click', async event => {
  const open = event.target.closest?.('[data-account-open]');
  if (open) {
    document.getElementById(open.dataset.accountOpen === 'calendar' ? 'toggle-calendar' : 'toggle-things')?.click();
    return;
  }
  if (event.target.closest?.('[data-account-sync]')) {
    showSettingsTab('sync');
    return;
  }
  const out = event.target.closest?.('[data-account-signout]');
  if (out) {
    const which = out.dataset.accountSignout,
      label = which === 'calendar' ? 'Google Calendar' : 'Things';
    if (
      !(await confirmDialog(
        `Sign out of ${label}?`,
        'Chronus forgets this sign-in on this PC. Nothing in your account changes.',
        'Sign Out',
      ))
    )
      return;
    try {
      await window.__TAURI__.core.invoke(which === 'calendar' ? 'gcal_disconnect' : 'things_disconnect');
      toast(`Signed out of ${label}`);
    } catch (e) {
      toast(e?.message || 'Couldn’t sign out');
    }
    loadAccounts();
  }
});
// Settings › About
function aboutPaneHTML() {
  return (
    `<div class="settings-about"><img src="assets/chrono-mark.png" alt="" width="72" height="72" draggable="false"><div class="about-name">Chronus</div><div class="about-version" id="about-version">&nbsp;</div><p class="about-line">${driveStatus?.connected ? 'Synced through your Google Drive.' : 'Your data stays on this computer.'}</p></div>` +
    `<div class="settings-group"><h2>On this PC</h2><div class="form-group">${settingsRow('Data folder', '<code class="rv-path" id="about-data">…</code>', '<button class="button" id="about-open-data">Show in Folder</button>')}${settingsRow('Recovery points', 'Copies Chronus keeps before it replaces saved data.', '<button class="button" id="about-open-backups">Show in Folder</button>')}</div></div>` +
    `<div class="settings-group"><h2>Help</h2><div class="form-group">${settingsRow('Keyboard shortcuts', 'Every shortcut for the grid, views, panels and editing.', '<button class="button" id="show-shortcuts">Show…</button>')}${settingsRow('Diagnostics', 'Copies the version, folders and the startup logs of this run and the one before, to paste into a bug report.', '<button class="button" id="about-copy-diag">Copy</button>')}</div></div>`
  );
}
async function loadAbout() {
  const v = document.getElementById('about-version');
  if (!v) return;
  let info = null;
  try {
    info = await window.desktop?.appInfo?.();
  } catch {}
  v.textContent = info
    ? `Version ${info.version}${info.commit ? ` (${info.commit})` : ''} · built ${new Date(`${info.buildDate}T12:00:00`).toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' })}`
    : 'Browser preview';
  const d = document.getElementById('about-data');
  if (d) {
    d.textContent = info?.dataDir || 'This browser’s storage';
    d.title = info?.dataDir || '';
  }
  document.getElementById('about-open-data')?.addEventListener('click', () => window.desktop?.openDataFolder?.());
  document.getElementById('about-open-backups')?.addEventListener('click', () => Storage.openRecoveryFolder());
  document.getElementById('about-copy-diag')?.addEventListener('click', () => {
    const text = [
      `Chronus ${info?.version || '?'} (${info?.commit || '?'}, built ${info?.buildDate || '?'})`,
      `Exe: ${info?.exe || '?'}`,
      `Data: ${info?.dataDir || '?'}`,
      `Days: ${state.days.length} · Activities: ${state.categories.length}`,
      '',
      'startup.log:',
      info?.startupLog || '(none)',
      '',
      // The run before this one: after a crash, this is the log of the run that ended.
      'startup.prev.log (last 80 lines):',
      (info?.previousLog || '(none)').trimEnd().split('\n').slice(-80).join('\n'),
    ].join('\n');
    window.desktop?.clipboardWriteText?.(text) ?? navigator.clipboard?.writeText(text);
    toast('Diagnostics copied');
  });
}
// Activity goals: a target for one activity, per day or per week. Shown beside the
// group goals in Overview and Weekly Review, and on the Goals tile.
function activityGoalRows(counts, days) {
  const rows = (state.goals.activityTargets || []).filter(g => g.hours > 0 && cat(g.code));
  if (!rows.length) return '';
  const n = days.length || 1;
  return (
    '<div class="goal-list goal-list-acts">' +
    rows
      .map(g => {
        const c = cat(g.code),
          actual = (counts[g.code] || 0) / 2,
          // Its rate per day times the days counted: per day, week, month or year (1.2).
          target = Analysis.goalRate(g) * n,
          pct = target ? actual / target : 0;
        return (
          '<div class="goal-row ' +
          (pct >= 1 ? 'is-met' : '') +
          '"><div class="goal-head"><span class="goal-name"><span class="swatch" style="background:' +
          uiColor(c.color) +
          '"></span>' +
          esc(c.name) +
          '<small> · ' +
          // What the goal asks for ("40 h a month"), not its stored weekly share (DT-08).
          Core.goalSpec(g).hours +
          ' h a ' +
          Core.goalSpec(g).period +
          '</small></span><span class="goal-figures"><strong>' +
          actual.toFixed(1) +
          '</strong> of ' +
          target.toFixed(1) +
          ' h</span></div><div class="goal-track"><i style="width:' +
          Math.min(100, pct * 100).toFixed(1) +
          '%;background:' +
          uiColor(c.color) +
          '"></i></div></div>'
        );
      })
      .join('') +
    '</div>'
  );
}
function activityGoalsEditorHTML() {
  const list = state.goals.activityTargets || [];
  const options = sel =>
    state.categories
      .filter(c => c.code !== 'X' && c.active)
      .map(
        c =>
          '<option value="' + esc(c.code) + '"' + (c.code === sel ? ' selected' : '') + '>' + esc(c.name) + '</option>',
      )
      .join('');
  const rows = list
    .map(
      (g, i) =>
        '<div class="form-row ag-row" data-ag="' +
        i +
        '"><span class="swatch" style="background:' +
        uiColor(cat(g.code)?.color) +
        '"></span><select data-ag-field="code" aria-label="Activity">' +
        options(g.code) +
        '</select><label class="number-field"><input type="number" min="0.5" max="8784" step="0.5" data-ag-field="hours" value="' +
        Core.goalSpec(g).hours +
        '" aria-label="Hours"><span>h</span></label>' +
        segmentedChoice('ag-period-' + i, Core.goalSpec(g).period, [
          ['day', 'a day'],
          ['week', 'a week'],
          ['month', 'a month'],
          ['year', 'a year'],
        ]) +
        '<button class="icon-button danger" data-ag-remove="' +
        i +
        '" aria-label="Remove goal" title="Remove goal">' +
        icon('trash') +
        '</button></div>',
    )
    .join('');
  return (
    '<div class="settings-group"><div class="section-title-row"><h2>Activity goals</h2><button class="button small" id="ag-add">' +
    icon('plus', 14) +
    ' Add Goal</button></div><div class="form-group" id="ag-list">' +
    (rows || '<div class="rv-empty">No activity goals yet. Add one to track, say, 2 h of Reading a day.</div>') +
    '</div><p class="section-foot">Saved as you change them. They show in Overview, Weekly Review and the Goals tile. Days with a tag that gives goals the day off, such as Rest day, or leaves them out, such as Vacation, don’t count against a goal.</p></div>'
  );
}
function saveActivityGoals(list, rerenderList = true) {
  state.goals.activityTargets = list;
  save();
  window.ChronoGlance?.refresh();
  if (rerenderList) {
    const box = document.getElementById('ag-list');
    if (box) box.closest('.settings-group').outerHTML = activityGoalsEditorHTML();
  }
}
document.addEventListener('click', e => {
  if (e.target.closest?.('#ag-add')) {
    const first = state.categories.find(c => c.code !== 'X' && c.active);
    if (first)
      saveActivityGoals([...(state.goals.activityTargets || []), { code: first.code, hours: 1, period: 'day' }]);
    return;
  }
  const rm = e.target.closest?.('[data-ag-remove]');
  if (rm) {
    const list = [...(state.goals.activityTargets || [])];
    list.splice(Number(rm.dataset.agRemove), 1);
    saveActivityGoals(list);
    return;
  }
  const choice = e.target.closest?.('[data-choice^="ag-period-"] [data-choice-value]');
  if (choice) {
    const i = Number(choice.closest('[data-choice]').dataset.choice.slice(10)),
      list = [...(state.goals.activityTargets || [])];
    if (list[i]) {
      list[i] = Core.activityGoal(list[i].code, Core.goalSpec(list[i]).hours, choice.dataset.choiceValue);
      saveActivityGoals(list);
    }
  }
});
document.addEventListener('change', e => {
  const f = e.target.closest?.('[data-ag-field]');
  if (!f) return;
  const i = Number(f.closest('[data-ag]').dataset.ag),
    list = [...(state.goals.activityTargets || [])];
  if (!list[i]) return;
  const spec = Core.goalSpec(list[i]);
  list[i] =
    f.dataset.agField === 'hours'
      ? Core.activityGoal(list[i].code, Math.max(0.5, Number(f.value) || 1), spec.period)
      : Core.activityGoal(f.value, spec.hours, spec.period);
  saveActivityGoals(list, f.dataset.agField === 'code');
});
function renderSettingsV3() {
  const p = state.preferences,
    accent = String(p.accent).toLowerCase(),
    groups = [...new Set(state.categories.filter(c => c.code !== 'X').map(c => c.group))],
    allGroups = [...new Set(state.categories.map(c => c.group))];
  const swatches =
    ACCENT_PRESETS.map(
      ([hex, name]) =>
        `<button type="button" class="accent-swatch ${accent === hex ? 'active' : ''}" data-accent="${hex}" style="--swatch:${hex}" title="${name}" aria-label="${name}" aria-pressed="${accent === hex}"></button>`,
    ).join('') +
    `<label class="accent-swatch custom ${ACCENT_PRESETS.some(([hex]) => hex === accent) ? '' : 'active'}" title="Custom color" style="--swatch:${hexColor(p.accent, '#0a84ff')}"><input type="color" id="accent" value="${hexColor(p.accent, '#0a84ff')}" aria-label="Custom accent color"></label>`;
  const appearance = [
    settingsRow(
      'Theme',
      '',
      segmentedChoice('appearance', p.appearance || 'system', [
        ['system', 'Automatic'],
        ['light', 'Light'],
        ['dark', 'Dark'],
      ]),
    ),
    settingsRow('Accent color', '', `<div class="accent-row">${swatches}</div>`),
    settingsRow(
      'Text size',
      'Scales labels, controls and charts. The timeline has its own row height.',
      `<div class="range-setting"><span class="range-cap small">A</span><input id="text-scale" type="range" min="80" max="140" step="5" value="${p.textScale}" aria-label="Text size"><span class="range-cap large">A</span><output class="text-scale-value">${p.textScale}%</output></div>`,
    ),
  ].join('');
  const windowRows = [
    settingsRow(
      'Layout',
      'Applies on this device.',
      `<select id="desk-layout" aria-label="Layout">${window.ChronoDesk.choices.map(([id, name]) => `<option value="${id}" ${window.ChronoDesk.layout === id ? 'selected' : ''}>${name}</option>`).join('')}</select>`,
    ),
    settingsRow(
      'Open Chronus to',
      '',
      `<select id="start-view"><option value="tracker">Timeline</option><option value="monthly">Month</option><option value="range">Range</option><option value="events">Upcoming</option><option value="dashboard">Overview</option><option value="analysis">Insights</option></select>`,
    ),
    settingsRow(
      'Compact sidebar',
      'Use icons in the Signature Desk sidebar. Ctrl+\\ switches between the two.',
      `<input class="switch" type="checkbox" id="compact-nav" ${window.ChronoDesk.compactSidebar ? 'checked' : ''}>`,
    ),
    settingsRow(
      'Time format',
      'How times read across Chronus. System follows the clock in Windows’ regional format.',
      segmentedChoice('time-format', ['12', '24'].includes(p.timeFormat) ? p.timeFormat : 'system', [
        ['system', 'System'],
        ['12', '12-hour'],
        ['24', '24-hour'],
      ]),
    ),
    settingsRow(
      'Week starts on',
      'Used by This week, goals and Overview.',
      segmentedChoice('week-start', p.weekStartsOn === 'sunday' ? 'sunday' : 'monday', [
        ['monday', 'Monday'],
        ['sunday', 'Sunday'],
      ]),
    ),
  ].join('');
  const timeline = [
    settingsRow(
      'Row height',
      'Cells always stretch to fill the width of the window.',
      `<div class="range-setting"><span class="range-cap">${icon('zoomOut', 12)}</span><input id="settings-zoom" type="range" min="20" max="150" step="1" value="${p.timelineZoom}" aria-label="Timeline row height"><span class="range-cap">${icon('zoomIn', 12)}</span><output class="zoom-value">${p.timelineZoom}%</output></div>`,
    ),
    settingsRow(
      'Density',
      'Compact fits more days; At a glance enlarges cells and codes.',
      `${segmentedChoice('layout-profile', p.layoutProfile, [
        ['compact', 'Compact'],
        ['balanced', 'Balanced'],
        ['glance', 'At a glance'],
      ])}<input type="hidden" id="layout-profile" value="${esc(p.layoutProfile)}">`,
    ),
    settingsRow(
      'Start date',
      `The Timeline begins on this day. Earlier days stay in your tracker, Month, Range and Overview.`,
      `<div class="inline"><input type="date" id="timeline-start" value="${esc(timelineStart() || '')}" min="${esc(state.days[0]?.date || '')}" max="${esc(state.days.at(-1)?.date || '')}" aria-label="Timeline start date"><button class="button" id="timeline-start-clear" ${timelineStart() ? '' : 'disabled'}>Clear</button></div>`,
    ),
  ].join('');
  const cellRows = [
    settingsRow(
      'Grid colors',
      'Things 3 matches the rest of the app. Classic keeps the original grid.',
      segmentedChoice('grid-palette', p.gridPalette === 'classic' ? 'classic' : 'things', [
        ['things', 'Things 3'],
        ['classic', 'Classic'],
      ]),
    ),
    settingsRow(
      'Show activity codes',
      'Print each activity’s code inside its cells.',
      `<input class="switch" type="checkbox" id="show-codes" ${p.showCodes ? 'checked' : ''}>`,
    ),
    settingsRow(
      'Show calendar events',
      'A thin bar under the half-hours of each Google Calendar event. Click one to log that time.',
      `<input class="switch" type="checkbox" id="calendar-on-timeline" ${p.calendarOnTimeline !== false ? 'checked' : ''}>`,
    ),
    settingsRow(
      'Shade today’s row',
      'A light grey band behind today. The weekday and date stay in the accent color either way.',
      `<input class="switch" type="checkbox" id="shade-today" ${p.shadeToday !== false ? 'checked' : ''}>`,
    ),
  ].join('');
  const goals = groups
    .map(group => {
      const goal = state.goals.groupTargets.find(g => g.group === group),
        target = goal?.hours ?? goal?.weeklyHours ?? 0,
        period = goal?.period || 'week';
      return settingsRow(
        esc(group),
        '',
        `<div class="inline"><label class="number-field"><input type="number" min="0" max="8784" step="0.5" data-group-goal="${esc(group)}" value="${target}" aria-label="${esc(group)} goal hours"><span>h</span></label><select data-group-goal-period="${esc(group)}" aria-label="${esc(group)} goal period">${[
          ['week', 'a week'],
          ['month', 'a month'],
          ['year', 'a year'],
        ]
          .map(([v, l]) => `<option value="${v}" ${v === period ? 'selected' : ''}>${l}</option>`)
          .join('')}</select></div>`,
        target ? '' : 'is-muted',
      );
    })
    .join('');
  const activities = state.categories
    .map((c, i) => {
      const reserved = c.code === 'X';
      return `<div class="category-editor ${c.active ? '' : 'is-inactive'}" data-category="${i}"><span class="cat-grip" data-cat-grip title="Drag to reorder" aria-hidden="true"><svg viewBox="0 0 8 14" width="8" height="14"><circle cx="2" cy="2" r="1.1"/><circle cx="6" cy="2" r="1.1"/><circle cx="2" cy="7" r="1.1"/><circle cx="6" cy="7" r="1.1"/><circle cx="2" cy="12" r="1.1"/><circle cx="6" cy="12" r="1.1"/></svg></span><label class="color-well" style="--swatch:${hexColor(c.color, '#636366')}" title="Color"><input class="color-field" type="color" data-field="color" value="${hexColor(c.color, '#636366')}" aria-label="${esc(c.name)} color"></label><input class="code-field" type="text" data-field="code" value="${esc(c.code)}" aria-label="Code" ${reserved ? 'disabled title="Reserved not-tracked marker"' : ''}><input class="name-field" type="text" data-field="name" value="${esc(c.name)}" aria-label="Name">${groupCellHTML(c.group)}<input class="switch small" type="checkbox" data-field="active" ${c.active ? 'checked' : ''} aria-label="Show in pickers" title="Show in pickers"><button class="icon-button danger" data-remove="${i}" ${reserved ? 'disabled title="Reserved not-tracked marker"' : 'title="Remove activity"'} aria-label="Remove ${esc(c.name)}">${icon('trash')}</button></div>`;
    })
    .join('');
  // Settings is one page of tabs, like Things 3's preferences window: a toolbar of
  // icon tabs, then grouped cards. Every pane stays in the page (only the chosen one
  // shows), so form drafts, bindings and Drive refreshes work across tabs.
  const tabs = SETTINGS_TABS.filter(([id]) => id !== 'sync' || Drive);
  if (!tabs.some(([id]) => id === settingsTab)) settingsTab = 'general';
  const card = (title, body, foot = '', extra = '') =>
    `<div class="settings-group ${extra}">${title ? `<h2>${title}</h2>` : ''}<div class="form-group">${body}</div>${foot ? `<p class="section-foot">${foot}</p>` : ''}</div>`;
  const pane = (id, body) =>
    `<section class="settings-pane" data-pane="${id}" role="tabpanel" aria-labelledby="settings-tab-${id}"${id === settingsTab ? '' : ' hidden'}>${body}</section>`;
  const tabBar = `<nav class="settings-tabs" role="tablist" aria-label="Settings">${tabs.map(([id, label, tint, glyph]) => `<button type="button" role="tab" class="settings-tab" id="settings-tab-${id}" data-settings-tab="${id}" aria-selected="${id === settingsTab}" tabindex="${id === settingsTab ? 0 : -1}"><span class="st-icon" style="--tint:${tint}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${glyph}</svg></span><span class="st-label">${label}</span></button>`).join('')}</nav>`;
  const panes = [
    pane(
      'general',
      card('Appearance', appearance) +
        card('Window', windowRows) +
        card(
          'Title bar',
          settingsRow(
            'Focus timer',
            'Pick an activity and a length. When the timer ends, that time is logged for you.',
            `<input class="switch" type="checkbox" data-panel-switch="focus" ${p.optionalPanels?.focus !== false ? 'checked' : ''}>`,
          ) +
            settingsRow(
              'Things',
              'A to-do panel beside the timeline for Things 3. It connects to Things Cloud through an unofficial client.',
              `<input class="switch" type="checkbox" data-panel-switch="things" ${p.optionalPanels?.things === true ? 'checked' : ''}>`,
            ) +
            settingsRow(
              'MacroTrack',
              'Shows today’s food log from the MacroTrack app on this PC.',
              `<input class="switch" type="checkbox" data-panel-switch="macrotrack" ${p.optionalPanels?.macrotrack === true ? 'checked' : ''}>`,
            ),
          'Buttons in the title bar. Things and MacroTrack start off for a new tracker. A running focus timer stays visible until it ends.',
        ) +
        card(
          'Shortcuts',
          settingsRow(
            'Quick log from anywhere',
            'Ctrl+Alt+L opens Chronus with the quick-log box, even from other apps. Turn off if another program uses it.',
            `<input class="switch" type="checkbox" id="quick-log-hotkey" ${state.preferences.quickLogHotkey !== false ? 'checked' : ''}>`,
          ),
        ) +
        card(
          'Reminders',
          settingsRow(
            'Unlogged-time nudge',
            'A small note above the sidebar tiles when 1.5 hours or more of today aren’t logged, with a Fill button.',
            `<input class="switch" type="checkbox" id="gap-nudge" ${p.gapNudge !== false ? 'checked' : ''}>`,
          ) +
            settingsRow(
              'Windows notification',
              'Between 8 AM and 11 PM, when the last few hours are unlogged.',
              `<select id="reminder-hours">${[
                [0, 'Off'],
                [1, 'After 1 hour'],
                [2, 'After 2 hours'],
                [3, 'After 3 hours'],
              ]
                .map(
                  ([v, l]) => `<option value="${v}" ${Number(p.reminderHours) === v ? 'selected' : ''}>${l}</option>`,
                )
                .join('')}</select>`,
            ),
        ),
    ),
    pane('timeline', card('Grid', timeline) + card('Cells', cellRows)),
    pane(
      'goals',
      card(
        'Group goals',
        goals || settingsRow('No activity groups', '', ''),
        'Hours across every activity in a group, per week, month or year. Use 0 to hide a goal. Save these with the bar at the bottom. Days a tag leaves out or gives goals off (Settings › Activities › Day tags) don’t count against a goal.',
      ) + activityGoalsEditorHTML(),
    ),
    pane(
      'activities',
      card(
        'Group colors',
        groups
          .map(group => {
            const own = hexColor(p.groupColors?.[group]),
              def = groupDefaultColor(group),
              value = own || def;
            return settingsRow(
              esc(group),
              own ? 'Custom colour' : 'Uses its first activity’s colour',
              `<div class="inline group-color-cell"><label class="color-well" style="--swatch:${uiColor(value) || value}" title="${esc(group)} colour"><input class="color-field" type="color" data-group-color="${esc(group)}" data-default="${def}" data-custom="${own ? '1' : ''}" value="${value}" aria-label="${esc(group)} colour"></label><button type="button" class="button small" data-group-color-reset="${esc(group)}" ${own ? '' : 'disabled'}>Reset</button></div>`,
            );
          })
          .join('') || settingsRow('No activity groups', '', ''),
        'The colour each group gets in Overview, goals and charts. Save with the bar at the bottom.',
      ) +
        `<div class="settings-group"><div class="section-title-row"><h2>Activities</h2><button class="button small" id="add-category">${icon('plus', 14)} Add Activity</button></div><div class="form-group category-list"><div class="category-columns" aria-hidden="true"><span></span><span></span><span>Code</span><span>Name</span><span>Group</span><span>Shown</span><span></span></div><div id="category-editors">${activities}</div></div><p class="section-foot">Drag the handle to reorder activities; the order is used everywhere activities are listed. Turning “Shown” off takes effect at once: hidden activities keep their history but leave the pickers. Renaming a code updates every cell that uses it.</p><datalist id="group-list">${allGroups.map(g => `<option value="${esc(g)}">`).join('')}</datalist></div>`,
    ),
    pane('sidebar', sidebarSettingsHTML()),
    pane(
      'data',
      card(
        'Backup file',
        settingsRow(
          'Export a copy',
          'Save your whole tracker as one file you can keep anywhere.',
          '<button class="button" id="settings-export">Export…</button>',
        ) +
          settingsRow(
            'Restore from a file',
            'Replace your tracker with an exported file. The current one is kept as a recovery point first.',
            '<button class="button" id="settings-import">Restore…</button>',
          ),
      ) + `<div id="recovery-panel" class="recovery-panel"></div>`,
    ),
    Drive ? pane('sync', driveSectionMarkup()) : '',
    pane('accounts', accountsPaneHTML()),
    pane('recurring', window.ChronoRecurring ? window.ChronoRecurring.paneHTML() : ''),
    pane('beta', betaPaneHTML()),
    pane('about', aboutPaneHTML()),
  ].join('');
  return `<div class="settings-page settings-v2" data-tab="${settingsTab}">${tabBar}<div class="settings-body">${panes}</div>
<div class="save-bar" id="settings-save-bar" hidden><span>Unsaved changes to goals or activities</span><button class="button" id="revert-settings">Revert</button><button class="button primary" id="save-settings">Save</button></div></div>`;
}
// The built Timeline is kept aside while another view shows and put back on return,
// when nothing it shows has changed: no save since, same day, same window of days,
// theme and code display, same tracker object. Its handlers and lazy-load observers
// stay attached to its elements, so only scroll and selection need restoring.
