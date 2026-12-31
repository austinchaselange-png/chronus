const Core = window.TimeTrackerCore,
  Storage = window.TimeTrackerStorage,
  EditorState = window.ChronoEditorState,
  Analysis = window.TimeTrackerAnalysis,
  TimelineLayout = window.TimeTrackerLayout,
  $ = s => document.querySelector(s),
  $$ = s => [...document.querySelectorAll(s)];
const esc = v =>
  String(v ?? '').replace(
    /[&<>"']/g,
    c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' })[c],
  );
// Each half-hour's start ("2:30 PM" or "14:30"), and the end of the day at 48. Filled again
// when Settings › General › Time format changes (1.2). Grids draw one column per half-hour,
// so they take slotHeads(), the first 48: drawn from all 49, the extra column shifted every
// Insights row by one and pushed Mood off the Timeline (audit 3, E-07).
const slotLabels = [];
function refreshSlotLabels() {
  for (let i = 0; i <= 48; i++) slotLabels[i] = Core.clockText(i * 30);
}
const slotHeads = () => slotLabels.slice(0, Core.SLOT_COUNT);
refreshSlotLabels();
// ---------------------------------------------------------------------------
// Platform, icons, dialogs and appearance (v0.14 interface layer)
// ---------------------------------------------------------------------------
const platformName =
  window.desktop?.platform ||
  (/Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)
    ? 'darwin'
    : /Win/.test(navigator.platform || '')
      ? 'win32'
      : 'linux');
const isMac = platformName === 'darwin';
document.documentElement.dataset.platform = platformName;
// Shortcut labels follow the platform: ⌘C on macOS, Ctrl+C elsewhere.
function shortcutLabel(spec) {
  if (!spec) return '';
  if (!isMac) return spec.replace(/Mod/g, 'Ctrl').replace(/Opt/g, 'Alt');
  return spec
    .split('+')
    .map(
      part =>
        ({ Mod: '⌘', Ctrl: '⌃', Opt: '⌥', Alt: '⌥', Shift: '⇧', Enter: '↩', Delete: '⌫', Esc: 'esc', Tab: '⇥' })[
          part
        ] || part,
    )
    .join('');
}
const svgIcon = (body, size = 16) =>
  `<svg class="icon" width="${size}" height="${size}" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
const ICONS = {
  grid: '<g transform="scale(.6667)" stroke-width="2"><rect x="3" y="3" width="7" height="7" rx="2"/><rect x="14" y="3" width="7" height="7" rx="2"/><rect x="3" y="14" width="7" height="7" rx="2"/><rect x="14" y="14" width="7" height="7" rx="2"/></g>',
  chart: '<g transform="scale(.6667)" stroke-width="2"><path d="M4 4v16h17M8 15l4-5 4 3 5-7"/></g>',
  notes:
    '<g transform="scale(.6667)" stroke-width="2"><path d="M7 3h7l4 4v14H7z"/><path d="M14 3v4h4M10 12h5M10 16h5"/></g>',
  flagUp: '<g transform="scale(.6667)" stroke-width="2"><path d="M6 21V4M6 4h11l-2.5 4L17 12H6"/></g>',
  // Same drawing as Weekly Review's sidebar icon (index.html), so the page header matches it.
  calendarCheck:
    '<g transform="scale(.6667)" stroke-width="2"><rect x="3.5" y="4.5" width="17" height="16" rx="3"/><path d="M3.5 9.5h17M8 3v3M16 3v3M7.5 15.5l2.5 2 5-5"/></g>',
  plus: '<path d="M8 3.25v9.5M3.25 8h9.5"/>',
  layers: '<rect x="2.5" y="2.5" width="11" height="11" rx="2.5"/><path d="M2.9 13.1 13.1 2.9"/>',
  minusCircle: '<circle cx="8" cy="8" r="5.75"/><path d="M5.5 8h5"/>',
  swap: '<path d="M3 5.5h9.5M10 3l2.5 2.5L10 8M13 10.5H3.5M6 8l-2.5 2.5L6 13"/>',
  repeat:
    '<path d="M12.75 6.25A5 5 0 0 0 3.6 5.1M3.25 9.75a5 5 0 0 0 9.15 1.15"/><path d="M3.25 2.75v2.6h2.6M12.75 13.25v-2.6h-2.6"/>',
  check: '<path d="m3.5 8.5 3 3 6-7"/>',
  clock: '<circle cx="8" cy="8" r="5.75"/><path d="M8 4.75V8l2.25 1.5"/>',
  people:
    '<circle cx="6" cy="5.25" r="2.25"/><path d="M2.25 13c.3-2.2 1.8-3.5 3.75-3.5s3.45 1.3 3.75 3.5"/><path d="M10.5 3.2a2.1 2.1 0 0 1 0 4.1M11.6 9.6c1.2.4 1.95 1.6 2.15 3.4"/>',
  pencil: '<path d="M10.5 3.25 12.75 5.5 6 12.25l-3 .75.75-3z"/><path d="m9.25 4.5 2.25 2.25"/>',
  copy: '<rect x="5.25" y="5.25" width="8" height="8" rx="1.75"/><path d="M10.75 5.25V4.5a1.75 1.75 0 0 0-1.75-1.75H4.5A1.75 1.75 0 0 0 2.75 4.5V9a1.75 1.75 0 0 0 1.75 1.75h.75"/>',
  paste:
    '<rect x="3.25" y="3.5" width="9.5" height="10" rx="2"/><path d="M6 3.5V3a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v.5M5.75 7.5h4.5M5.75 10h3"/>',
  arrowRight: '<path d="M3 8h10M9.5 4.5 13 8l-3.5 3.5"/>',
  arrowDown: '<path d="M8 3v10M4.5 9.5 8 13l3.5-3.5"/>',
  trash:
    '<path d="M3 4.5h10M6.5 4.5V3.25h3V4.5M4.5 4.5l.6 8.1a1.25 1.25 0 0 0 1.25 1.15h3.3a1.25 1.25 0 0 0 1.25-1.15l.6-8.1"/>',
  undo: '<path d="M5.5 3.5 2.75 6.25 5.5 9"/><path d="M2.75 6.25h6.5a3.75 3.75 0 0 1 0 7.5H7"/>',
  redo: '<path d="m10.5 3.5 2.75 2.75L10.5 9"/><path d="M13.25 6.25h-6.5a3.75 3.75 0 0 0 0 7.5H9"/>',
  sidebar: '<rect x="2" y="2.75" width="12" height="10.5" rx="2.25"/><path d="M10 2.75v10.5"/>',
  search: '<circle cx="7" cy="7" r="4.25"/><path d="m10.25 10.25 3 3"/>',
  chevronLeft: '<path d="M10 3.5 5.5 8l4.5 4.5"/>',
  chevronRight: '<path d="M6 3.5 10.5 8 6 12.5"/>',
  close: '<path d="m4.5 4.5 7 7M11.5 4.5l-7 7"/>',
  fit: '<path d="M2.75 6V3.75a1 1 0 0 1 1-1H6M10 2.75h2.25a1 1 0 0 1 1 1V6M13.25 10v2.25a1 1 0 0 1-1 1H10M6 13.25H3.75a1 1 0 0 1-1-1V10"/>',
  gear: '<circle cx="8" cy="8" r="2"/><path d="M8 1.75v1.5M8 12.75v1.5M14.25 8h-1.5M3.25 8h-1.5M12.42 3.58l-1.06 1.06M4.64 11.36l-1.06 1.06M12.42 12.42l-1.06-1.06M4.64 4.64 3.58 3.58"/>',
  zoomIn: '<path d="M8 4v8M4 8h8"/>',
  zoomOut: '<path d="M4 8h8"/>',
  target: '<circle cx="8" cy="8" r="5.75"/><circle cx="8" cy="8" r="1.5" fill="currentColor" stroke="none"/>',
  flag: '<path d="M3.75 14V2.75M3.75 3.25h8l-1.75 3 1.75 3h-8"/>',
  pin: '<path d="M6 2.75h4M6.75 2.75v3.5L4.5 9h7L9.25 6.25v-3.5M8 9v4.25"/>',
};
const icon = (name, size) => svgIcon(ICONS[name] || '', size);
// A sheet-style replacement for alert()/confirm(). Resolves to the chosen action value.
let closeActiveDialog = null;
function showDialog({
  title,
  message = '',
  detail = '',
  actions = [{ label: 'OK', value: true, role: 'default' }],
  tone = 'info',
}) {
  // Only one dialog at a time: a dialog that is replaced resolves as cancelled and
  // removes its keyboard handler, so no stale listener can swallow keystrokes.
  closeActiveDialog?.();
  return new Promise(resolve => {
    document.querySelector('#chrono-dialog')?.remove();
    const previous = document.activeElement;
    const markup = `<div class="dialog-scrim" id="chrono-dialog"><section class="dialog dialog-${esc(tone)}" role="alertdialog" aria-modal="true" aria-labelledby="dialog-title" aria-describedby="dialog-message"><div class="dialog-mark" aria-hidden="true"><img src="assets/chrono-mark-glyph.svg" alt=""></div><h2 id="dialog-title">${esc(title)}</h2>${message ? `<p id="dialog-message">${esc(message)}</p>` : ''}${detail ? `<pre class="dialog-detail">${esc(detail)}</pre>` : ''}<div class="dialog-actions">${actions.map((action, index) => `<button type="button" class="button ${action.role === 'default' ? 'primary' : ''} ${action.role === 'destructive' ? 'destructive' : ''}" data-dialog-index="${index}">${esc(action.label)}</button>`).join('')}</div></section></div>`;
    document.body.insertAdjacentHTML('beforeend', markup);
    const scrim = document.querySelector('#chrono-dialog');
    let done = false;
    const finish = value => {
      if (done) return;
      done = true;
      closeActiveDialog = null;
      scrim.classList.add('closing');
      scrim.id = '';
      document.removeEventListener('keydown', onKey, true);
      setTimeout(() => scrim.remove(), 140);
      previous?.focus?.({ preventScroll: true });
      resolve(value);
    };
    const cancelAction = actions.find(action => action.role === 'cancel');
    const defaultAction = actions.find(action => action.role === 'default') || actions.at(-1);
    const onKey = event => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        finish(cancelAction ? cancelAction.value : false);
      } else if (event.key === 'Enter' && !event.target.closest?.('button')) {
        event.preventDefault();
        event.stopPropagation();
        finish(defaultAction.value);
      } else if (event.key === 'Tab') {
        const buttons = [...scrim.querySelectorAll('button')],
          index = buttons.indexOf(document.activeElement);
        event.preventDefault();
        buttons[(index + (event.shiftKey ? -1 : 1) + buttons.length) % buttons.length]?.focus();
      } else event.stopPropagation();
    };
    document.addEventListener('keydown', onKey, true);
    closeActiveDialog = () => finish(cancelAction ? cancelAction.value : false);
    scrim
      .querySelectorAll('[data-dialog-index]')
      .forEach(button => (button.onclick = () => finish(actions[Number(button.dataset.dialogIndex)].value)));
    scrim.querySelector('.button.primary, .button.destructive, button')?.focus({ preventScroll: true });
  });
}
const alertDialog = (title, message = '', detail = '') =>
  showDialog({ title, message, detail, tone: 'warning', actions: [{ label: 'OK', value: true, role: 'default' }] });
const confirmDialog = (title, message, confirmLabel = 'OK', destructive = false) =>
  showDialog({
    title,
    message,
    tone: destructive ? 'warning' : 'info',
    actions: [
      { label: 'Cancel', value: false, role: 'cancel' },
      { label: confirmLabel, value: true, role: destructive ? 'destructive' : 'default' },
    ],
  });
// Near-black activity colours (Sleep is #242424) vanish against the dark window, so
// dark appearance draws them lifted toward graphite. Stored colours never change.
const uiColorCache = new Map();
// Only #rrggbb ever reaches a style attribute; anything else falls back.
const hexColor = (v, fallback = '') => (typeof v === 'string' && /^#[\da-f]{6}$/i.test(v) ? v : fallback);
// Code text is chosen for contrast against the colour actually drawn, so any
// activity colour stays legible (stored colours are never changed).
const readableTextCache = new Map();
function readableText(hex) {
  if (readableTextCache.has(hex)) return readableTextCache.get(hex);
  const m = /^#([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(hex);
  let out = '#ffffff';
  if (m) {
    const lin = v => {
      v /= 255;
      return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    };
    const L = 0.2126 * lin(parseInt(m[1], 16)) + 0.7152 * lin(parseInt(m[2], 16)) + 0.0722 * lin(parseInt(m[3], 16));
    const whiteContrast = 1.05 / (L + 0.05),
      darkContrast = (L + 0.05) / 0.05;
    out = whiteContrast >= darkContrast ? '#ffffff' : '#000000';
  }
  readableTextCache.set(hex, out);
  return out;
}
// Cell colours come from one generated stylesheet with a rule per activity
// (class k<id> for the main colour, q<id> for the second activity), not from an
// inline style on each of the thousands of cells: much less markup to parse
// and style on every redraw. Ids are per code and never reused.
const cellColorIds = new Map();
let cellColorKey = '';
function cellColorId(code) {
  if (!cellColorIds.has(code)) cellColorIds.set(code, cellColorIds.size + 1);
  return cellColorIds.get(code);
}
function cellColorClasses(category, secondaryCategory, filled, split) {
  return `${filled ? ` k${category ? cellColorId(category.code) : 0}` : ''}${split ? ` q${secondaryCategory ? cellColorId(secondaryCategory.code) : 0}` : ''}`;
}
function ensureCellColorSheet() {
  if (!state) return;
  const key =
    document.documentElement.dataset.theme + '|' + state.categories.map(c => `${c.code}=${c.color}`).join('|');
  if (key === cellColorKey) return;
  cellColorKey = key;
  let css =
    '.slot.k0{--cell-color:#636366;--cell-text:#ffffff}.slot.q0{--secondary-color:#636366;--secondary-text:#ffffff}';
  for (const c of state.categories) {
    const id = cellColorId(c.code),
      color = uiColor(c.color) || '#636366';
    css += `.slot.k${id}{--cell-color:${color};--cell-text:${readableText(color)}}.slot.q${id}{--secondary-color:${color};--secondary-text:${readableText(color)}}.slot.w${id}{--with-color:${color};--with-text:${readableText(color)}}`;
  }
  let sheet = document.getElementById('cell-colors');
  if (!sheet) {
    sheet = document.createElement('style');
    sheet.id = 'cell-colors';
    document.head.appendChild(sheet);
  }
  sheet.textContent = css;
}
// WCAG relative luminance of '#rrggbb' (0 black … 1 white), or null for anything else.
function relativeLuminance(hex) {
  const m = /^#([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(String(hex));
  if (!m) return null;
  const lin = v => {
    v /= 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  const [r, g, b] = m.slice(1).map(x => lin(parseInt(x, 16)));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
// Text on an accent-coloured fill: white, except on light accents such as Yellow.
const accentInk = hex => ((relativeLuminance(hex) ?? 0) > 0.5 ? '#1c1c1e' : '#fff');
function uiColor(hex) {
  hex = hexColor(hex);
  if (!hex || document.documentElement.dataset.theme !== 'dark') return hex;
  if (uiColorCache.has(hex)) return uiColorCache.get(hex);
  let out = hex;
  const m = /^#([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(hex);
  if (m) {
    const [r, g, b] = m.slice(1).map(x => parseInt(x, 16));
    if (relativeLuminance(hex) < 0.045)
      out =
        '#' +
        [r, g, b]
          .map((v, i) =>
            Math.round(v * 0.55 + [142, 142, 147][i] * 0.45)
              .toString(16)
              .padStart(2, '0'),
          )
          .join('');
  }
  uiColorCache.set(hex, out);
  return out;
}
const darkQuery = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
function resolvedTheme() {
  const choice = state?.preferences?.appearance || 'system';
  if (choice === 'light' || choice === 'dark') return choice;
  return darkQuery?.matches === false ? 'light' : 'dark';
}
let lastAppearanceSent = null;
function applyTheme() {
  const theme = resolvedTheme();
  if (document.documentElement.dataset.theme === theme) return;
  document.documentElement.dataset.theme = theme;
  try {
    localStorage.setItem('chrono-theme', theme);
  } catch {}
  document.documentElement.style.colorScheme = theme;
  const appearance = state?.preferences?.appearance || 'system';
  if (appearance !== lastAppearanceSent) {
    lastAppearanceSent = appearance;
    try {
      window.desktop?.setAppearance?.(appearance);
    } catch {}
  }
}
darkQuery?.addEventListener?.('change', () => {
  if (state) {
    applyTheme();
    render();
  }
});
let state,
  currentView = 'tracker',
  selectedMonth = 8,
  selectedPeriod = 'Last 7 Days',
  analysisMode = 'PERCENT',
  paintedSelection = new Set(),
  paintedBoundary = new Map(),
  paintedActiveKey = null,
  visibleGridDaysCache = null,
  visibleGridDaysCacheGrid = null,
  selectionUICount = null,
  saveTimer,
  saveQueue = Promise.resolve(),
  saveVersion = 0,
  savePending = false,
  pickerPurpose = 'primary',
  selectionCache = null,
  selectionCacheGrid = null,
  dayIndexSource = null,
  dayIndexCache = null,
  slotElementIndex = new Map();
const editorState = EditorState.create();
function dispatchEditor(action) {
  const next = EditorState.reduce(editorState, action);
  if (next !== editorState) {
    if (next.anchorCell !== editorState.anchorCell || next.extentCell !== editorState.extentCell) selectionCache = null;
    Object.assign(editorState, next);
  }
  return editorState;
}
function selectionForCurrentGrid() {
  const grid = $('.time-grid');
  if (selectionCache === null || selectionCacheGrid !== grid) {
    selectionCacheGrid = grid;
    selectionCache = new Set(EditorState.selectionKeys(editorState, visibleGridDays(), Core.SLOT_COUNT));
  }
  return selectionCache;
}
function setRangeFromKeys(keys) {
  const days = visibleGridDays(),
    bounds = EditorState.rangeFromKeys(keys, days);
  if (bounds) dispatchEditor({ type: 'SET_RANGE', anchor: bounds.anchor, extent: bounds.current });
  else dispatchEditor({ type: 'CLEAR_SELECTION' });
  selectionCacheGrid = $('.time-grid');
  selectionCache = new Set(EditorState.selectionKeys(editorState, days, Core.SLOT_COUNT));
}
// The editor state lives in EditorState; these window properties let other scripts read and
// set it by its old names. The setters are arrows whose return value is ignored.
/* eslint-disable no-setter-return */
Object.defineProperties(window, {
  selection: { configurable: false, get: selectionForCurrentGrid, set: value => setRangeFromKeys(value || []) },
  selectionBounds: {
    configurable: false,
    get: () => EditorState.selectionBounds(editorState),
    set: value =>
      value
        ? dispatchEditor({ type: 'SET_RANGE', anchor: value.anchor, extent: value.current })
        : dispatchEditor({ type: 'CLEAR_SELECTION' }),
  },
  activePoint: {
    configurable: false,
    get: () => editorState.activeCell,
    set: value => dispatchEditor({ type: 'SET_ACTIVE_CELL', point: value }),
  },
  dragState: {
    configurable: false,
    get: () => editorState.dragSession,
    set: value =>
      value
        ? dispatchEditor({
            type: 'BEGIN_SELECTION',
            anchor: value.anchor,
            extent: value.current,
            pointerId: value.pointerId,
            dragSession: value,
          })
        : dispatchEditor({ type: 'END_SELECTION' }),
  },
  hoveredCell: {
    configurable: false,
    get: () => editorState.hoverCell,
    set: cell => dispatchEditor({ type: 'SET_HOVER', cell }),
  },
  quickEntry: {
    configurable: false,
    get: () => editorState.quickEntry,
    set: value =>
      value
        ? dispatchEditor({ type: editorState.quickEntry ? 'UPDATE_QUICK_ENTRY' : 'BEGIN_QUICK_ENTRY', value })
        : dispatchEditor({ type: 'END_QUICK_ENTRY' }),
  },
  fillState: {
    configurable: false,
    get: () => editorState.fillPreview,
    set: value =>
      value
        ? dispatchEditor({
            type: editorState.fillPreview ? 'UPDATE_FILL' : 'BEGIN_FILL',
            value,
            pointerId: value.pointerId,
          })
        : dispatchEditor({ type: 'END_FILL' }),
  },
  internalClipboard: {
    configurable: false,
    get: () => editorState.copiedRange,
    set: value => dispatchEditor({ type: 'SET_CLIPBOARD', value }),
  },
  assignmentMode: {
    configurable: false,
    get: () => editorState.assignmentMode,
    set: value => dispatchEditor({ type: 'SET_ASSIGNMENT_MODE', value }),
  },
  editHistory: {
    configurable: false,
    get: () => editorState.editHistory,
    set: value => dispatchEditor({ type: 'SET_HISTORY', value }),
  },
});
/* eslint-enable no-setter-return */
editorState.editHistory = Core.createEditHistory(100);
// Code → category, rebuilt whenever the category list is replaced or resized.
let catMapSource = null,
  catMapLength = -1,
  catMap = new Map();
const cat = code => {
  if (code == null) return undefined;
  if (state.categories !== catMapSource || state.categories.length !== catMapLength) {
    catMapSource = state.categories;
    catMapLength = state.categories.length;
    catMap = new Map();
    for (const c of state.categories) if (!catMap.has(c.code)) catMap.set(c.code, c);
  }
  return catMap.get(String(code));
};
// "With": the activity a half-hour was shared with (an activity code such as Family's), by
// its short name: "Friends / Socialization" reads "Friends". Null for no company.
function withName(code) {
  if (!code) return null;
  const c = cat(code);
  return c ? window.ChronoWith?.short(c.name) || c.name : String(code);
}
// Activities that can be company, best first: those used as company before (or as a second
// activity in a "Social" group), then the rest of the Social group, then everything else.
function withCandidates(exclude = new Set()) {
  const live = state.categories.filter(c => c.active && c.code !== 'X' && !exclude.has(c.code)),
    used = (
      window.ChronoWith?.companions(state.days, { limit: 12, social: code => cat(code)?.group === 'Social' }) || []
    )
      .map(u => live.find(c => c.code === u.code))
      .filter(Boolean),
    social = live.filter(c => c.group === 'Social' && !used.includes(c));
  return { used, social, rest: live.filter(c => !used.includes(c) && !social.includes(c)) };
}
const dateObj = d => new Date(`${d}T12:00:00`);
// Intl formatters are costly to create; build each once and reuse it for every row.
const FORMAT = {
  short: new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }),
  weekday: new Intl.DateTimeFormat(undefined, { weekday: 'short' }),
  long: new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }),
};
const dateLabel = d => FORMAT.short.format(dateObj(d));
const localDateKey = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
// Days from the start of `date`'s week to `date`: weeks start on Monday, or on Sunday when
// Settings says so. Every week in the app goes through this (audit 2026-12-01, C-05).
function weekdayOffset(date) {
  return state?.preferences?.weekStartsOn === 'sunday' ? date.getDay() : (date.getDay() + 6) % 7;
}
let toastTimer = null;
// The tracker grows with the calendar: days through the end of the current year are
// added when needed, and the view refreshes when the date changes while Chronus is open.
function emptyDay(date) {
  return {
    date,
    slots: Array(Core.SLOT_COUNT).fill(null),
    secondarySlots: Array(Core.SLOT_COUNT).fill(null),
    notes: Array(Core.SLOT_COUNT).fill(null),
    planned: Array(Core.SLOT_COUNT).fill(false),
    mood: null,
    energy: null,
    legacyMood: null,
  };
}
function ensureDaysThroughToday() {
  const today = localDateKey();
  let last = state.days
    .map(d => d.date)
    .sort()
    .at(-1);
  if (!last) {
    // An empty tracker starts with the current calendar year. While the older history
    // isn't loaded yet, never before the page's window: those days may exist on disk.
    const from = Storage.historyFrom?.();
    last = from && `${today.slice(0, 4)}-01-01` < from ? from : `${today.slice(0, 4)}-01-01`;
    state.days.push(emptyDay(last));
  } else if (today <= last) return false;
  const endOfYear = `${today.slice(0, 4)}-12-31`,
    cursor = dateObj(last);
  for (;;) {
    cursor.setDate(cursor.getDate() + 1);
    const key = localDateKey(cursor);
    if (key > endOfYear) break;
    state.days.push(emptyDay(key));
  }
  state.days.sort((a, b) => (a.date < b.date ? -1 : 1));
  dayIndexSource = null;
  return true;
}
// Planning ahead: Range can reach past the end of the year, up to a year from today.
// The empty days it needs are added the same way the calendar adds new days.
function ensureDaysThrough(date) {
  const cap = addMonthsKey(localDateKey(), 12),
    target = date > cap ? cap : date;
  const last = state.days
    .map(d => d.date)
    .sort()
    .at(-1);
  if (!last || last >= target) return false;
  const cursor = dateObj(last);
  for (;;) {
    cursor.setDate(cursor.getDate() + 1);
    const key = localDateKey(cursor);
    if (key > target) break;
    state.days.push(emptyDay(key));
  }
  dayIndexSource = null;
  return true;
}
// The page opens with recent days only; the older history is added a moment later.
// Pages that need it (Month, Insights, CSV, renames…) simply update once it arrives.
let historyLoad = null;
// The load failed and so did its one retry (history-notice.js shows a notice then).
let historyLoadFailed = false,
  historyRetried = false;
function loadOlderHistory() {
  if (!Storage.historyFrom?.()) return Promise.resolve(true);
  const base = state;
  const load = (async () => {
    try {
      const history = await Storage.loadHistory();
      // The tracker was replaced meanwhile (Drive pull, restore): that reload loads its own history.
      if (!history || state !== base) return false;
      const held = new Set(state.days.map(d => d.date));
      // With the tracker's day tags: without them normalize took the built-in set, and every tag
      // made in Settings came off the older days (final audit 2026-12-05, DS1).
      const older = Core.normalize({
        schemaVersion: state.schemaVersion,
        year: state.year,
        categories: JSON.parse(JSON.stringify(state.categories)),
        dayTags: JSON.parse(JSON.stringify(state.dayTags || [])),
        preferences: { dayTagSet: 2 },
        days: history.days.filter(d => d && !held.has(d.date)),
      }).days;
      if (older.length) {
        state.days = [...older, ...state.days].sort((a, b) => (a.date < b.date ? -1 : 1));
        dayIndexSource = null;
        visibleGridDaysCache = null;
      }
      Storage.markFullHistory();
      historyLoadFailed = historyRetried = false;
      // A break longer than the window left no days between the last stored day and
      // the window's start: fill that gap, as earlier versions did.
      if (older.length && fillHistoryGap()) dayIndexSource = null;
      // The Timeline only shows recent days, so it doesn't need a redraw; other pages do.
      if (
        older.length &&
        currentView !== 'tracker' &&
        !settingsDirty &&
        !document.querySelector('#note-sheet, #chrono-dialog, #quick-entry')
      ) {
        const position = captureScrollPosition();
        render();
        restoreScrollPosition(position);
      }
      if (older.length) window.dispatchEvent(new Event('chrono:history'));
      return true;
    } catch (error) {
      console.warn('Older days could not be loaded', error);
      if (state === base) historyLoadFailedOnce();
      return false;
    } finally {
      if (historyLoad === load) historyLoad = null;
    }
  })();
  historyLoad = load;
  return load;
}
// First failure: try once more shortly. Second: tell the pages that add up older days.
function historyLoadFailedOnce() {
  if (!historyRetried) {
    historyRetried = true;
    setTimeout(() => loadOlderHistory(), HistoryNotice.RETRY_MS);
    return;
  }
  historyLoadFailed = true;
  showHistoryNotice();
}
function showHistoryNotice() {
  document.querySelector('.history-notice')?.remove();
  if (!HistoryNotice.shouldShow({ failed: historyLoadFailed, historyFrom: Storage.historyFrom?.(), view: currentView }))
    return;
  const page = document.querySelector('#app > .page') || document.querySelector('#app');
  page?.prepend(
    HistoryNotice.build(document, Storage.historyFrom(), async () => {
      if (await loadOlderHistory()) {
        document.querySelector('.history-notice')?.remove();
        render();
      } else showHistoryNotice();
    }),
  );
}
// Adds empty days between consecutive stored days that are more than a day apart
// (only up to today). Returns true when it added any.
function fillHistoryGap() {
  const today = localDateKey(),
    have = new Set(state.days.map(d => d.date)),
    add = [];
  for (let i = 1; i < state.days.length; i++) {
    let key = addDaysKey(state.days[i - 1].date, 1);
    for (let guard = 0; key < state.days[i].date && key <= today && guard < 800; guard++, key = addDaysKey(key, 1))
      if (!have.has(key)) add.push(emptyDay(key));
  }
  if (!add.length) return false;
  state.days = [...state.days, ...add].sort((a, b) => (a.date < b.date ? -1 : 1));
  return true;
}
// Resolves true once the page holds every stored day. Code renames, removals and
// CSV export/import change or read old days, so they wait for this.
async function whenHistoryLoaded() {
  if (!Storage.historyFrom?.()) return true;
  if (historyLoad) {
    await historyLoad;
    if (!Storage.historyFrom()) return true;
  }
  return (await loadOlderHistory()) && !Storage.historyFrom();
}
async function requireFullHistory(what) {
  if (await whenHistoryLoaded()) return true;
  await alertDialog(
    'Older days are still loading',
    `Chronus couldn’t load your history before ${Storage.historyFrom?.() || 'this month'} yet, so ${what} would miss it. Nothing was changed. Try again in a moment.`,
  );
  return false;
}
function addDaysKey(key, n) {
  const d = dateObj(key);
  d.setDate(d.getDate() + n);
  return localDateKey(d);
}
function addMonthsKey(key, n) {
  const d = dateObj(key),
    day = d.getDate();
  d.setDate(1);
  d.setMonth(d.getMonth() + n);
  d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()));
  return localDateKey(d);
}
let renderedDay = localDateKey();
function checkDayRollover() {
  const today = localDateKey();
  if (!state || today === renderedDay) return;
  ensureDaysThroughToday();
  // Month follows the calendar if it was showing the month that just ended (also on New Year).
  if (selectedYear === Number(renderedDay.slice(0, 4)) && selectedMonth === Number(renderedDay.slice(5, 7)) - 1) {
    selectedYear = Number(today.slice(0, 4));
    selectedMonth = Number(today.slice(5, 7)) - 1;
  }
  // Only mark the day as handled once the grid has actually been redrawn;
  // a busy moment (open note, dialog, drag) retries on the next tick.
  const busy =
    dragState ||
    fillState ||
    document.querySelector('#note-sheet, #mood-popover, #chrono-dialog, #cell-context-menu, #quick-entry') ||
    settingsDirty;
  if (busy) return;
  renderedDay = today;
  render();
}
window.addEventListener('focus', checkDayRollover);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) checkDayRollover();
  // Hidden to the tray: write any pending edit now rather than after the debounce, so a
  // Windows sign-out or restart while Chronus sits in the tray can't lose it.
  else if (savePending && !closingInProgress) saveNow('Saving…').catch(() => {});
});
setInterval(checkDayRollover, 60000);
let selectedYear = new Date().getFullYear();
function toast(m, ms = 2000) {
  const e = $('#toast');
  clearTimeout(toastTimer);
  e.textContent = m;
  e.classList.remove('show');
  void e.offsetWidth;
  e.classList.add('show');
  toastTimer = setTimeout(() => e.classList.remove('show'), ms);
}
function setSaveState(message) {
  const indicator = $('#save-state');
  indicator.textContent = message;
  indicator.dataset.status = /failed/i.test(message)
    ? 'error'
    : /saving|restoring|syncing/i.test(message)
      ? 'pending'
      : 'saved';
  indicator.title = message;
  refreshDriveIndicator();
}
function applyPreferences() {
  window.ChronoPanels?.apply(document);
  const zoom = TimelineLayout.clampZoom(state.preferences.timelineZoom);
  const profile = ['compact', 'balanced', 'glance'].includes(state.preferences.layoutProfile)
    ? state.preferences.layoutProfile
    : 'balanced';
  const size = TimelineLayout.cellSize(zoom, profile);
  const textScale = Math.max(80, Math.min(140, Number(state.preferences.textScale) || 100)) / 100;
  // Only touch values that changed: rewriting root variables restyles the whole page.
  const root = document.documentElement,
    setVar = (el, name, value) => {
      if (el.style.getPropertyValue(name) !== String(value)) el.style.setProperty(name, value);
    },
    setData = (name, value) => {
      if (document.body.dataset[name] !== value) document.body.dataset[name] = value;
    };
  setVar(root, '--accent', state.preferences.accent);
  setVar(root, '--on-accent', accentInk(state.preferences.accent));
  for (const name of ['--timeline-cell-size', '--cell-size', '--row']) setVar(root, name, size + 'px');
  cellHeightCap = size;
  setVar(root, '--chrono-code-size', TimelineLayout.PROFILES[profile].codeSize + 'px');
  setVar(document.body, '--chrono-rail-width', railWidthPx() + 'px');
  setVar(root, '--text-scale', String(textScale));
  for (const value of [8, 9, 10, 11, 12, 13, 14, 15, 20]) setVar(root, '--text-' + value, value * textScale + 'px');
  // A narrow window (half a laptop screen) shows the icon sidebar, so the Timeline keeps its room.
  applySidebarWidth();
  setData('shadeToday', String(state.preferences.shadeToday !== false));
  setData('gridPalette', state.preferences.gridPalette === 'classic' ? 'classic' : 'things');
  setData('navIcons', state.preferences.navIcons === 'mono' ? 'mono' : 'color');
  setData('layoutProfile', profile);
  setData('activityRail', state.preferences.showActivityRail === false ? 'hidden' : 'visible');
  // Activities in the shared right-hand panel (with Calendar, Things, MacroTrack) or beside the grid.
  setData('railMode', state.preferences.activityRailMode === 'separate' ? 'separate' : 'panel');
  setData('page', currentView);
  $('#app').classList.toggle('full-width', ['tracker', 'range', 'monthly', 'analysis'].includes(currentView));
  $('#app').classList.toggle('grid-view', ['tracker', 'range', 'monthly'].includes(currentView));
  applyTheme();
  ensureCellColorSheet();
  fitCells();
  scheduleViewportFit();
}
// Cells always fill the timeline's width: the 48 half-hours share whatever room the
// window, sidebar, calendar and activities pane leave, and refit whenever that room
// changes. Row height follows the Row height setting, but a cell never gets much
// taller than it is wide.
// Low enough that the whole day, Mood column included, fits a half-screen window;
// below 14 px the cell codes are hidden (data-zoom-tiny) instead of overflowing.
const MIN_CELL_WIDTH = 7;
let cellHeightCap = 24,
  fitObserver = null,
  fitObserved = null,
  lastFit = '';
function fitCells() {
  const view = document.getElementById('tracker-scroll'),
    root = document.documentElement;
  if (!view || !state) return;
  if (fitObserved !== view) {
    fitObserver?.disconnect();
    fitObserved = view;
    if ('ResizeObserver' in window) {
      fitObserver = new ResizeObserver(() =>
        requestAnimationFrame(() => {
          if (fitObserved?.isConnected) {
            fitCells();
            renderFillHandle();
          }
        }),
      );
      fitObserver.observe(view);
    }
  }
  const css = getComputedStyle(root),
    fixed = ['--day-col', '--date-col', '--mood-col'].reduce(
      (total, name) => total + (parseFloat(css.getPropertyValue(name)) || 0),
      0,
    );
  // Auto-fit (default) fills the window; with it off, the zoom slider sets the width
  // (100% = 30 px per half-hour) and the grid scrolls sideways.
  const width =
    state.preferences.autoFit === false
      ? Math.max(8, Math.round(30 * state.preferences.timelineZoom) / 100)
      : Math.max(MIN_CELL_WIDTH, Math.floor(((view.clientWidth - fixed - 4) / Core.SLOT_COUNT) * 100) / 100);
  // Rows never get shorter than their weekday and date labels at the chosen text size.
  const minRow = Math.max(16, 18 * (parseFloat(css.getPropertyValue('--text-scale')) || 1) - 2);
  let rowHeight = Math.min(cellHeightCap, width * 1.2);
  // Distribute the usable height over a finite range. Keep the normal scrolling
  // timeline for long histories, and leave manual zoom entirely user-controlled.
  if (state.preferences.autoFit !== false && (currentView === 'range' || currentView === 'monthly')) {
    const body = view.querySelector('.grid-body');
    if (body && body.childElementCount <= 35) {
      const rows = body.querySelectorAll('.grid-row').length;
      const dividers = [...body.querySelectorAll('.month-divider')];
      const reserved = dividers.reduce(
        (sum, el) => sum + el.offsetHeight,
        view.querySelector('.grid-head').offsetHeight,
      );
      if (rows > 0) {
        const available = (view.clientHeight - reserved - 10) / rows;
        rowHeight = Math.max(18, Math.min(cellHeightCap + 10, width * 1.7, available));
      }
    }
  }
  const height = Math.round(Math.max(minRow, rowHeight) * 10) / 10;
  const key = `${width}/${height}`;
  if (key === lastFit) return;
  lastFit = key;
  root.style.setProperty('--slot-w', width + 'px');
  root.style.setProperty('--slot', height + 'px');
  requestAnimationFrame(() => fitTimeAxis());
  const small = String(width < 18 || height < 18);
  if (document.body.dataset.zoomSmall !== small) document.body.dataset.zoomSmall = small;
  const tiny = String(width < 14);
  if (document.body.dataset.zoomTiny !== tiny) document.body.dataset.zoomTiny = tiny;
}
// The timeline pane fills the window through flex layout (see chrono.css), so the
// grid scrolls internally without measuring. The fill handle still follows the
// selection when the window resizes.
let viewportFitFrame = null;
function scheduleViewportFit() {
  if (viewportFitFrame !== null) cancelAnimationFrame(viewportFitFrame);
  viewportFitFrame = requestAnimationFrame(() => {
    viewportFitFrame = null;
    if (typeof renderFillHandle === 'function' && state) renderFillHandle();
  });
}
window.addEventListener('resize', scheduleViewportFit);
// Cell tooltips are filled in as the pointer arrives, so grid markup stays small.
document.addEventListener(
  'pointerover',
  event => {
    const cell = event.target.closest?.('.slot[data-key]');
    if (!cell || !state) return;
    const [date, raw] = cell.dataset.key.split('|'),
      day = dayByDate(date);
    if (day) cell.title = cellTitle(day, Number(raw));
  },
  { passive: true },
);
// Each grid view remembers where it was scrolled; a view opened for the first time
// lands on today (or the latest logged day) instead of the first of January.
const viewScroll = new Map();
const scrollMemoryKey = () =>
  currentView === 'monthly'
    ? `monthly:${selectedYear}-${selectedMonth}`
    : currentView === 'range'
      ? `range:${rangeBounds().start}:${rangeBounds().end}`
      : currentView;
function rememberScroll() {
  const view = $('#tracker-scroll');
  if (view) viewScroll.set(scrollMemoryKey(), { top: view.scrollTop, left: view.scrollLeft });
}
function restoreViewScroll() {
  const view = $('#tracker-scroll');
  if (!view) return;
  const saved = viewScroll.get(scrollMemoryKey());
  if (saved) {
    view.scrollTop = saved.top;
    view.scrollLeft = saved.left;
  } else scrollToToday('auto');
}
function scrollToToday(behavior = 'smooth') {
  const view = $('#tracker-scroll');
  if (!view) return;
  const row = document.querySelector(`[data-grid-date="${localDateKey()}"]`) || $$('[data-grid-date]').at(-1);
  if (!row) return;
  const head = view.querySelector('.grid-head')?.getBoundingClientRect().height || 0;
  // Range reads forward from today, so today sits at the top; on the Timeline today sits
  // low with the past week above it and the days ahead below.
  const top =
    currentView === 'range'
      ? row.offsetTop - head - 10
      : row.offsetTop - head - Math.max(0, (view.clientHeight - head) * 0.62);
  view.scrollTo({ top: Math.max(0, top), behavior });
  row.classList.remove('flash');
  void row.offsetWidth;
  if (behavior !== 'auto') row.classList.add('flash');
}
let closingInProgress = false;
let preparingToClose = false;
// A failed save is tried again by itself (F-01). A newer edit already queued, or the close
// handshake, saves it instead, so the retry stands aside for those.
const saveRetry = window.ChronoSaveRetry.create({
  isPending: () => savePending,
  retry: () => (closingInProgress || saveTimer ? undefined : persistPendingSave(saveVersion)),
  onFirstFailure: () => toast(`Could not save. ${saveProblem} Chronus will keep trying.`, 8000),
});
// Why the last save failed, while it hasn't worked since: in the notice, the save indicator's
// tooltip and the sidebar (audit 2026-12-27, I-01). '' when saving works.
let saveProblem = '';
function saveProblemText(error) {
  const text = String(error?.message || error || '')
    .replace(/^Error invoking remote method '[^']+': (?:\w*Error: )?/, '')
    .trim();
  if (/os error (112|39)\b|not enough space|no space left/i.test(text)) return 'The disk is full: free up some space.';
  return text ? (/[.!?]$/.test(text) ? text : `${text}.`) : 'Windows gave no reason.';
}
// For the notices beside the save indicator (sync-health.js): a save that keeps failing, and
// saves that work while recovery points can't be made (I-03).
let saveTrouble = { save: '', recovery: '' };
function setSaveTrouble(next) {
  if (next.save === saveTrouble.save && next.recovery === saveTrouble.recovery) return;
  saveTrouble = next;
  window.dispatchEvent(new CustomEvent('chrono:save-trouble', { detail: next }));
}
// Rust is told whenever the page has something that isn't on disk yet: an edit waiting to be
// saved, or a note being typed whose draft hasn't been written. When Windows shuts down and
// there is nothing, Chronus doesn't wait for the page (audit 2026-12-03, E-02): at a real
// shutdown the page never ran at all, not even its first step, so waiting only made every
// shutdown look like a failure. In order, so an older report can't overtake a newer one.
let reportedUnsaved = false,
  unsavedReports = Promise.resolve();
// The open note's draft on disk (see writeNoteDraft): a write waiting for a pause in typing,
// writes not finished yet, and whether the file holds a draft.
let noteDraftOf = null,
  noteDraftTimer = null,
  noteDraftWrites = 0,
  noteDraftOnDisk = false,
  noteDraftQueue = Promise.resolve();
function reportUnsaved() {
  const unsaved = Boolean(savePending || saveTimer || noteDraftTimer || noteDraftWrites);
  if (unsaved === reportedUnsaved) return;
  reportedUnsaved = unsaved;
  unsavedReports = unsavedReports.then(() => Storage.reportUnsaved?.(unsaved)).catch(() => {});
}
function save(m = 'Saving…', metadata = {}) {
  if (closingInProgress) {
    // Still recorded, so a flush that is running drains it; no timer during close.
    ++saveVersion;
    savePending = true;
    reportUnsaved();
    return;
  }
  clearTimeout(saveTimer);
  const version = ++saveVersion;
  savePending = true;
  setSaveState(m);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    persistPendingSave(version, metadata);
  }, 180);
  reportUnsaved();
  // Every edit goes through here: overlays on the grid (recurring blocks, bands) repaint on it.
  window.dispatchEvent(new Event('chrono:edited'));
}
// Highest edit version already kept as a recovery point, so one edit is never kept twice.
let keptUnsavedVersion = 0;
async function keepUnsavedCopy(snapshot, version) {
  if (version <= keptUnsavedVersion) return true;
  keptUnsavedVersion = version;
  try {
    return !!(await Storage.keepUnsavedEdits(snapshot));
  } catch {
    return false;
  }
}
async function persistPendingSave(version, metadata = {}) {
  // One JSON.stringify of the tracker, sent as is: no deep copy of the whole state first.
  const updatedAt = new Date().toISOString(),
    text = JSON.stringify({ ...state, updatedAt }),
    snapshot = {
      updatedAt,
      get payload() {
        return JSON.parse(text);
      },
    };
  // The generation this snapshot was taken from travels with it through the queue.
  const generation = Storage.currentGeneration?.();
  if (Number.isInteger(generation)) metadata = { ...metadata, generation };
  const operation = saveQueue.catch(() => {}).then(() => Storage.save(text, metadata));
  saveQueue = operation;
  try {
    const result = await operation;
    if (result?.cancelled) {
      // Refused because Drive replaced the tracker meanwhile: the edit is kept as a recovery point, not dropped.
      const kept = result.stale ? await keepUnsavedCopy(snapshot.payload, version) : false;
      if (version === saveVersion) {
        savePending = false;
        const stored = (await Storage.load()) || (await Storage.loadInitial());
        state = Core.normalize(stored);
        ensureDaysThroughToday();
        editHistory = Core.createEditHistory(100);
        resetSelection();
        render();
        loadOlderHistory();
        setSaveState('Edit canceled — saved tracker restored');
        toast(
          kept
            ? `${result.message} It was kept as a recovery point (Settings → Recovery).`
            : result.message || 'Edit canceled',
        );
      }
      saveRetry.succeeded();
      return false;
    }
    saveRetry.succeeded();
    saveProblem = '';
    setSaveTrouble({ save: '', recovery: result?.recoveryError ? saveProblemText(result.recoveryError) : '' });
    if (version === saveVersion) {
      state.updatedAt = snapshot.updatedAt;
      if (result?.metadata) state._chrono = result.metadata;
      savePending = false;
      setSaveState(`Saved ${Core.timeText(new Date(result?.savedAt || snapshot.updatedAt))}`);
      // On disk now: for what keeps a copy in step (the summary for a ChatGPT dot).
      window.dispatchEvent(new CustomEvent('chrono:saved'));
      if (currentView === 'settings') scheduleRecoveryPanelRefresh();
      scheduleDriveSync();
    }
    return true;
  } catch (error) {
    saveProblem = saveProblemText(error);
    setSaveTrouble({ ...saveTrouble, save: saveProblem });
    if (version === saveVersion) setSaveState('Save failed — retrying');
    saveRetry.failed();
    return false;
  } finally {
    reportUnsaved();
  }
}
async function saveNow(message = 'Saving…', metadata = {}) {
  clearTimeout(saveTimer);
  saveTimer = null;
  await saveQueue.catch(() => {});
  // Drain: an edit made while a save is in flight must also reach disk.
  while (savePending) {
    clearTimeout(saveTimer);
    saveTimer = null;
    setSaveState(message);
    if (!(await persistPendingSave(saveVersion, metadata))) return false;
  }
  reportUnsaved();
  return true;
}
const restoreRevisionDirect = Storage.restoreRevision.bind(Storage);
Storage.restoreRevision = async revisionId => {
  if (!(await saveNow('Saving before restore…')))
    throw new Error('Recovery restore stopped because the current tracker could not be saved.');
  return restoreRevisionDirect(revisionId);
};
function captureScrollPosition() {
  const view = $('#tracker-scroll');
  return view ? { top: view.scrollTop, left: view.scrollLeft } : null;
}
function restoreScrollPosition(position) {
  const view = $('#tracker-scroll');
  if (!view || !position) return;
  view.scrollTop = position.top;
  view.scrollLeft = position.left;
}
function dayByDate(date) {
  const days = state?.days || [];
  if (dayIndexSource !== days) {
    dayIndexSource = days;
    dayIndexCache = new Map(days.map(day => [day.date, day]));
  }
  return dayIndexCache.get(date);
}
function selectedCells() {
  return [...selection]
    .map(k => {
      const [date, index] = k.split('|');
      return { day: dayByDate(date), index: Number(index) };
    })
    .filter(x => x.day);
}
let visibleRowIndex = new Map();
function visibleGridDays() {
  const grid = $('.time-grid');
  if (visibleGridDaysCache === null || visibleGridDaysCacheGrid !== grid) {
    visibleGridDaysCacheGrid = grid;
    visibleGridDaysCache = grid
      ? $$('[data-grid-date]')
          .map(row => dayByDate(row.dataset.gridDate))
          .filter(Boolean)
      : [];
    visibleRowIndex = new Map(visibleGridDaysCache.map((day, index) => [day.date, index]));
  }
  return visibleGridDaysCache;
}
// A cell's row is its day's position among the rendered days, looked up by date so
// rows can be prepended without renumbering every cell.
function rowOfCell(cell) {
  visibleGridDays();
  return visibleRowIndex.get(cell.dataset.key.slice(0, cell.dataset.key.indexOf('|'))) ?? 0;
}
function pointForCell(cell) {
  return cell ? { row: rowOfCell(cell), slot: Number(cell.dataset.slot) } : null;
}
// Keyboard navigation and entry must follow the explicit selection, never the
// cell the pointer happens to be hovering over. Hover is visual-only state.
function selectionPoint() {
  return (
    activePoint ||
    selectionBounds?.current ||
    selectionBounds?.anchor ||
    Core.selectionBoundsFromKeys(selection, visibleGridDays())?.current ||
    null
  );
}
function selectedPoint() {
  const days = visibleGridDays();
  if (activePoint) {
    const day = days[activePoint.row],
      key = day ? `${day.date}|${activePoint.slot}` : null;
    if (key && selection.has(key)) return activePoint;
  }
  return (
    selectionBounds?.current || selectionBounds?.anchor || Core.selectionBoundsFromKeys(selection, days)?.anchor || null
  );
}
function setActivePoint(point) {
  activePoint = point ? { row: Number(point.row), slot: Number(point.slot) } : null;
  paintSelection();
}
// Cell edits go through EditEngine (edit-engine.js): snapshot, apply, diff, validate, and roll
// back on any error. These wrappers keep the names other scripts already call.
function setCellExtras(day, index, plan, project, withName) {
  EditEngine.setCellExtras(day, index, plan, project, withName);
}
function snapshotKeys(keys) {
  return EditEngine.snapshot(keys, dayByDate);
}
function updateHistoryControls() {
  const undo = $('#undo-edit'),
    redo = $('#redo-edit');
  if (undo) undo.disabled = !editHistory.undo.length;
  if (redo) redo.disabled = !editHistory.redo.length;
}
function performEdit({ label, affectedKeys, apply, recordHistory = true, persist = true, saveMetadata = {} }) {
  if (closingInProgress) return [];
  return EditEngine.perform(
    {
      dayByDate,
      isKnown: code => Boolean(cat(code)),
      validSecondary: Core.validSecondary,
      ensureSecondarySlots: Core.ensureSecondarySlots,
      syncCell,
      getCategories: () => state.categories,
      setCategories: categories => {
        state.categories = categories;
      },
      commit({ changes, categoriesChanged, categoriesBefore }) {
        if (recordHistory && (changes.length || categoriesChanged))
          Core.recordEdit(editHistory, {
            label,
            changes,
            metadata: categoriesChanged
              ? { categoriesBefore, categoriesAfter: EditEngine.copyCategories(state.categories) }
              : null,
          });
        updateHistoryControls();
        if (selection.size) paintSelectionShapes();
        if (persist && (changes.length || categoriesChanged)) save('Saving…', saveMetadata);
        window.ChronoBeta?.refreshAway();
      },
      onRollback: updateHistoryControls,
    },
    { affectedKeys, apply },
  );
}
function editChanges(keys, mutate, label) {
  return performEdit({ label, affectedKeys: keys, apply: mutate, persist: false });
}
function selectionKeysFromBounds(bounds, days = visibleGridDays()) {
  return bounds ? Core.rectangleKeys(days, bounds.anchor, bounds.current) : [...selection];
}
function noteTargetKeys() {
  const cells = selectedCells();
  if (cells.length !== 1) return [...selection];
  const only = cells[0],
    session = Core.sessionKeys({ days: state.days }, only.day.date, only.index);
  return session.length ? session : [`${only.day.date}|${only.index}`];
}
function updateSelectionUI() {
  const n = selection.size;
  if (n === selectionUICount) return;
  selectionUICount = n;
  const summary = $('#selection-summary');
  if (summary) {
    // Update text in place: rebuilding the pill on every pointer move re-ran its layout.
    if (!summary.firstElementChild)
      summary.innerHTML = `<span class="selection-pill"><strong></strong><span></span><button type="button" id="clear-selection" class="pill-close" title="Deselect (esc)" aria-label="Deselect">${icon('close', 12)}</button></span><span class="selection-hint">Drag to select, then type a code</span>`;
    const hrs = n / 2,
      duration = hrs < 1 ? `${n * 30} min` : `${Number.isInteger(hrs) ? hrs : hrs.toFixed(1)} hr`;
    summary.classList.toggle('has-selection', n > 0);
    if (n) {
      summary.querySelector('.selection-pill strong').textContent = duration;
      summary.querySelector('.selection-pill > span').textContent = `${n} cell${n === 1 ? '' : 's'}`;
    }
  }
  $('#selection-tray')?.classList.toggle('visible', n > 0);
}
const cellByKey = key => {
    let cell = slotElementIndex.get(key);
    if (cell?.isConnected) return cell;
    slotElementIndex = new Map($$('.slot').map(item => [item.dataset.key, item]));
    return slotElementIndex.get(key) || null;
  },
  selectionClasses = [
    'selected',
    'selection-top',
    'selection-right',
    'selection-bottom',
    'selection-left',
    'active-cell',
  ];
function selectionBoundaryClasses(bounds, days) {
  const classes = new Map();
  if (!bounds) return classes;
  const r1 = Math.min(bounds.anchor.row, bounds.current.row),
    r2 = Math.max(bounds.anchor.row, bounds.current.row),
    c1 = Math.min(bounds.anchor.slot, bounds.current.slot),
    c2 = Math.max(bounds.anchor.slot, bounds.current.slot),
    add = (row, slot, name) => {
      const day = days[row];
      if (!day) return;
      const key = `${day.date}|${slot}`;
      if (!selection.has(key)) return;
      let names = classes.get(key);
      if (!names) {
        names = new Set();
        classes.set(key, names);
      }
      names.add(name);
    };
  for (let row = r1; row <= r2; row++) {
    add(row, c1, 'selection-left');
    add(row, c2, 'selection-right');
  }
  for (let slot = c1; slot <= c2; slot++) {
    add(r1, slot, 'selection-top');
    add(r2, slot, 'selection-bottom');
  }
  return classes;
}
// One roving tab stop: the current cell carries tabindex 0, a full spoken name,
// and DOM focus whenever keyboard focus is already in the grid (or nowhere).
let focusedGridKey = null;
function cellSpokenName(key) {
  const [date, rawIndex] = key.split('|'),
    index = Number(rawIndex),
    day = state.days.find(d => d.date === date);
  if (!day) return '';
  const v = day.slots[index],
    secondary = day.secondarySlots?.[index] ?? null,
    c = cat(v),
    split = v && v !== 'X' && Core.validSecondary(v, secondary),
    activity = split
      ? `${c?.name || v} and ${cat(secondary)?.name || secondary}`
      : c?.name || (v === 'X' ? 'Not tracked' : 'Unlogged');
  return `${dateObj(date).toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' })}, ${slotLabels[index]}, ${activity}${Core.withAt(day, index) ? ` with ${withName(Core.withAt(day, index))}` : ''}${day.planned?.[index] ? ', pre-planned' : ''}${day.notes[index] ? ', has note' : ''}`;
}
function gridEntryCell() {
  const now = new Date(),
    slot = now.getHours() * 2 + (now.getMinutes() >= 30 ? 1 : 0);
  return (
    cellByKey(`${localDateKey(now)}|${slot}`) ||
    document.querySelector('.time-grid .grid-row:last-of-type .slot') ||
    document.querySelector('.time-grid .slot')
  );
}
function syncGridFocus(key) {
  const previous = focusedGridKey && cellByKey(focusedGridKey),
    next = key && cellByKey(key);
  if (previous && previous !== next) {
    previous.tabIndex = -1;
    previous.removeAttribute('aria-label');
  }
  focusedGridKey = next ? key : null;
  if (!next) {
    // No selection: still keep one cell reachable with Tab (now on today, else the latest row).
    const fallback = gridEntryCell();
    if (fallback) {
      if (fallback !== previous && previous) {
        previous.tabIndex = -1;
        previous.removeAttribute('aria-label');
      }
      fallback.tabIndex = 0;
      fallback.setAttribute('aria-label', cellSpokenName(fallback.dataset.key));
      focusedGridKey = fallback.dataset.key;
    }
    return;
  }
  next.tabIndex = 0;
  next.setAttribute('aria-label', cellSpokenName(key));
  const focused = document.activeElement;
  if (focused !== next && (!focused || focused === document.body || focused.classList?.contains('slot')))
    next.focus({ preventScroll: true });
}
// The selection is drawn as rounded shapes, one per run of selected cells in a row,
// inset and rounded like the activity blocks (not as squares over whole cells). They
// are placed with the same arithmetic as the now line, so resizing keeps them aligned.
let selectionShapes = [];
const cellPad = (cell, side) => {
  const filled = cell.classList.contains('filled');
  if (side === 'left')
    return filled
      ? cell.classList.contains('run-start')
        ? 'calc(var(--gx) + .75px)'
        : '0px'
      : cell.classList.contains('hour-start')
        ? 'calc(var(--gx) + .75px)'
        : 'var(--gx)';
  return filled ? (cell.classList.contains('run-end') ? 'calc(var(--gx) + .75px)' : '0px') : 'var(--gx)';
};
function paintSelectionShapes() {
  for (const shape of selectionShapes) shape.remove();
  selectionShapes = [];
  if (!selection.size) return;
  const rows = new Map();
  for (const key of selection) {
    const cell = cellByKey(key);
    if (!cell?.parentElement) continue;
    if (!rows.has(cell.parentElement)) rows.set(cell.parentElement, []);
    rows.get(cell.parentElement).push([Number(cell.dataset.slot), cell]);
  }
  for (const [row, cells] of rows) {
    cells.sort((a, b) => a[0] - b[0]);
    for (let start = 0, k = 1; k <= cells.length; k++) {
      if (k < cells.length && cells[k][0] === cells[k - 1][0] + 1) continue;
      const [first, firstCell] = cells[start],
        [last, lastCell] = cells[k - 1],
        padLeft = cellPad(firstCell, 'left');
      const shape = document.createElement('i');
      shape.className = 'sel-shape';
      shape.setAttribute('aria-hidden', 'true');
      shape.style.left = `calc(var(--day-col) + var(--date-col) + var(--slot-w, var(--slot)) * ${first} + ${padLeft})`;
      shape.style.width = `calc(var(--slot-w, var(--slot)) * ${last - first + 1} - ${padLeft} - ${cellPad(lastCell, 'right')})`;
      row.appendChild(shape);
      selectionShapes.push(shape);
      start = k;
    }
  }
}
function paintSelection() {
  for (const key of paintedSelection) {
    if (selection.has(key)) continue;
    const cell = cellByKey(key);
    if (cell) {
      cell.classList.remove(...selectionClasses);
      cell.removeAttribute('aria-selected');
    }
  }
  for (const key of selection) {
    if (paintedSelection.has(key)) continue;
    const cell = cellByKey(key);
    if (cell) {
      cell.classList.add('selected');
      cell.setAttribute('aria-selected', 'true');
    }
  }
  const days = visibleGridDays(),
    nextBoundary = selectionBoundaryClasses(dragState || selectionBounds, days);
  for (const [key, oldClasses] of paintedBoundary) {
    const cell = cellByKey(key);
    if (!cell) continue;
    const nextClasses = nextBoundary.get(key);
    for (const name of oldClasses) if (!nextClasses?.has(name)) cell.classList.remove(name);
  }
  for (const [key, nextClasses] of nextBoundary) {
    const cell = cellByKey(key);
    if (!cell) continue;
    const oldClasses = paintedBoundary.get(key);
    for (const name of nextClasses) if (!oldClasses?.has(name)) cell.classList.add(name);
  }
  const activeDay = activePoint && days[activePoint.row],
    nextActiveKey = activeDay ? `${activeDay.date}|${activePoint.slot}` : null,
    visibleActiveKey = nextActiveKey && selection.has(nextActiveKey) ? nextActiveKey : null;
  if (paintedActiveKey !== visibleActiveKey) {
    if (paintedActiveKey) cellByKey(paintedActiveKey)?.classList.remove('active-cell');
    if (visibleActiveKey) cellByKey(visibleActiveKey)?.classList.add('active-cell');
  }
  syncGridFocus(visibleActiveKey || (selection.size ? [...selection][0] : null));
  paintedSelection = selection;
  paintedBoundary = nextBoundary;
  paintedActiveKey = visibleActiveKey;
  refreshDeskNotes();
  paintSelectionShapes();
  renderFillHandle();
}
function updateRectangle(cell) {
  if (!dragState) return;
  const p = pointForCell(cell);
  if (dragState.current?.row === p.row && dragState.current?.slot === p.slot) return;
  if (p.row !== dragState.anchor.row || p.slot !== dragState.anchor.slot) dragState.moved = true;
  dragState.current = p;
  activePoint = p;
  selectionBounds = { anchor: dragState.anchor, current: p };
  selection = new Set(Core.rectangleKeys(dragState.days, dragState.anchor, p));
  paintSelection();
  updateSelectionUI();
}
function finishDrag() {
  if (!dragState) return;
  dragState = null;
  paintSelection();
}
// Selects half-hours on the Timeline (switching to it, and loading earlier days if
// needed) and optionally opens the activity picker on them. Used by Quick Find, the
// unlogged-time nudge and the calendar blocks on the grid.
async function selectSlots(date, from, to, { pick = false } = {}) {
  if (!['tracker', 'monthly', 'range'].includes(currentView)) await switchView('tracker');
  let days = visibleGridDays(),
    row = days.findIndex(d => d.date === date);
  for (
    let tries = 0;
    row < 0 && tries < 24 && document.getElementById('load-earlier') && (!days[0] || days[0].date > date);
    tries++
  ) {
    showEarlierDays();
    days = visibleGridDays();
    row = days.findIndex(d => d.date === date);
  }
  if (row < 0) {
    toast('That day isn’t on the Timeline');
    return false;
  }
  const a = { row, slot: Math.min(from, to) },
    b = { row, slot: Math.max(from, to) };
  selection = new Set(Core.rectangleKeys(days, a, b));
  selectionBounds = { anchor: a, current: b };
  activePoint = b;
  paintSelection();
  updateSelectionUI();
  const cell = cellByKey(`${date}|${a.slot}`);
  cell?.scrollIntoView({ block: 'center', inline: 'nearest' });
  cell?.focus({ preventScroll: true });
  if (pick && cell) openPicker(cell, 'actual');
  return true;
}
// Today's unlogged half-hours from waking until now: [{from, to}] runs, longest first.
function unloggedRunsToday(minSlot = 0) {
  const today = state.days.find(d => d.date === localDateKey());
  if (!today) return [];
  const now = new Date(),
    upto = Math.min(47, now.getHours() * 2 + Math.floor(now.getMinutes() / 30) - 1),
    runs = [];
  let start = -1;
  for (let i = minSlot; i <= upto + 1; i++) {
    const empty = i <= upto && !today.slots[i];
    if (empty && start < 0) start = i;
    if (!empty && start >= 0) {
      runs.push({ from: start, to: i - 1 });
      start = -1;
    }
  }
  return runs;
}
function resetSelection() {
  selection = new Set();
  selectionBounds = null;
  dragState = null;
  fillState = null;
  activePoint = null;
  paintSelection();
  updateSelectionUI();
}
function boundsForCurrentSelection() {
  return selectionBounds
    ? Core.selectionBounds(selectionBounds.anchor, selectionBounds.current)
    : Core.selectionBoundsFromKeys(selection, visibleGridDays());
}
function renderFillHandle() {
  let handle = document.querySelector('#fill-handle');
  if (fillState) {
    handle?.remove();
    return;
  }
  const bounds = boundsForCurrentSelection(),
    days = visibleGridDays();
  if (
    !bounds ||
    !selection.size ||
    !days.length ||
    currentView === 'settings' ||
    currentView === 'analysis' ||
    currentView === 'dashboard'
  ) {
    handle?.remove();
    return;
  }
  const day = days[bounds.bottom],
    cell = day && cellByKey(`${day.date}|${bounds.right}`);
  if (!cell) return;
  if (!handle) {
    handle = document.createElement('button');
    handle.id = 'fill-handle';
    handle.className = 'fill-handle';
    handle.type = 'button';
    handle.title = 'Drag to repeat this selection';
    handle.setAttribute('aria-label', 'Drag to fill selection');
    document.body.appendChild(handle);
  }
  handle.onpointerdown = e => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const source = boundsForCurrentSelection();
    if (!source) return;
    fillState = { source, days: visibleGridDays(), target: source.current, pointerId: e.pointerId };
    document.body.dataset.filling = 'true';
    try {
      document.documentElement.setPointerCapture(e.pointerId);
    } catch {}
  };
  const rect = cell.getBoundingClientRect();
  handle.style.left = `${Math.max(0, rect.right - 4)}px`;
  handle.style.top = `${Math.max(0, rect.bottom - 4)}px`;
}
function beginFillAt(cell) {
  if (!fillState || !cell) return;
  const point = pointForCell(cell);
  if (fillState.target?.row === point.row && fillState.target?.slot === point.slot) return;
  const origin = { row: fillState.source.top, slot: fillState.source.left };
  fillState.target = point;
  const preview = Core.rectangleKeys(fillState.days, origin, point);
  selection = new Set(preview);
  selectionBounds = { anchor: origin, current: point };
  paintSelection();
  updateSelectionUI();
}
function finishFill() {
  if (!fillState) return false;
  const fill = fillState;
  fillState = null;
  delete document.body.dataset.filling;
  const origin = { row: fill.source.top, slot: fill.source.left },
    target = { anchor: origin, current: fill.target },
    days = fill.days,
    keys = Core.rectangleKeys(days, target.anchor, target.current);
  const changes = performEdit({
    label: 'Fill selection',
    affectedKeys: keys,
    apply: () => Core.fillRectangle(days, fill.source, target),
  });
  selection = new Set(keys);
  selectionBounds = target;
  paintSelection();
  updateSelectionUI();
  if (changes.length) toast('Selection filled');
  return true;
}
// Cell copy and paste: the format and its checks live in cell-clipboard.js.
function encodeClipboard(value) {
  return CellClipboard.encode(value);
}
function decodeClipboard(text) {
  return CellClipboard.decode(text, {
    knownCodes: state.categories.map(category => category.code),
    isKnown: code => Boolean(cat(code)),
    normalizeCode: Core.normalizeCode,
  });
}
function systemClipboard() {
  try {
    const text = window.desktop?.clipboardReadText?.();
    return decodeClipboard(text) || (!text ? window.desktop?.clipboardReadCells?.() : null);
  } catch {
    return internalClipboard;
  }
}
function copySelection() {
  const bounds = boundsForCurrentSelection(),
    days = visibleGridDays();
  if (!bounds || !selection.size || !days.length) {
    toast('Select time first');
    return null;
  }
  internalClipboard = Core.copyRectangle(days, bounds);
  internalClipboard.source = bounds;
  internalClipboard.categories = state.categories
    .filter(c => internalClipboard.cells.some(cell => cell.slot === c.code || cell.secondarySlot === c.code))
    .map(c => ({ ...c }));
  try {
    window.desktop?.clipboardWriteCells?.(internalClipboard);
    window.desktop?.clipboardWriteText?.(encodeClipboard(internalClipboard));
  } catch {}
  toast(`${internalClipboard.width} × ${internalClipboard.height} copied`);
  return internalClipboard;
}
// Ctrl+V and the cell menu's Paste: read the system clipboard once, now, then paste.
// It is never read in the background (audit 2026-11-21, H-03).
async function pasteFromSystem() {
  try {
    await window.desktop?.clipboardRefresh?.();
  } catch {}
  return pasteSelection();
}
function pasteSelection() {
  const clipboard = systemClipboard() || internalClipboard;
  if (!clipboard) {
    toast('Nothing compatible to paste');
    return false;
  }
  const days = visibleGridDays(),
    point = selectedPoint();
  if (!point || !selection.size || !days.length) {
    toast('Select a destination cell first');
    return false;
  }
  internalClipboard = clipboard;
  const bounds = {
      anchor: point,
      current: { row: point.row + clipboard.height - 1, slot: point.slot + clipboard.width - 1 },
    },
    keys = Core.rectangleKeys(days, bounds.anchor, bounds.current),
    changes = performEdit({
      label: 'Paste selection',
      affectedKeys: keys,
      apply: () => {
        for (const category of clipboard.categories || [])
          if (category?.code && !cat(category.code)) state.categories.push({ ...category });
        Core.pasteRectangle(days, point, clipboard);
      },
    });
  selection = new Set(keys);
  selectionBounds = bounds;
  activePoint = point;
  hoveredCell = null;
  paintSelection();
  updateSelectionUI();
  if (changes.length) toast(`${clipboard.width} × ${clipboard.height} pasted`);
  else toast('Paste made no changes');
  return true;
}
function fillSelection(direction = 'down', sourceOverride = null, targetOverride = null) {
  const days = visibleGridDays(),
    base = sourceOverride || boundsForCurrentSelection();
  if (!base || !selection.size || !days.length) return false;
  let source = sourceOverride,
    target = targetOverride;
  if (!source) {
    const b = Core.selectionBounds(base.anchor, base.current);
    if (direction === 'right') {
      source = { anchor: { row: b.top, slot: b.left }, current: { row: b.bottom, slot: b.left } };
      target = { anchor: { row: b.top, slot: b.left }, current: { row: b.bottom, slot: b.right } };
    } else {
      source = { anchor: { row: b.top, slot: b.left }, current: { row: b.top, slot: b.right } };
      target = { anchor: { row: b.top, slot: b.left }, current: { row: b.bottom, slot: b.right } };
    }
  }
  if (!target) target = targetOverride || base;
  const keys = Core.rectangleKeys(days, target.anchor, target.current),
    changes = performEdit({
      label: direction === 'right' ? 'Fill right' : 'Fill down',
      affectedKeys: keys,
      apply: () => Core.fillRectangle(days, source, target),
    });
  selection = new Set(keys);
  selectionBounds = target;
  paintSelection();
  updateSelectionUI();
  if (changes.length) toast(direction === 'right' ? 'Filled right' : 'Filled down');
  return true;
}
function undoEdit() {
  const edit = Core.undoEdit(editHistory);
  if (!edit) {
    toast('Nothing to undo');
    return false;
  }
  const scroll = captureScrollPosition();
  const changeByKey = new Map(edit.changes.map(change => [change.key, change]));
  performEdit({
    label: `Undo ${edit.label || 'edit'}`,
    affectedKeys: [...changeByKey.keys()],
    recordHistory: false,
    apply: items => {
      for (const item of items) {
        const change = changeByKey.get(item.key);
        if (change) {
          item.day.slots[item.index] = change.before.slot;
          Core.ensureSecondarySlots(item.day)[item.index] = change.before.secondarySlot ?? null;
          item.day.notes[item.index] = change.before.note;
          item.day.planned[item.index] = change.before.planned;
          setCellExtras(item.day, item.index, change.before.plan, change.before.project, change.before.with ?? null);
        }
      }
      if (edit.metadata?.categoriesBefore)
        state.categories = edit.metadata.categoriesBefore.map(category => ({ ...category }));
    },
  });
  selection = new Set(changeByKey.keys());
  selectionBounds = Core.selectionBoundsFromKeys(selection, visibleGridDays());
  paintSelection();
  updateSelectionUI();
  restoreScrollPosition(scroll);
  updateHistoryControls();
  toast(`Undid ${edit.label || 'edit'}`);
  return true;
}
function redoEdit() {
  const edit = Core.redoEdit(editHistory);
  if (!edit) {
    toast('Nothing to redo');
    return false;
  }
  const scroll = captureScrollPosition();
  const changeByKey = new Map(edit.changes.map(change => [change.key, change]));
  performEdit({
    label: `Redo ${edit.label || 'edit'}`,
    affectedKeys: [...changeByKey.keys()],
    recordHistory: false,
    apply: items => {
      for (const item of items) {
        const change = changeByKey.get(item.key);
        if (change) {
          item.day.slots[item.index] = change.after.slot;
          Core.ensureSecondarySlots(item.day)[item.index] = change.after.secondarySlot ?? null;
          item.day.notes[item.index] = change.after.note;
          item.day.planned[item.index] = change.after.planned;
          setCellExtras(item.day, item.index, change.after.plan, change.after.project, change.after.with ?? null);
        }
      }
      if (edit.metadata?.categoriesAfter)
        state.categories = edit.metadata.categoriesAfter.map(category => ({ ...category }));
    },
  });
  selection = new Set(changeByKey.keys());
  selectionBounds = Core.selectionBoundsFromKeys(selection, visibleGridDays());
  paintSelection();
  updateSelectionUI();
  restoreScrollPosition(scroll);
  updateHistoryControls();
  toast(`Redid ${edit.label || 'edit'}`);
  return true;
}
function clearSelection() {
  resetSelection();
  $('#floating-picker')?.classList.add('hidden');
  closeQuickEntry();
}
function setAutoFit(on) {
  state.preferences.autoFit = on;
  lastFit = '';
  save();
  render();
  fitCells();
  const b = document.getElementById('toggle-autofit');
  if (b) b.setAttribute('aria-pressed', String(on));
  toast(on ? 'Timeline fits the window' : 'Zoom with the slider next to Undo');
}
document
  .getElementById('toggle-autofit')
  ?.addEventListener('click', () => setAutoFit(state.preferences.autoFit === false));
window.addEventListener('chrono:ready', () =>
  document.getElementById('toggle-autofit')?.setAttribute('aria-pressed', String(state.preferences.autoFit !== false)),
);
const NARROW_WINDOW = 900;
function applySidebarWidth() {
  const compact = String(window.ChronoDesk.compactSidebar || innerWidth < NARROW_WINDOW);
  if (document.body.dataset.compactNav !== compact) document.body.dataset.compactNav = compact;
}
window.addEventListener('resize', applySidebarWidth);
window.addEventListener('chrono:signature-sidebar', applySidebarWidth);
function setZoom(value) {
  const next = Number(value);
  state.preferences.timelineZoom = Math.max(20, Math.min(150, Number.isFinite(next) ? next : 54));
  applyPreferences();
  lastFit = '';
  fitCells();
  requestAnimationFrame(fitTimeAxis);
  $$('#grid-zoom,#settings-zoom').forEach(i => (i.value = state.preferences.timelineZoom));
  $$('.zoom-value').forEach(e => (e.textContent = `${state.preferences.timelineZoom}%`));
  save();
}
// In the shared right-hand panel, Activities uses the same width as Calendar, Things and
// MacroTrack (panels['chrono.calendar.width'], 280–560 px, giving way in a narrow window),
// so switching between them never resizes the sheet. As its own column it keeps activityRailWidth.
const SHARED_PANEL_KEY = 'chrono.calendar.width',
  SHARED_MIN = 280,
  SHARED_MAX = 560,
  SHARED_MIN_SHEET = 480;
function railInPanel() {
  return state?.preferences?.activityRailMode !== 'separate';
}
function sharedPanelWidth() {
  let saved = state?.preferences?.panels?.[SHARED_PANEL_KEY];
  if (saved == null) {
    try {
      saved = localStorage.getItem(SHARED_PANEL_KEY);
    } catch {}
  }
  return Math.round(Math.min(SHARED_MAX, Math.max(SHARED_MIN, Number(saved) || 340)));
}
function railWidthPx() {
  if (!railInPanel()) return Math.max(180, Math.min(520, Number(state.preferences.activityRailWidth) || 240));
  const side = document.querySelector('.sidebar')?.getBoundingClientRect().width || 0;
  return Math.max(SHARED_MIN, Math.min(sharedPanelWidth(), Math.floor(innerWidth - side - SHARED_MIN_SHEET)));
}
function setSharedPanelWidth(width) {
  const w = String(Math.round(Math.min(SHARED_MAX, Math.max(SHARED_MIN, width))));
  (state.preferences.panels ||= {})[SHARED_PANEL_KEY] = w;
  try {
    localStorage.setItem(SHARED_PANEL_KEY, w);
  } catch {}
}
window.addEventListener('resize', () => {
  if (typeof state !== 'undefined' && state?.preferences) {
    const w = railWidthPx() + 'px';
    if (document.body.style.getPropertyValue('--chrono-rail-width') !== w)
      document.body.style.setProperty('--chrono-rail-width', w);
  }
});
function bindRailResize() {
  if (window.__chronoRailResizeBound) return;
  window.__chronoRailResizeBound = true;
  let startX = 0,
    startWidth = 0,
    pointerId = null;
  const stop = e => {
    if (pointerId === null || (e?.pointerId !== undefined && e.pointerId !== pointerId)) return;
    pointerId = null;
    dispatchEditor({ type: 'END_RESIZE_RAIL' });
    document.body.classList.remove('resizing-rail');
    window.removeEventListener('pointermove', move, true);
    window.removeEventListener('pointerup', stop, true);
    window.removeEventListener('pointercancel', stop, true);
    window.removeEventListener('blur', stop);
    save();
    paintSelection();
  };
  const move = e => {
    if (pointerId === null || e.pointerId !== pointerId) return;
    if (railInPanel()) {
      setSharedPanelWidth(startWidth + startX - e.clientX);
      document.body.style.setProperty('--chrono-rail-width', `${railWidthPx()}px`);
      return;
    }
    const width = Math.max(180, Math.min(Math.min(520, innerWidth * 0.55), startWidth + startX - e.clientX));
    state.preferences.activityRailWidth = Math.round(width);
    document.body.style.setProperty('--chrono-rail-width', `${state.preferences.activityRailWidth}px`);
  };
  const start = e => {
    if (e.button !== 0 || pointerId !== null) return;
    const handle = e.target.closest?.('#rail-resizer');
    if (!handle) return;
    const rail = document.querySelector('.activity-rail');
    if (!rail) return;
    pointerId = e.pointerId;
    startX = e.clientX;
    startWidth = rail.getBoundingClientRect().width;
    dispatchEditor({ type: 'BEGIN_RESIZE_RAIL', pointerId });
    e.preventDefault();
    e.stopPropagation();
    document.body.classList.add('resizing-rail');
    try {
      document.documentElement.setPointerCapture(pointerId);
    } catch {}
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', stop, true);
    window.addEventListener('pointercancel', stop, true);
    window.addEventListener('blur', stop);
  };
  document.addEventListener('pointerdown', start, true);
}
function scrollToTodayOrLatest() {
  scrollToToday('auto');
}
// Adjacent half-hours with the same primary, secondary and planned state read as one
// continuous block. Edges are recomputed for an edited cell and its two neighbours.
// Neighbouring half-hours draw as one block only when they match in every way that
// shows: activity, second activity, pre-planned and note. A stretch with its own note
// (or none, inside a noted block) therefore reads as its own piece of the same activity.
// The shared diagonal ignores notes: a note on one half-hour of a run (which splits
// the rounded block) must not break the diagonal across the run.
function sameSplit(day, a, b) {
  if (b < 0 || b >= Core.SLOT_COUNT) return false;
  const va = day.slots[a];
  if (!va || va === 'X' || va !== day.slots[b]) return false;
  return (
    (day.secondarySlots?.[a] ?? null) === (day.secondarySlots?.[b] ?? null) &&
    Core.withAt(day, a) === Core.withAt(day, b) &&
    Boolean(day.planned?.[a]) === Boolean(day.planned?.[b])
  );
}
function sameRun(day, a, b) {
  if (b < 0 || b >= Core.SLOT_COUNT) return false;
  const va = day.slots[a],
    vb = day.slots[b];
  if (!va || va === 'X' || va !== vb) return false;
  return (
    (day.secondarySlots?.[a] ?? null) === (day.secondarySlots?.[b] ?? null) &&
    Core.withAt(day, a) === Core.withAt(day, b) &&
    Boolean(day.planned?.[a]) === Boolean(day.planned?.[b]) &&
    (day.notes[a] || null) === (day.notes[b] || null)
  );
}
const noteEnds = (day, index) =>
  Boolean(day.notes[index]) && !(day.notes[index + 1] === day.notes[index] && sameRun(day, index, index + 1));
// Who a logged half-hour was spent with (Family, say), or null.
function companyAt(day, index) {
  const value = day.slots[index],
    company = Core.withAt(day, index);
  return value && value !== 'X' && company && company !== value ? company : null;
}
// Company splits the block across: the activity on top, the company's colour below.
// `with` marks every such half-hour and wN carries the company's colour.
function withClasses(day, index) {
  const company = companyAt(day, index);
  return company ? ` with w${cellColorId(company)}` : '';
}
function runClasses(day, index) {
  const value = day.slots[index];
  if (!value || value === 'X') return noteEnds(day, index) ? ' note-end' : '';
  const start = !sameRun(day, index, index - 1);
  return `${start ? ' run-start' : ''}${sameRun(day, index, index + 1) ? '' : ' run-end'}${noteEnds(day, index) ? ' note-end' : ''}${withClasses(day, index)}`;
}
// A run of half-hours that share both a primary and a secondary activity draws one
// diagonal across the whole run instead of one per cell. Each cell gets its length
// and position in the run (--rl, --rp) so its background slice lines up with its
// neighbours, and the codes sit at the two ends: primary first, secondary last.
function splitRun(day, index) {
  const value = day.slots[index];
  if (!value || value === 'X' || !Core.validSecondary(value, day.secondarySlots?.[index] ?? null)) return null;
  let start = index,
    end = index;
  while (sameSplit(day, start, start - 1)) start--;
  while (sameSplit(day, end, end + 1)) end++;
  return { start, end, length: end - start + 1, position: index - start };
}
function splitStyle(run) {
  return run && run.length > 1 ? `--rl:${run.length};--rp:${run.position}` : '';
}
// With company, the activity's code(s) sit in the top half and the company's code below.
// A lone half-hour with a second activity and company has room for two codes, not three,
// so it shows the main activity and the company.
function cellCodes(day, index, run = splitRun(day, index)) {
  if (!state.preferences.showCodes) return '';
  const value = day.slots[index],
    company = companyAt(day, index);
  if (!run && !company) return esc(value ?? '');
  const primaryCode = `<span class="primary-code">${esc(value)}</span>`;
  let top = primaryCode;
  if (run) {
    const secondaryCode = `<span class="secondary-code">${esc(day.secondarySlots[index])}</span>`;
    if (run.length === 1) top = company ? primaryCode : primaryCode + secondaryCode;
    else top = run.position === 0 ? primaryCode : run.position === run.length - 1 ? secondaryCode : '';
  }
  if (!company) return top;
  return `${top || '<span class="primary-code"></span>'}<span class="with-code">${esc(company)}</span>`;
}
function syncSplitRuns(day, index) {
  let start = Math.max(0, index - 1),
    end = Math.min(Core.SLOT_COUNT - 1, index + 1);
  while (start > 0 && sameSplit(day, start, start - 1)) start--;
  while (end < Core.SLOT_COUNT - 1 && sameSplit(day, end, end + 1)) end++;
  for (let i = start; i <= end; i++) {
    const cell = cellByKey(`${day.date}|${i}`);
    if (!cell) continue;
    const run = splitRun(day, i),
      style = splitStyle(run),
      codes = cellCodes(day, i, run);
    if ((cell.getAttribute('style') || '') !== style)
      style ? cell.setAttribute('style', style) : cell.removeAttribute('style');
    cell.classList.toggle('split-run', Boolean(run && run.length > 1));
    if (cell.innerHTML !== codes) cell.innerHTML = codes;
  }
}
function syncRunEdges(day, index) {
  for (const i of [index - 1, index, index + 1]) {
    if (i < 0 || i >= Core.SLOT_COUNT) continue;
    const cell = cellByKey(`${day.date}|${i}`);
    if (!cell) continue;
    const value = day.slots[i],
      filled = value && value !== 'X';
    cell.classList.toggle('run-start', Boolean(filled && !sameRun(day, i, i - 1)));
    const company = companyAt(day, i);
    cell.classList.toggle('with', Boolean(company));
    // wN: the colour of the activity it was done with (Family's green, say), for the lower half.
    for (const name of [...cell.classList]) if (/^w\d+$/.test(name)) cell.classList.remove(name);
    if (company) cell.classList.add(`w${cellColorId(company)}`);
    cell.classList.toggle('run-end', Boolean(filled && !sameRun(day, i, i + 1)));
    cell.classList.toggle('note-end', noteEnds(day, i));
  }
}
function syncCell(day, index) {
  syncRunEdges(day, index);
  const cell = cellByKey(`${day.date}|${index}`);
  if (!cell) return;
  if (focusedGridKey === `${day.date}|${index}`) cell.setAttribute('aria-label', cellSpokenName(focusedGridKey));
  const value = day.slots[index],
    secondary = day.secondarySlots?.[index] ?? null,
    category = cat(value),
    secondaryCategory = cat(secondary),
    filled = value && value !== 'X',
    split = filled && Core.validSecondary(value, secondary),
    planned = Core.isFuturePlanned(day, index);
  cell.classList.toggle('filled', Boolean(filled));
  cell.classList.toggle('split', Boolean(split));
  cell.classList.toggle('slot-x', value === 'X');
  cell.classList.toggle('has-note', Boolean(day.notes[index]));
  cell.classList.toggle('preplanned', planned);
  for (const name of [...cell.classList]) if (/^[kq]\d+$/.test(name)) cell.classList.remove(name);
  const colors = cellColorClasses(category, secondaryCategory, filled, split).trim();
  if (colors) cell.classList.add(...colors.split(' '));
  syncSplitRuns(day, index);
  if (cell.hasAttribute('title')) cell.title = cellTitle(day, index);
}
// withCode (optional): the activity it was done with ("Meals" with Family), set in the same edit.
function assignSelection(code, planned = false, withCode = undefined) {
  if (!selection.size) {
    toast('Select time first');
    return;
  }
  const cells = selectedCells(),
    keys = [...selection],
    scroll = captureScrollPosition();
  performEdit({
    label: planned ? 'Schedule activity' : 'Assign activity',
    affectedKeys: keys,
    apply: items => {
      for (const { day, index } of items) {
        // Company belongs to the activity it was logged with: a new activity starts alone.
        if (day.slots[index] !== code) Core.setWith(day, index, null);
        day.slots[index] = code;
        if (withCode !== undefined) Core.setWith(day, index, withCode);
        Core.ensureSecondarySlots(day)[index] = null;
        day.planned[index] = Boolean(planned);
        // Plan vs actual (Beta): remember what was planned, even after it is logged over.
        if (planned) {
          if (!Array.isArray(day.plan)) day.plan = Array(48).fill(null);
          day.plan[index] = code;
        }
      }
    },
  });
  Core.updateRecent(state, code);
  assignmentMode = 'actual';
  pickerPurpose = 'primary';
  closeQuickEntry();
  $('#floating-picker')?.classList.add('hidden');
  paintSelection();
  restoreScrollPosition(scroll);
  toast(
    withCode
      ? `${cat(code)?.name || code} with ${withName(withCode)} ${planned ? 'pre-planned' : 'assigned'}`
      : `${cells.length} block${cells.length === 1 ? '' : 's'} ${planned ? 'pre-planned' : 'updated'}`,
  );
}
// "Done with…": marks the selected time as shared with another activity (Family, Friends…).
// Unlike a second activity it makes a new activity in reports: Meals with Family. null clears it.
function assignWith(code) {
  if (!selection.size) return toast('Select time first');
  const cells = selectedCells();
  if (code !== null && !cat(code)) return;
  if (code !== null && !cells.every(({ day, index }) => Core.cleanWith(day.slots[index], code)))
    return toast(`Every selected half-hour needs an activity other than ${cat(code).name}`);
  const scroll = captureScrollPosition();
  const changes = performEdit({
    label: code ? 'Mark as done with' : 'Remove “with”',
    affectedKeys: [...selection],
    apply: items => {
      for (const { day, index } of items) Core.setWith(day, index, code);
    },
  });
  closePicker();
  restoreScrollPosition(scroll);
  paintSelection();
  if (changes.length) toast(code ? `Done with ${withName(code)}` : 'Back to just you');
}
// Log a range on one date without touching the selection or view (calendar
// rules, background tools). Only empty cells are filled unless overwrite is set.
function logSlots(
  date,
  from,
  to,
  code,
  { planned = false, overwrite = false, label = 'Log activity', history = true } = {},
) {
  const day = dayByDate(date);
  if (!day || !cat(code)) return 0;
  const keys = [];
  for (let i = Math.max(0, from); i <= Math.min(47, to); i++)
    if (overwrite || !day.slots[i] || (day.planned[i] && !planned)) keys.push(`${date}|${i}`);
  if (!keys.length) return 0;
  performEdit({
    label,
    affectedKeys: keys,
    recordHistory: history,
    apply: items => {
      for (const { day: d, index } of items) {
        d.slots[index] = code;
        Core.ensureSecondarySlots(d)[index] = null;
        d.planned[index] = Boolean(planned);
        if (planned) {
          if (!Array.isArray(d.plan)) d.plan = Array(48).fill(null);
          d.plan[index] = code;
        }
      }
    },
  });
  return keys.length;
}
function assignSecondary(code) {
  if (!selection.size) return toast('Select time first');
  const keys = [...selection],
    eligible = selectedCells().every(({ day, index }) => Core.validSecondary(day.slots[index], code));
  if (!eligible) return toast('Every selected cell needs a different primary activity');
  const scroll = captureScrollPosition();
  performEdit({
    label: 'Assign secondary activity',
    affectedKeys: keys,
    apply: items => {
      for (const { day, index } of items) Core.ensureSecondarySlots(day)[index] = code;
    },
  });
  const first = selectedCells()[0];
  if (first) Core.updateRecentCombination(state, first.day.slots[first.index], code);
  pickerPurpose = 'primary';
  $('#floating-picker')?.classList.add('hidden');
  restoreScrollPosition(scroll);
  paintSelection();
  toast(`Secondary activity added to ${keys.length} block${keys.length === 1 ? '' : 's'}`);
}
function removeSecondary() {
  const keys = [...selection];
  const changes = performEdit({
    label: 'Remove secondary activity',
    affectedKeys: keys,
    apply: items => {
      for (const { day, index } of items) Core.ensureSecondarySlots(day)[index] = null;
    },
  });
  if (changes.length) toast('Secondary activity removed');
}
function swapActivities() {
  const keys = [...selection];
  if (!selectedCells().every(({ day, index }) => Core.validSecondary(day.slots[index], day.secondarySlots?.[index])))
    return toast('Every selected cell must contain two activities');
  performEdit({
    label: 'Swap primary and secondary activities',
    affectedKeys: keys,
    apply: items => {
      for (const { day, index } of items) {
        const secondary = day.secondarySlots[index];
        day.secondarySlots[index] = day.slots[index];
        day.slots[index] = secondary;
      }
    },
  });
  const first = selectedCells()[0];
  if (first) Core.updateRecentCombination(state, first.day.slots[first.index], first.day.secondarySlots[first.index]);
  toast('Primary and secondary swapped');
}
function applyCombination(primary, secondary, planned = false, withCode = undefined) {
  if (!selection.size) return toast('Select time first');
  if (!cat(primary) || !cat(secondary) || !Core.validSecondary(primary, secondary))
    return toast('That combination is no longer available');
  const keys = [...selection];
  performEdit({
    label: planned ? 'Schedule activity combination' : 'Assign activity combination',
    affectedKeys: keys,
    apply: items => {
      for (const { day, index } of items) {
        if (day.slots[index] !== primary) Core.setWith(day, index, null);
        day.slots[index] = primary;
        Core.ensureSecondarySlots(day)[index] = secondary;
        if (withCode !== undefined) Core.setWith(day, index, withCode);
        if (!Array.isArray(day.planned)) day.planned = Array(Core.SLOT_COUNT).fill(false);
        day.planned[index] = Boolean(planned);
      }
    },
  });
  Core.updateRecentCombination(state, primary, secondary);
  assignmentMode = 'actual';
  $('#floating-picker')?.classList.add('hidden');
  pickerPurpose = 'primary';
  paintSelection();
  toast(
    `${cat(primary).name} + ${cat(secondary).name}${withCode ? ` with ${withName(withCode)}` : ''} ${planned ? 'pre-planned' : 'assigned'}`,
  );
}
function repeatLastAssignment() {
  const last = state.preferences.lastAssignment;
  if (!last?.primary || !cat(last.primary) || (last.secondary && !cat(last.secondary)))
    return toast('No recent assignment to repeat');
  if (last.secondary) applyCombination(last.primary, last.secondary);
  else assignSelection(last.primary);
}
function confirmSelection() {
  if (!selection.size) return;
  const keys = [...selection],
    changes = performEdit({
      label: 'Confirm planned time',
      affectedKeys: keys,
      apply: items => {
        for (const { day, index } of items) day.planned[index] = false;
      },
    });
  if (changes.length) toast(`${changes.length} planned block${changes.length === 1 ? '' : 's'} confirmed`);
}
function clearSelected() {
  if (!selection.size) return;
  paintSelection();
  updateSelectionUI();
  const keys = [...selection],
    scroll = captureScrollPosition(),
    cells = selectedCells();
  performEdit({
    label: 'Clear selection',
    affectedKeys: keys,
    apply: items => {
      for (const { day, index } of items) {
        day.slots[index] = null;
        Core.ensureSecondarySlots(day)[index] = null;
        day.notes[index] = null;
        day.planned[index] = false;
      }
    },
  });
  closeQuickEntry();
  restoreScrollPosition(scroll);
  toast(`${cells.length} block${cells.length === 1 ? '' : 's'} cleared`);
}
function groupedActivities(q = '', withCombos = false) {
  if (q.trim() && window.ChronoAutocomplete) {
    const A = window.ChronoAutocomplete,
      matches = A.rank(
        state.categories.filter(c => c.active && c.code !== 'X'),
        q,
        c => [c.code, c.name, c.group],
      );
    return matches.length
      ? `<div class="activity-group">${matches.length} match${matches.length === 1 ? '' : 'es'}</div>${matches.map(c => `<button class="activity-item" data-assign="${esc(c.code)}"><span class="swatch" style="background:${uiColor(c.color)}"></span><span class="activity-name" title="${esc(c.name)}">${A.mark(c.name, q)}</span><span class="activity-code">${A.mark(c.code, q)}</span></button>`).join('')}`
      : `<div class="picker-empty">No activity matches “${esc(q.trim())}”</div>`;
  }
  const query = q.toLowerCase(),
    items = state.categories.filter(
      c => c.active && c.code !== 'X' && (c.name.toLowerCase().includes(query) || c.code.toLowerCase().includes(query)),
    ),
    groups = [...new Set(items.map(c => c.group))],
    recent =
      withCombos && pickerPurpose === 'primary'
        ? (state.preferences.recentCombinations || [])
            .filter(pair => {
              const first = cat(pair.primary),
                second = cat(pair.secondary),
                text = `${first?.name || ''} ${second?.name || ''} ${pair.primary} ${pair.secondary}`.toLowerCase();
              return first?.active && second?.active && (!query || text.includes(query));
            })
            .slice(0, 5)
        : [];
  return (
    (recent.length
      ? `<div class="activity-group">Recent combinations</div>${recent
          .map(pair => {
            const first = cat(pair.primary),
              second = cat(pair.secondary);
            return `<button class="activity-item combination-item" data-combination-primary="${esc(pair.primary)}" data-combination-secondary="${esc(pair.secondary)}"><span class="dual-swatch" style="--first:${uiColor(first.color)};--second:${uiColor(second.color)}"></span><span class="activity-name" title="${esc(first.name)} + ${esc(second.name)}">${esc(first.name)} + ${esc(second.name)}</span><span class="activity-code">${esc(pair.primary)}+${esc(pair.secondary)}</span></button>`;
          })
          .join('')}`
      : '') +
    groups
      .map(
        g =>
          `<div class="activity-group">${esc(g)}</div>${items
            .filter(c => c.group === g)
            .map(
              c =>
                `<button class="activity-item" data-assign="${esc(c.code)}"><span class="swatch" style="background:${uiColor(c.color)}"></span><span class="activity-name" title="${esc(c.name)}">${esc(c.name)}</span><span class="activity-code">${esc(c.code)}</span></button>`,
            )
            .join('')}`,
      )
      .join('')
  );
}
// Activity picker: a search field with a ranked, keyboard-driven list. In the
// primary and planning modes it takes up to two activities (primary, then
// secondary): Shift+Enter, Ctrl/Shift+click or typing "+" adds the highlighted
// activity as a chip, and Enter or a click finishes with the chips plus the
// highlighted one. Backspace in an empty field removes the last chip. Typing "@" or
// " with " ("meals@fam", "meals with fam") turns the best match into the main activity and
// asks which activity it was done with (company, see assignWith). The "with" mode
// (Opt+W) only picks that company.
let pickerPicks = [],
  pickerNav = null,
  pickerWantsWith = false;
function picker() {
  return `<div id="floating-picker" class="floating-picker hidden" role="dialog" aria-labelledby="picker-mode"><div class="picker-top"><div class="picker-mode" id="picker-mode">Choose activity</div><div class="picker-field" id="picker-field">${icon('search')}<span class="picker-chips" id="picker-chips"></span><input id="picker-search" type="text" placeholder="Search activities or enter a code…" aria-label="Search activities" autocomplete="off" spellcheck="false" aria-expanded="true"></div></div><div class="activity-list picker-list" id="picker-list" role="listbox" aria-label="Activities"></div><div class="picker-foot" id="picker-foot"></div></div>`;
}
function pickerPrimaries() {
  return new Set(
    selectedCells()
      .map(({ day, index }) => day.slots[index])
      .filter(Boolean),
  );
}
function pickerOption(c, query, { group = false, secondaryBlocked = null } = {}) {
  const order = pickerPicks.indexOf(c.code),
    picked = order >= 0,
    disabled = secondaryBlocked?.has(c.code),
    A = window.ChronoAutocomplete;
  return `<div role="option" class="activity-item picker-option${picked ? ' is-picked' : ''}" data-pick="${esc(c.code)}" aria-selected="false"${disabled ? ' aria-disabled="true" title="Already the primary activity here"' : ''}><span class="swatch" style="background:${uiColor(c.color)}"></span><span class="activity-name"><span class="picker-option-label">${A.mark(c.name, query)}</span>${group ? `<small class="picker-option-group">${esc(c.group)}</small>` : ''}</span>${picked ? `<span class="picker-role">${order === 0 ? 'Primary' : 'Secondary'}</span>` : ''}<kbd class="activity-code">${A.mark(c.code, query)}</kbd></div>`;
}
function renderPickerList({ keep = false } = {}) {
  const list = $('#picker-list'),
    input = $('#picker-search');
  if (!list || !input) return;
  const A = window.ChronoAutocomplete,
    query = input.value.trim(),
    secondary = pickerPurpose === 'secondary',
    choosingWith = pickerPurpose === 'with' || pickerWantsWith,
    planned = assignmentMode === 'planned',
    blocked = secondary ? pickerPrimaries() : null,
    withBlocked = pickerWantsWith ? new Set(pickerPicks) : pickerPrimaries(),
    active = state.categories.filter(c => c.active && c.code !== 'X'),
    sections = [];
  if (choosingWith) {
    // Company: the activities usually shared, then the Social group, then the rest.
    const { used, social, rest } = withCandidates(withBlocked),
      option = c => pickerOption(c, query, { group: Boolean(query) }),
      hasCompany = pickerPurpose === 'with' && selectedCells().some(({ day, index }) => Core.withAt(day, index));
    if (!query) {
      if (hasCompany)
        sections.push(
          `<div role="option" class="activity-item picker-option picker-alone" data-with-none aria-selected="false"><span class="swatch is-alone">${icon('close', 10)}</span><span class="activity-name">Just you</span><span class="picker-role">No company</span></div>`,
        );
      if (used.length)
        sections.push(
          `<div class="activity-group" role="presentation">Usually with</div>${used.slice(0, 5).map(option).join('')}`,
        );
      const more = [...used.slice(5), ...social];
      if (more.length)
        sections.push(`<div class="activity-group" role="presentation">Social</div>${more.map(option).join('')}`);
      for (const group of [...new Set(rest.map(c => c.group))])
        sections.push(
          `<div class="activity-group" role="presentation">${esc(group)}</div>${rest
            .filter(c => c.group === group)
            .map(option)
            .join('')}`,
        );
    } else {
      const matches = A.rank([...used, ...social, ...rest], query, c => [c.code, c.name, c.group]);
      sections.push(
        matches.length
          ? `<div class="activity-group" role="presentation">${matches.length} match${matches.length === 1 ? '' : 'es'}</div>${matches.map(option).join('')}`
          : `<div class="picker-empty" role="presentation">No activity matches “${esc(query)}”</div>`,
      );
    }
  } else if (!query) {
    if (!secondary && !pickerPicks.length) {
      const combos = (state.preferences.recentCombinations || [])
        .filter(pair => cat(pair.primary)?.active && cat(pair.secondary)?.active)
        .slice(0, 4);
      if (combos.length)
        sections.push(
          `<div class="activity-group" role="presentation">Recent combinations</div>${combos
            .map(pair => {
              const first = cat(pair.primary),
                second = cat(pair.secondary);
              return `<div role="option" class="activity-item picker-option combination-item" data-combo-primary="${esc(pair.primary)}" data-combo-secondary="${esc(pair.secondary)}" aria-selected="false"><span class="dual-swatch" style="--first:${uiColor(first.color)};--second:${uiColor(second.color)}"></span><span class="activity-name">${esc(first.name)} + ${esc(second.name)}</span><kbd class="activity-code">${esc(pair.primary)}+${esc(pair.secondary)}</kbd></div>`;
            })
            .join('')}`,
        );
    }
    const recent = (state.preferences.recentActivities || [])
      .map(cat)
      .filter(c => c?.active && c.code !== 'X')
      .slice(0, 5);
    if (recent.length)
      sections.push(
        `<div class="activity-group" role="presentation">Recent</div>${recent.map(c => pickerOption(c, '', { secondaryBlocked: blocked })).join('')}`,
      );
    for (const group of [...new Set(active.map(c => c.group))])
      sections.push(
        `<div class="activity-group" role="presentation">${esc(group)}</div>${active
          .filter(c => c.group === group)
          .map(c => pickerOption(c, '', { secondaryBlocked: blocked }))
          .join('')}`,
      );
  } else {
    const matches = A.rank(active, query, c => [c.code, c.name, c.group]);
    if (matches.length)
      sections.push(
        `<div class="activity-group" role="presentation">${matches.length} match${matches.length === 1 ? '' : 'es'}</div>${matches.map(c => pickerOption(c, query, { group: true, secondaryBlocked: blocked })).join('')}`,
      );
    else sections.push(`<div class="picker-empty" role="presentation">No activity matches “${esc(query)}”</div>`);
  }
  list.innerHTML = sections.join('');
  $('#picker-chips').innerHTML =
    pickerPicks
      .map((code, i) => {
        const c = cat(code);
        return `<span class="picker-chip" style="--chip:${uiColor(c?.color)}" title="${i === 0 ? 'Primary' : 'Secondary'}"><i></i>${esc(c?.name || code)}<button type="button" data-unpick="${esc(code)}" aria-label="Remove ${esc(c?.name || code)}" tabindex="-1">${icon('close', 10)}</button></span>`;
      })
      .join('') +
    (pickerWantsWith
      ? `<span class="picker-chip is-with" title="Done with">${icon('people', 11)}with…<button type="button" data-unpick-with aria-label="Not with anyone" tabindex="-1">${icon('close', 10)}</button></span>`
      : '');
  const unpickWith = $('#picker-chips').querySelector('[data-unpick-with]');
  if (unpickWith) {
    unpickWith.onmousedown = e => e.preventDefault();
    unpickWith.onclick = e => {
      e.stopPropagation();
      pickerWantsWith = false;
      renderPickerList();
      input.focus();
    };
  }
  $('#picker-chips')
    .querySelectorAll('[data-unpick]')
    .forEach(button => {
      button.onmousedown = e => e.preventDefault();
      button.onclick = e => {
        e.stopPropagation();
        pickerPicks = pickerPicks.filter(code => code !== button.dataset.unpick);
        renderPickerList();
        input.focus();
      };
    });
  input.placeholder = choosingWith
    ? 'Done with… Family, Friends?'
    : pickerPicks.length === 1
      ? 'Add a second activity, or press Enter…'
      : pickerPicks.length === 2
        ? 'Press Enter to apply'
        : secondary
          ? 'Type to choose the simultaneous activity…'
          : planned
            ? 'Search an activity to schedule…'
            : 'Search activities or enter a code…';
  const foot = $('#picker-foot'),
    names = pickerPicks.map(code => esc(cat(code)?.name || code)).join(' + ') + (pickerWantsWith ? ' with…' : '');
  foot.innerHTML = pickerPicks.length
    ? `<span class="picker-foot-summary">${names}</span><button type="button" class="button small" data-picker-clear>Clear</button><button type="button" class="button small primary" data-picker-apply>${planned ? 'Plan' : 'Apply'}</button>`
    : `<span><kbd>↑↓</kbd></span><span><kbd>${shortcutLabel('Enter')}</kbd> choose</span>${secondary || choosingWith ? '' : `<span><kbd>${shortcutLabel('Shift+Enter')}</kbd> second</span><span><kbd>@</kbd> with</span>`}<span><kbd>esc</kbd> close</span>`;
  foot.querySelector('[data-picker-apply]')?.addEventListener('click', e => {
    e.stopPropagation();
    commitPicker(pickerPicks);
  });
  foot.querySelector('[data-picker-clear]')?.addEventListener('click', e => {
    e.stopPropagation();
    pickerPicks = [];
    renderPickerList();
    input.focus();
  });
  foot.querySelectorAll('button').forEach(button => (button.onmousedown = e => e.preventDefault()));
  pickerNav?.reset({ keep });
}
function togglePick(code) {
  if (!cat(code)) return;
  pickerPicks = pickerPicks.includes(code) ? pickerPicks.filter(c => c !== code) : [...pickerPicks.slice(0, 1), code];
  const input = $('#picker-search');
  input.value = '';
  renderPickerList();
  input.focus();
}
function closePicker() {
  $('#floating-picker')?.classList.add('hidden');
  pickerPurpose = 'primary';
  pickerPicks = [];
  pickerWantsWith = false;
}
function commitPicker(codes, withCode = undefined) {
  const planned = assignmentMode === 'planned',
    [primary, secondary] = codes;
  if (!primary) return;
  if (secondary && primary !== secondary) applyCombination(primary, secondary, planned, withCode);
  else assignSelection(primary, planned, withCode);
  closePicker();
  if ($('#floating-picker')?.classList.contains('hidden')) cellByKey([...selection][0])?.focus({ preventScroll: true });
}
function pickFromPicker(el, event, { navigated } = {}) {
  if (el.dataset.comboPrimary) {
    applyCombination(el.dataset.comboPrimary, el.dataset.comboSecondary, assignmentMode === 'planned');
    closePicker();
    cellByKey([...selection][0])?.focus({ preventScroll: true });
    return;
  }
  const code = el.dataset.pick,
    input = $('#picker-search'),
    keyboard = event.type === 'keydown';
  if (el.dataset.withNone !== undefined || pickerPurpose === 'with') {
    assignWith(el.dataset.withNone !== undefined ? null : code);
    cellByKey([...selection][0])?.focus({ preventScroll: true });
    return;
  }
  if (pickerWantsWith) return commitPicker(pickerPicks, code);
  if (pickerPurpose === 'secondary') {
    assignSecondary(code);
    closePicker();
    cellByKey([...selection][0])?.focus({ preventScroll: true });
    return;
  }
  // Enter in an empty field with chips applies them, unless the arrows chose a row.
  if (keyboard && !input.value.trim() && pickerPicks.length && !navigated && !event.shiftKey)
    return commitPicker(pickerPicks);
  if (event.shiftKey || event.ctrlKey || event.metaKey) return togglePick(code);
  if (pickerPicks.includes(code)) return commitPicker(pickerPicks);
  commitPicker([...pickerPicks.slice(0, 1), code]);
}
function ensurePickerNav() {
  const p = $('#floating-picker'),
    input = $('#picker-search'),
    list = $('#picker-list');
  if (!p || p._nav) return;
  p._nav = pickerNav = window.ChronoAutocomplete.listNav({
    input,
    list,
    onPick: pickFromPicker,
    onEscape: () => {
      if (input.value) {
        input.value = '';
        renderPickerList();
      } else {
        closePicker();
        cellByKey([...selection][0])?.focus({ preventScroll: true });
      }
    },
    enterWithoutActive: () => {
      if (pickerPicks.length) commitPicker(pickerPicks);
    },
  });
  input.addEventListener('input', () => {
    // "meals@fam", "meals with fam": the best match so far becomes the main activity and the
    // rest of the text looks for what it was done with.
    const withAt = /^(.*?)(?:@|\s+with\s)(.*)$/i.exec(input.value);
    if (withAt && pickerPurpose === 'primary' && !pickerWantsWith) {
      const before = withAt[1].replace(/\+/g, ' ').trim();
      if (before) {
        const best = window.ChronoAutocomplete.rank(
          state.categories.filter(c => c.active && c.code !== 'X'),
          before,
          c => [c.code, c.name, c.group],
        )[0];
        if (best && !pickerPicks.includes(best.code)) pickerPicks = [...pickerPicks.slice(0, 1), best.code];
      }
      if (pickerPicks.length) {
        pickerWantsWith = true;
        input.value = withAt[2].replace(/@/g, '').trimStart();
      }
    }
    // "read+mus": a "+" turns the best match so far into a chip and starts the second search.
    const plus = input.value.indexOf('+');
    if (plus >= 0 && pickerPurpose === 'primary' && !pickerWantsWith) {
      const before = input.value.slice(0, plus).trim(),
        after = input.value.slice(plus + 1);
      if (before) {
        const best = window.ChronoAutocomplete.rank(
          state.categories.filter(c => c.active && c.code !== 'X'),
          before,
          c => [c.code, c.name, c.group],
        )[0];
        if (best && !pickerPicks.includes(best.code)) pickerPicks = [...pickerPicks.slice(0, 1), best.code];
      }
      input.value = after.replace(/\+/g, '');
    }
    renderPickerList();
  });
  input.addEventListener('keydown', e => {
    if (e.key === 'Backspace' && !input.value && pickerPicks.length && input.selectionStart === 0) {
      e.preventDefault();
      e.stopPropagation();
      if (pickerWantsWith) pickerWantsWith = false;
      else pickerPicks = pickerPicks.slice(0, -1);
      renderPickerList();
    }
  });
  p.addEventListener('mousedown', e => {
    if (!e.target.closest('input')) e.preventDefault();
  });
}
function openPicker(cell, mode = 'actual') {
  assignmentMode = mode === 'planned' ? 'planned' : 'actual';
  pickerPurpose = mode === 'secondary' || mode === 'with' ? mode : 'primary';
  pickerPicks = [];
  pickerWantsWith = false;
  ensurePickerNav();
  const p = $('#floating-picker'),
    r = cell.getBoundingClientRect(),
    planned = mode === 'planned',
    secondary = mode === 'secondary',
    withMode = mode === 'with',
    cells = selection.size || 1,
    input = $('#picker-search');
  $('#picker-mode').innerHTML =
    `<span>${withMode ? 'Done with…' : secondary ? 'Add secondary activity' : planned ? 'Pre-plan an activity' : 'Choose activity'}</span><small>${cells === 1 ? '1 half-hour' : `${cells} half-hours`}</small>`;
  input.value = '';
  p.classList.toggle('planned-picker', planned);
  p.classList.toggle('secondary-picker', secondary);
  p.classList.toggle('with-picker', withMode);
  p.classList.remove('hidden');
  renderPickerList();
  // Open below the cell, or above it when there is no room below.
  const width = p.offsetWidth || 326,
    height = p.offsetHeight || 420,
    below = r.bottom + 8,
    above = r.top - 8 - height;
  p.style.left = `${Math.max(12, Math.min(innerWidth - width - 12, r.left - 120))}px`;
  p.style.top = `${below + height <= innerHeight - 12 || above < 56 ? Math.max(56, Math.min(innerHeight - height - 12, below)) : above}px`;
  p.style.transformOrigin = below + height <= innerHeight - 12 ? 'top left' : 'bottom left';
  input.focus();
}
function closeCellContextMenu() {
  document.querySelector('#cell-context-menu')?.remove();
  dispatchEditor({ type: 'CLOSE_CONTEXT_MENU' });
}
function contextMenuButton(action, iconName, label, detail = '', shortcut = '', options = {}) {
  return `<button class="cell-menu-item ${options.danger ? 'danger' : ''}" type="button" role="menuitem" data-context-action="${action}" ${options.disabled ? 'disabled aria-disabled="true"' : ''}><span class="cell-menu-icon">${icon(iconName)}</span><span class="cell-menu-copy">${esc(label)}</span>${shortcut ? `<kbd>${esc(shortcutLabel(shortcut))}</kbd>` : ''}</button>`;
}
function openCellContextMenu(event, cell) {
  event.preventDefault();
  finishDrag();
  closeQuickEntry();
  closeCellContextMenu();
  $('#floating-picker')?.classList.add('hidden');
  const point = pointForCell(cell),
    key = cell.dataset.key;
  dispatchEditor({ type: 'OPEN_CONTEXT_MENU', value: { key } });
  if (!selection.has(key)) {
    selection = new Set([key]);
    selectionBounds = { anchor: point, current: point };
  }
  activePoint = point;
  hoveredCell = null;
  paintSelection();
  updateSelectionUI();
  const cells = selectedCells(),
    first = cells[0],
    values = [...new Set(cells.map(({ day, index }) => day.slots[index] ?? null))],
    category = values.length === 1 ? cat(values[0]) : null,
    title =
      selection.size === 1
        ? category?.name || (values[0] === 'X' ? 'Not tracked' : 'Unlogged')
        : `${selection.size} cells selected`,
    time =
      selection.size === 1 && first
        ? `${dateObj(first.day.date).toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' })} · ${slotLabels[first.index]}`
        : `${(selection.size / 2).toFixed(1)} hours`,
    notes = cells.filter(({ day, index }) => day.notes[index]).length,
    hasPlanned = cells.some(({ day, index }) => day.planned[index]),
    hasSecondary = cells.some(({ day, index }) => day.secondarySlots?.[index]),
    company = [...new Set(cells.map(({ day, index }) => Core.withAt(day, index)).filter(Boolean))],
    allSplit = cells.every(({ day, index }) => Core.validSecondary(day.slots[index], day.secondarySlots?.[index])),
    allEligible = cells.every(({ day, index }) => day.slots[index] && day.slots[index] !== 'X'),
    // Paste stays enabled: telling whether the system clipboard holds cells would mean
    // reading it on every right-click. Pasting nothing compatible says so.
    bounds = Core.selectionBounds(selectionBounds?.anchor || point, selectionBounds?.current || point);
  document.body.insertAdjacentHTML(
    'beforeend',
    `<section class="cell-context-menu" id="cell-context-menu" role="menu" aria-label="Cell actions"><header><span class="cell-menu-swatch ${category ? '' : 'is-empty'}" style="--menu-color:${uiColor(category?.color) || 'transparent'}"></span><div><strong>${esc(title)}${company.length === 1 && selection.size === 1 ? `<span class="cell-menu-with"> with ${esc(withName(company[0]))}</span>` : ''}</strong><small>${esc(time)}</small></div></header><div class="cell-menu-section">${contextMenuButton('assign', 'plus', 'Choose activity…', '', 'Enter')}${contextMenuButton('secondary', 'layers', hasSecondary ? 'Change secondary activity…' : 'Add secondary activity…', 'Full interval; simultaneous', 'Opt+S', { disabled: !allEligible })}${hasSecondary ? contextMenuButton('remove-secondary', 'minusCircle', 'Remove secondary activity') : ''}${contextMenuButton('swap', 'swap', 'Swap primary and secondary', '', '', { disabled: !allSplit })}${contextMenuButton('repeat', 'repeat', 'Repeat last assignment', '', 'Opt+R', { disabled: !state.preferences.lastAssignment })}${hasPlanned ? contextMenuButton('confirm', 'check', 'Mark plan as done') : contextMenuButton('planned', 'clock', 'Plan an activity…')}${contextMenuButton('with', 'people', company.length === 1 ? `With ${withName(company[0])}…` : company.length ? 'Change “with” activity…' : 'Done with…', '', 'Opt+W', { disabled: !allEligible })}${company.length ? contextMenuButton('remove-with', 'minusCircle', 'Remove “with”') : ''}${contextMenuButton('note', 'pencil', notes ? 'Edit note…' : 'Add note…', '', 'Opt+N')}</div><div class="cell-menu-section">${contextMenuButton('event', 'flag', (state.events || []).some(e => e.date === first?.day.date) ? 'Add another event on this day…' : 'Add upcoming event…')}</div><div class="cell-menu-section">${contextMenuButton('copy', 'copy', 'Copy', `${bounds.cols} × ${bounds.rows} cells with notes`, 'Mod+C')}${contextMenuButton('paste', 'paste', 'Paste', '', 'Mod+V')}${contextMenuButton('fill-right', 'arrowRight', 'Fill right', '', 'Mod+R', { disabled: bounds.cols < 2 })}${contextMenuButton('fill-down', 'arrowDown', 'Fill down', '', 'Mod+D', { disabled: bounds.rows < 2 })}</div><div class="cell-menu-section">${contextMenuButton('clear', 'trash', 'Clear', '', 'Delete', { danger: true })}</div></section>`,
  );
  const menu = $('#cell-context-menu'),
    { clientX, clientY } = event;
  // Beta features and Recurring add their items after this runs, so the menu grows after it
  // is placed: keep it inside the window whenever its size changes, not only now.
  const keepOnScreen = () => {
    menu.style.left = `${Math.max(8, Math.min(innerWidth - menu.offsetWidth - 8, clientX))}px`;
    menu.style.top = `${Math.max(8, Math.min(innerHeight - menu.offsetHeight - 8, clientY))}px`;
  };
  keepOnScreen();
  new ResizeObserver((_, observer) => (menu.isConnected ? keepOnScreen() : observer.disconnect())).observe(menu);
  menu.querySelectorAll('[data-context-action]').forEach(
    button =>
      (button.onclick = e => {
        e.stopPropagation();
        if (button.disabled) return;
        const action = button.dataset.contextAction;
        closeCellContextMenu();
        if (action === 'assign') openPicker(cell, 'actual');
        else if (action === 'secondary') openPicker(cell, 'secondary');
        else if (action === 'remove-secondary') removeSecondary();
        else if (action === 'swap') swapActivities();
        else if (action === 'repeat') repeatLastAssignment();
        else if (action === 'planned') openPicker(cell, 'planned');
        else if (action === 'confirm') confirmSelection();
        else if (action === 'note') openNoteEditor();
        else if (action === 'with') openPicker(cell, 'with');
        else if (action === 'remove-with') assignWith(null);
        else if (action === 'copy') copySelection();
        else if (action === 'paste') pasteFromSystem();
        else if (action === 'fill-right') fillSelection('right');
        else if (action === 'fill-down') fillSelection('down');
        else if (action === 'event')
          openEventEditor({
            date: first?.day.date,
            time: first
              ? `${String(Math.floor(first.index / 2)).padStart(2, '0')}:${first.index % 2 ? '30' : '00'}`
              : null,
            fromCell: selection.size === 1,
          });
        else if (action === 'clear') clearSelected();
      }),
  );
  menu.querySelector('button:not([disabled])')?.focus({ preventScroll: true });
}
// Matching for the type-a-code popup lives in quick-entry.js.
const quickRanker = () =>
  window.ChronoAutocomplete ? (items, q, keys) => window.ChronoAutocomplete.rank(items, q, keys) : null;
function quickMatches(query) {
  return QuickEntry.matches(state.categories, query, quickRanker());
}
function quickEntryParts(buffer) {
  return QuickEntry.parts(buffer);
}
function quickEntryPrimary(buffer) {
  return QuickEntry.primary(state.categories, buffer, quickRanker());
}
function closeQuickEntry() {
  if (quickEntry?.timer) clearTimeout(quickEntry.timer);
  quickEntry = null;
  document.querySelector('#quick-entry')?.remove();
}
function renderQuickEntry() {
  if (!quickEntry) return;
  const parts = quickEntryParts(quickEntry.buffer),
    pairing = parts.second !== null,
    primary = pairing ? quickEntryPrimary(quickEntry.buffer) : null,
    typed = pairing ? parts.second : parts.first;
  const query = typed.trim().toLowerCase(),
    matches = quickMatches(typed).filter(c => !primary || c.code !== primary.code),
    exact = matches.find(c => c.code.toLowerCase() === query),
    ambiguous =
      exact && state.categories.some(c => c.active && c.code !== exact.code && c.code.toLowerCase().startsWith(query));
  const namePrefix = state.categories.some(c => c.active && (c.name || '').toLowerCase().startsWith(query));
  quickEntry.matches = matches.map(c => c.code);
  if (!matches.some(c => c.code === quickEntry.activeCode)) quickEntry.activeCode = matches[0]?.code || null;
  if (exact && !ambiguous && !namePrefix && !pairing && !quickEntry.navigated) {
    commitQuickEntry(exact.code);
    return;
  }
  let pop = $('#quick-entry');
  if (!pop) {
    document.body.insertAdjacentHTML(
      'beforeend',
      '<section class="quick-entry" id="quick-entry" role="status"></section>',
    );
    pop = $('#quick-entry');
  }
  const target = quickEntry.anchor?.isConnected ? quickEntry.anchor : cellByKey([...quickEntry.keys][0]);
  if (!target) {
    closeQuickEntry();
    return;
  }
  const r = target.getBoundingClientRect();
  pop.style.left = `${Math.max(8, Math.min(innerWidth - 286, r.left))}px`;
  pop.style.top = `${Math.max(56, Math.min(innerHeight - 220, r.bottom + 5))}px`;
  const A = window.ChronoAutocomplete,
    mark = (text, q) => (A ? A.mark(text, q) : esc(text));
  pop.innerHTML = `<div class="quick-entry-line"><span class="quick-entry-caret">${pairing ? `<span class="quick-entry-pair" style="--chip:${uiColor(primary?.color) || 'var(--fill)'}">${esc(primary?.name || parts.first)}</span><span class="quick-entry-plus">+</span>` : ''}<strong>${esc(typed)}</strong></span><small>${quickEntry.keys.size} cell${quickEntry.keys.size === 1 ? '' : 's'}</small></div><div class="quick-entry-matches">${matches.length ? matches.map(c => `<button class="quick-match ${c.code === quickEntry.activeCode ? 'active' : ''}" data-quick-code="${esc(c.code)}" role="option" aria-selected="${c.code === quickEntry.activeCode}"><span class="swatch" style="background:${uiColor(c.color)}"></span><span>${mark(c.name, typed)}</span><kbd>${mark(c.code, typed)}</kbd></button>`).join('') : pairing && !query ? '<div class="quick-no-match">Type the second activity</div>' : '<div class="quick-no-match">No matching activity</div>'}</div><div class="quick-entry-help"><span><kbd>↑↓</kbd></span><span><kbd>${shortcutLabel('Enter')}</kbd> apply</span>${pairing ? '' : '<span><kbd>+</kbd> add second</span>'}<span><kbd>${shortcutLabel('Tab')}</kbd> next</span><span><kbd>esc</kbd> cancel</span></div>`;
  pop.querySelectorAll('[data-quick-code]').forEach(
    button =>
      (button.onmousedown = e => {
        e.preventDefault();
        commitQuickEntry(button.dataset.quickCode);
      }),
  );
  if (quickEntry.timer) clearTimeout(quickEntry.timer);
  if (exact && !ambiguous && !quickEntry.navigated)
    quickEntry.timer = setTimeout(() => commitQuickEntry(exact.code), 180);
}
function moveQuickEntry(delta) {
  if (!quickEntry?.matches?.length) return;
  const list = quickEntry.matches,
    at = list.indexOf(quickEntry.activeCode);
  quickEntry.activeCode = list[((at < 0 ? 0 : at + delta) + list.length) % list.length];
  quickEntry.navigated = true;
  renderQuickEntry();
}
function startQuickEntry(character) {
  const target = selection.size ? cellByKey([...selection][0]) : null;
  if (!target) return false;
  const key = target.dataset.key;
  if (!selection.has(key)) {
    selection = new Set([key]);
    selectionBounds = { anchor: pointForCell(target), current: pointForCell(target) };
    paintSelection();
    updateSelectionUI();
  }
  quickEntry = { buffer: character, keys: new Set(selection), anchor: target, timer: null };
  renderQuickEntry();
  return true;
}
function appendQuickEntry(character) {
  if (!quickEntry) return startQuickEntry(character);
  quickEntry.buffer += character;
  renderQuickEntry();
  return true;
}
function commitQuickEntry(code) {
  if (!quickEntry) return false;
  const parts = quickEntryParts(quickEntry.buffer);
  if (parts.second !== null) {
    const primary = quickEntryPrimary(quickEntry.buffer),
      secondary = code
        ? cat(code)
        : cat(quickEntry.activeCode) || quickMatches(parts.second).find(c => c.code !== primary?.code);
    if (!primary || !secondary || !Core.validSecondary(primary.code, secondary.code)) {
      toast(primary ? 'Choose a different second activity' : 'No matching activity');
      return false;
    }
    selection = new Set(quickEntry.keys);
    closeQuickEntry();
    applyCombination(primary.code, secondary.code);
    return true;
  }
  const matches = quickMatches(quickEntry.buffer),
    typed = quickEntry.buffer.trim().toLowerCase(),
    choice = code
      ? cat(code)
      : (quickEntry.navigated && cat(quickEntry.activeCode)) ||
        matches.find(c => c.code.toLowerCase() === typed || c.name.toLowerCase() === typed) ||
        matches[0];
  if (!choice) {
    toast('No matching activity');
    return false;
  }
  selection = new Set(quickEntry.keys);
  assignSelection(choice.code);
  return true;
}
let commitActiveNote = null;
// Hovering a noted half-hour shows its note in a small card, after a short pause.
let noteCardTimer = null;
function hideNoteCard() {
  clearTimeout(noteCardTimer);
  document.getElementById('note-card')?.remove();
}
function showNoteCard(cell) {
  const [date, i] = cell.dataset.key.split('|'),
    day = dayByDate(date),
    index = Number(i),
    note = day?.notes[index];
  if (!note || document.getElementById('note-sheet')) return;
  let left = index,
    right = index;
  while (left > 0 && day.notes[left - 1] === note) left--;
  while (right < Core.SLOT_COUNT - 1 && day.notes[right + 1] === note) right++;
  const keys = Array.from({ length: right - left + 1 }, (_, n) => `${date}|${left + n}`),
    act = noteActivity(keys);
  hideNoteCard();
  document.body.insertAdjacentHTML(
    'beforeend',
    `<div class="note-card" id="note-card" role="tooltip" style="--note-tint:${act.color || 'var(--label-3)'}"><div class="note-card-head"><span class="note-swatch"></span><strong>${esc(act.name)}${Core.withAt(day, left) ? `<em> with ${esc(withName(Core.withAt(day, left)))}</em>` : ''}</strong><span>${esc(`${slotLabels[left]}–${slotLabels[right + 1] || '12:00 AM'}`)}</span></div><p>${esc(note)}</p></div>`,
  );
  const card = document.getElementById('note-card'),
    r = cell.getBoundingClientRect();
  card.style.left = `${Math.max(8, Math.min(innerWidth - card.offsetWidth - 8, r.left + r.width / 2 - card.offsetWidth / 2))}px`;
  card.style.top = `${r.top - card.offsetHeight - 8 < 48 ? r.bottom + 8 : r.top - card.offsetHeight - 8}px`;
}
document.addEventListener(
  'mouseover',
  e => {
    const cell = e.target.closest?.('.time-grid .slot.has-note');
    if (!cell) {
      if (!e.target.closest?.('#note-card')) hideNoteCard();
      return;
    }
    if (document.getElementById('note-card')?.dataset.key === cell.dataset.key) return;
    clearTimeout(noteCardTimer);
    noteCardTimer = setTimeout(() => {
      if (cell.isConnected && cell.matches(':hover') && !dragState) {
        showNoteCard(cell);
        const card = document.getElementById('note-card');
        if (card) card.dataset.key = cell.dataset.key;
      }
    }, 260);
  },
  { passive: true },
);
document.addEventListener('pointerdown', hideNoteCard, true);
document.addEventListener('scroll', hideNoteCard, { capture: true, passive: true });
// When the note editor closes, an Enter that follows straight after (a double press, or the
// key still repeating) must not open the activity picker and overwrite the block.
let noteClosedAt = 0;
// Where the docked note editor goes: the Activities pane, when it is showing and roomy enough.
function noteDockRect() {
  const rail = document.querySelector('.activity-rail');
  if (!rail || getComputedStyle(rail).visibility === 'hidden') return null;
  const r = rail.getBoundingClientRect();
  return r.width >= 240 && r.height >= 360 ? r : null;
}
function closeNoteEditor() {
  commitActiveNote = null;
  if (document.querySelector('#note-sheet')) noteClosedAt = Date.now();
  document.querySelector('#note-sheet')?.remove();
  dispatchEditor({ type: 'CLOSE_NOTE' });
  // Saved into the tracker or discarded: either way the draft on disk is done with.
  dropNoteDraft();
}
// An open note is written to disk as it is typed (note-draft.json, a moment after each pause),
// so a shutdown, crash or power cut doesn't lose it: the next start puts it in, as the
// shutdown save would have (audit 2026-12-03, E-02). At a real shutdown the page doesn't get
// to run, so the note can't wait to be saved then. Writes go one at a time, in order.
function writeNoteDraft(draft) {
  noteDraftWrites++;
  noteDraftOnDisk = Boolean(draft);
  const write = noteDraftQueue
    .then(() => Storage.keepNoteDraft?.(draft))
    .catch(() => {})
    .finally(() => {
      noteDraftWrites--;
      reportUnsaved();
    });
  noteDraftQueue = write;
  reportUnsaved();
  return write;
}
function keepNoteDraftSoon() {
  clearTimeout(noteDraftTimer);
  noteDraftTimer = setTimeout(flushNoteDraft, 400);
  reportUnsaved();
}
/** Writes the open note's draft now if typing changed it, and resolves once it is on disk. */
function flushNoteDraft() {
  if (!noteDraftTimer) return noteDraftQueue;
  clearTimeout(noteDraftTimer);
  noteDraftTimer = null;
  const draft = noteDraftOf?.() || null;
  if (draft || noteDraftOnDisk) return writeNoteDraft(draft);
  reportUnsaved();
  return noteDraftQueue;
}
function dropNoteDraft() {
  clearTimeout(noteDraftTimer);
  noteDraftTimer = null;
  noteDraftOf = null;
  if (noteDraftOnDisk) writeNoteDraft(null);
  else reportUnsaved();
}
/**
 * The note that was being written when Chronus last closed goes into the tracker. One whose
 * half-hours changed since (a sync, say) isn't written over them: it waits in the note editor
 * for those half-hours instead, for as long as Chronus runs.
 */
async function restoreNoteDraft() {
  let draft = null;
  try {
    draft = await Storage.loadNoteDraft?.();
  } catch {
    return;
  }
  if (!draft) return;
  const sections = (Array.isArray(draft.sections) ? draft.sections : []).filter(
      s => Array.isArray(s?.keys) && s.keys.length && s.keys.length <= 48 * 400 && typeof s.value === 'string',
    ),
    cell = key => {
      const [date, i] = String(key).split('|');
      return { day: dayByDate(date), index: Number(i) };
    };
  // Older days arrive a moment after the page opens.
  if (sections.some(s => s.keys.some(key => !cell(key).day)) && Storage.historyFrom?.())
    await (historyLoad || loadOlderHistory());
  const valueFor = new Map();
  let waiting = 0;
  for (const s of sections) {
    const unchanged = s.keys.every((key, n) => {
      const { day, index } = cell(key);
      return (
        day &&
        Number.isInteger(index) &&
        index >= 0 &&
        index < Core.SLOT_COUNT &&
        (day.notes[index] ?? null) === (s.before?.[n] ?? null)
      );
    });
    if (unchanged) {
      for (const key of s.keys) valueFor.set(String(key), s.value.trim() || null);
    } else {
      if (typeof s.draftKey === 'string' && s.draftKey.startsWith('chrono-note-draft:'))
        sessionStorage.setItem(s.draftKey, s.value);
      waiting++;
    }
  }
  if (valueFor.size) {
    const changes = editChanges(
      [...valueFor.keys()],
      items => {
        for (const { day, index } of items) {
          day.notes[index] = valueFor.get(`${day.date}|${index}`) ?? null;
          syncCell(day, index);
        }
      },
      'Session note',
    );
    if (changes.length) save();
    // Not saved: the draft stays on disk for the next start.
    if (!(await saveNow())) return;
  }
  // A note opened since has written its own draft over this one: that one stays.
  if (!noteDraftOnDisk) await writeNoteDraft(null);
  if (valueFor.size || waiting)
    toast(
      waiting
        ? 'A note you were writing when Chronus closed is waiting: its half-hours changed since, so open their note to finish it.'
        : 'Put back the note you were writing when Chronus closed.',
    );
}
// Read straight away, before a note opened now could write its own draft over it.
window.addEventListener('chrono:ready', () => setTimeout(restoreNoteDraft, 0));
// Notes. A note belongs to half-hours, so it can cover a whole block of the same
// activity or just part of it. The editor asks which: one cell or its whole block, and
// for a selection across several blocks, one shared note or a separate note per block.
function noteBlocks(keys) {
  // Groups keys into runs of adjacent half-hours with the same activity on the same day.
  const groups = [];
  for (const key of [...new Set(keys)].sort(compareCellKeys)) {
    const [date, i] = key.split('|'),
      index = Number(i),
      day = dayByDate(date),
      prev = groups.at(-1),
      last = prev?.keys.at(-1);
    const [lastDate, lastIndex] = last ? last.split('|') : [];
    if (
      prev &&
      lastDate === date &&
      Number(lastIndex) === index - 1 &&
      day &&
      (day.slots[index] ?? null) === (day.slots[index - 1] ?? null) &&
      (day.secondarySlots?.[index] ?? null) === (day.secondarySlots?.[index - 1] ?? null) &&
      Core.withAt(day, index) === Core.withAt(day, index - 1)
    )
      prev.keys.push(key);
    else groups.push({ keys: [key] });
  }
  return groups;
}
function compareCellKeys(a, b) {
  const [da, ia] = a.split('|'),
    [db, ib] = b.split('|');
  return da === db ? Number(ia) - Number(ib) : da < db ? -1 : 1;
}
function noteSpanLabel(keys) {
  const [date, i] = keys[0].split('|'),
    lastIndex = Number(keys.at(-1).split('|')[1]),
    sameDay = keys.every(k => k.startsWith(date + '|'));
  const hours = keys.length / 2,
    length = hours >= 1 ? `${hours % 1 ? hours.toFixed(1) : hours} hr` : '30 min';
  return sameDay
    ? `${dateLabel(date)} · ${slotLabels[Number(i)]}–${slotLabels[lastIndex + 1] || '12:00 AM'} · ${length}`
    : `${keys.length} half-hours`;
}
function noteActivity(keys) {
  const [date, i] = keys[0].split('|'),
    day = dayByDate(date),
    code = day?.slots[Number(i)],
    c = cat(code);
  return {
    name: code === 'X' ? 'Not tracked' : c?.name || 'Unlogged',
    color: c && code !== 'X' ? uiColor(c.color) : null,
    code: c && code !== 'X' ? code : null,
  };
}
function notesIn(keys) {
  return keys.map(key => {
    const [date, i] = key.split('|');
    return { key, note: dayByDate(date)?.notes[Number(i)] || '' };
  });
}
let noteScope = null;
// Note suggestions. Earlier notes are offered while you type, best first: notes written for
// the same activity rank above the rest, then those with the same company or from the same
// time of day, then the most recent and most used. One letter is enough for this activity's
// own notes; other notes need two. While the box is still empty, the notes you write most
// for this activity sit under it as one-click chips. Arrows move, Tab or Enter after an arrow
// takes the highlighted one, a click takes any, and Esc hides the list. Plain Enter still
// saves the note. Taking a note that was written "with" someone also fills in With.
function noteSuggestionPool(context = {}) {
  const seen = new Map(),
    company = context.with || null;
  for (let d = state.days.length - 1, age = 0; d >= 0 && age < 400; d--, age++) {
    const day = state.days[d],
      notes = day.notes || [];
    for (let i = 0; i < notes.length; i++) {
      const n = notes[i];
      // A note covering several half-hours counts once.
      if (!n || n.length > 200 || (n === notes[i - 1] && day.slots[i] === day.slots[i - 1])) continue;
      const text = n.split('\n')[0].trim();
      if (text.length < 3) continue;
      const code = day.slots[i],
        who = Core.withAt(day, i),
        same = Boolean(context.code) && code === context.code;
      let weight = 1 / (1 + age / 30);
      if (same) weight *= 4;
      if (company && who === company) weight *= 1.6;
      if (Number.isInteger(context.slot) && Math.abs(i - context.slot) <= 4) weight *= 1.3;
      const key = text.toLowerCase(),
        hit = seen.get(key);
      if (hit) {
        hit.score += weight;
        hit.same ||= same;
        hit.with ||= who;
      } else seen.set(key, { text, score: weight, code, with: who, same });
    }
  }
  return [...seen.values()].sort((a, b) => b.same - a.same || b.score - a.score);
}
function attachNoteSuggestions(sheet, contexts, { offerWith, place } = {}) {
  const A = window.ChronoAutocomplete;
  if (!A) return;
  sheet.querySelectorAll('.note-input').forEach((input, n) => {
    const context = contexts[n] || {},
      pool = noteSuggestionPool(context);
    if (!pool.length) return;
    const menu = document.createElement('div');
    menu.className = 'note-suggest';
    menu.setAttribute('role', 'listbox');
    menu.id = `note-suggest-${n}`;
    menu.hidden = true;
    input.after(menu);
    input.setAttribute('aria-controls', menu.id);
    let dismissed = '',
      shown = [],
      chips = null;
    const typedText = () => input.value.trim();
    const sync = () => {
      if (chips) chips.hidden = Boolean(input.value.trim()) || !menu.hidden;
      place?.();
    };
    const take = item => {
      input.value = item.text;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      if (item.with) offerWith?.(item.with);
      menu.hidden = true;
      dismissed = typedText();
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
      sync();
    };
    // One-click chips under an empty box: the notes this activity usually gets.
    const usual = pool.filter(p => p.same).slice(0, 3);
    if (usual.length && !input.dataset.mixed) {
      chips = document.createElement('div');
      chips.className = 'note-usual';
      chips.innerHTML = `<span class="note-usual-label">${esc(context.name ? `Often for ${context.name}` : 'Often')}</span>${usual
        .map(
          (p, i) =>
            `<button type="button" class="note-usual-chip" data-usual="${i}" title="${esc(p.text)}">${esc(p.text.length > 34 ? p.text.slice(0, 33) + '…' : p.text)}</button>`,
        )
        .join('')}`;
      menu.after(chips);
      chips
        .querySelectorAll('[data-usual]')
        .forEach(button => (button.onclick = () => take(usual[Number(button.dataset.usual)])));
    }
    const update = () => {
      const typed = typedText(),
        low = typed.toLowerCase();
      shown = [];
      if (typed && !input.value.includes('\n') && input.selectionStart === input.value.length && typed !== dismissed) {
        shown = pool
          .filter(p => p.text.length > typed.length && p.text.toLowerCase() !== low)
          .map(p => ({ p, s: A.score(typed, [p.text]) }))
          .filter(({ p, s }) => s !== null && s < 40 && (typed.length >= 2 || p.same))
          .sort((a, b) => b.p.same - a.p.same || Math.floor(a.s / 10) - Math.floor(b.s / 10) || b.p.score - a.p.score)
          .slice(0, 5)
          .map(({ p }) => p);
      }
      menu.hidden = !shown.length;
      menu.innerHTML = shown.length
        ? shown
            .map((p, i) => {
              const tag =
                p.with && withName(p.with) && !p.text.toLowerCase().includes(withName(p.with).toLowerCase())
                  ? `<span class="nsi-tag">with ${esc(withName(p.with))}</span>`
                  : !p.same && cat(p.code)
                    ? `<span class="nsi-tag">${esc(cat(p.code).name)}</span>`
                    : '';
              return `<div class="note-suggest-item" role="option" aria-selected="false" data-pick="${i}" title="${esc(p.text)}"><span class="nsi-text">${A.mark(p.text.length > 90 ? p.text.slice(0, 90) + '…' : p.text, typed)}</span>${tag}</div>`;
            })
            .join('') +
          `<div class="note-suggest-foot"><kbd>Tab</kbd> use · <kbd>↑↓</kbd> choose · <kbd>esc</kbd> hide</div>`
        : '';
      nav.reset();
      sync();
    };
    // The list only takes keys while it shows, and plain Enter still saves the
    // note unless the arrows picked a suggestion.
    const nav = A.listNav({
      input,
      list: menu,
      option: '.note-suggest-item',
      onPick: el => take(shown[Number(el.dataset.pick)]),
      onEscape: () => {
        dismissed = typedText();
        menu.hidden = true;
        sync();
      },
      enabled: e => !menu.hidden && (e.key !== 'Enter' || nav.navigated),
      keyHost: sheet,
    });
    input.setAttribute('role', 'textbox');
    input.addEventListener('keydown', e => {
      if (e.key === 'Tab' && !e.shiftKey && !menu.hidden && shown.length) {
        e.preventDefault();
        take(nav.active ? shown[Number(nav.active.dataset.pick)] : shown[0]);
      }
    });
    input.addEventListener('input', update);
    input.addEventListener('blur', () =>
      setTimeout(() => {
        if (document.activeElement === input) return;
        menu.hidden = true;
        sync();
      }, 150),
    );
    sync();
  });
}
// The note editor's "With" field: the activity this time was shared with (Family, Friends…).
// It is not a second activity: reports list "Meals with Family" as an activity of its own.
// The activities usually shared come up as chips (Tab takes the first); typing searches every
// activity by name or code. A note that names one ("Dinner with family", "lunch with mom")
// fills it in, until you edit the field yourself.
function withFieldHTML(initial, mixed) {
  return `<div class="note-with${mixed ? ' is-mixed' : ''}"><label class="note-with-label" for="note-with">${icon('people', 14)}<span>With</span></label><div class="note-with-main"><div class="note-with-box"><span class="note-with-swatch" hidden></span><input id="note-with" type="text" value="${esc(initial ? withName(initial) : '')}" placeholder="${mixed ? 'Different · type to set all' : 'Just you · Family, Friends…'}" maxlength="60" autocomplete="off" spellcheck="false" aria-describedby="note-with-state"><span class="note-with-auto" id="note-with-state" hidden></span><button type="button" class="note-with-clear" aria-label="Just you" title="Just you" hidden>${icon('close', 10)}</button></div><div class="note-with-people" role="group" aria-label="Activities to mark it as done with"></div></div></div>`;
}
// exclude: the activities in the target (company is never the activity itself).
function bindWithField(sheet, { initial, exclude = new Set(), place }) {
  const input = sheet.querySelector('#note-with');
  if (!input) return null;
  const W = window.ChronoWith,
    A = window.ChronoAutocomplete,
    { used, social, rest } = withCandidates(exclude),
    pool = [...used, ...social, ...rest],
    usual = [...used, ...social].slice(0, 5),
    list = sheet.querySelector('.note-with-people'),
    auto = sheet.querySelector('.note-with-auto'),
    swatch = sheet.querySelector('.note-with-swatch'),
    clear = sheet.querySelector('.note-with-clear'),
    start = initial || null;
  // touched: the field was edited by hand, so notes no longer fill it.
  // filled: its value came from a note or a suggestion. chosen: the code last picked.
  let touched = false,
    filled = false,
    chosen = start;
  const named = c => (W ? W.short(c.name) : c.name);
  // The code the text stands for: the one last picked, an exact name or code, or the best match.
  const resolve = text => {
    const t = text.trim().toLowerCase();
    if (!t) return null;
    if (chosen && withName(chosen)?.toLowerCase() === t) return chosen;
    const exact = pool.find(
      c => c.code.toLowerCase() === t || c.name.toLowerCase() === t || named(c).toLowerCase() === t,
    );
    if (exact) return exact.code;
    return A ? (A.rank(pool, text.trim(), c => [c.code, c.name, c.group])[0]?.code ?? null) : null;
  };
  const render = () => {
    const typed = input.value.trim(),
      code = resolve(typed),
      // Once the text is an activity's name, offer the usual others instead of near matches.
      exact = Boolean(code) && withName(code).toLowerCase() === typed.toLowerCase(),
      searching = Boolean(typed) && !exact && A,
      ranked = searching ? A.rank(pool, typed, c => [c.code, c.name, c.group]) : usual,
      matches = ranked.filter(c => c.code !== (exact ? code : null)).slice(0, searching ? 4 : 5);
    list.innerHTML = matches
      .map(
        c =>
          `<button type="button" class="note-with-chip" data-with="${esc(c.code)}" title="${esc(c.name)} (${esc(c.code)})"><i style="background:${uiColor(c.color)}"></i>${searching ? A.mark(named(c), typed) : esc(named(c))}</button>`,
      )
      .join('');
    list.hidden = !matches.length;
    list.querySelectorAll('[data-with]').forEach(
      button =>
        (button.onclick = () => {
          set(button.dataset.with, true);
          input.focus();
        }),
    );
    clear.hidden = !typed;
    swatch.hidden = !code;
    if (code) swatch.style.background = uiColor(cat(code)?.color);
    // Say what the text will save as when it isn't the name itself, or that it matches nothing.
    const shown = code && withName(code).toLowerCase() !== typed.toLowerCase() ? `→ ${withName(code)}` : '';
    auto.textContent = !typed ? '' : !code ? 'no such activity' : filled ? 'from note' : shown;
    auto.classList.toggle('is-bad', Boolean(typed && !code));
    auto.hidden = !auto.textContent;
    place?.();
  };
  const set = (code, byHand) => {
    chosen = code || null;
    input.value = code ? withName(code) : '';
    touched ||= byHand;
    filled = !byHand && Boolean(code);
    render();
  };
  input.addEventListener('input', () => {
    touched = true;
    filled = false;
    render();
  });
  input.addEventListener('keydown', e => {
    const first = list.querySelector('[data-with]');
    if (e.key === 'Tab' && !e.shiftKey && input.value.trim() && first && !resolveExact(input.value)) {
      e.preventDefault();
      set(first.dataset.with, true);
    }
  });
  const resolveExact = text => {
    const t = text.trim().toLowerCase();
    return pool.some(c => c.code.toLowerCase() === t || named(c).toLowerCase() === t || c.name.toLowerCase() === t);
  };
  clear.onclick = () => {
    set(null, true);
    input.focus();
  };
  render();
  const offer = code => {
    if (touched || !code || exclude.has(code) || !cat(code) || (input.value.trim() && !filled)) return;
    set(code, false);
  };
  return {
    input,
    offer,
    fromNote(text) {
      if (touched || !W) return;
      const code = W.fromNote(text, pool);
      if (code) offer(code);
      else if (filled) set(start, false);
    },
    // undefined: the text names no activity, so leave company as it is.
    value: () => (input.value.trim() ? (resolve(input.value) ?? undefined) : null),
    // Changed from what it opened with (an emptied field over different company keeps it).
    changed(mixed) {
      const value = this.value();
      if (value === undefined) return false;
      if (mixed && value === null) return false;
      return value !== start;
    },
  };
}
function openNoteEditor(preferredScope, { focusWith = false } = {}) {
  const initial = selectedCells();
  if (!initial.length) {
    toast('Select time first');
    return;
  }
  const selectedKeys = initial.map(({ day, index }) => `${day.date}|${index}`).sort(compareCellKeys),
    single = selectedKeys.length === 1;
  const block = single ? noteTargetKeys().sort(compareCellKeys) : null,
    groups = single ? null : noteBlocks(selectedKeys);
  // Which choices make sense for this selection.
  // Within a block that holds several notes, "This note" is the stretch sharing the clicked half-hour's note.
  const run = single && block.length > 1 ? noteRuns(block).find(r => r.keys.includes(selectedKeys[0])).keys : null,
    mixedBlock = Boolean(run && run.length < block.length);
  const scopes = single
    ? block.length > 1
      ? mixedBlock && run.length > 1
        ? ['block', 'run', 'cell']
        : ['block', 'cell']
      : ['cell']
    : groups.length > 1
      ? ['together', 'separate']
      : ['together'];
  let scope = preferredScope && scopes.includes(preferredScope) ? preferredScope : null;
  if (!scope)
  // Default to exactly what is selected. Only a half-hour that already has a note
  // opens on the stretch sharing that note, so editing a note keeps it whole.
  {
    const [d, i] = selectedKeys[0].split('|'),
      existing = single && state.days.find(x => x.date === d)?.notes?.[Number(i)];
    scope = !single ? scopes[0] : !existing ? 'cell' : !mixedBlock ? scopes[0] : run.length > 1 ? 'run' : 'cell';
  }
  noteScope = scope;
  const sections =
    scope === 'block'
      ? [{ keys: block }]
      : scope === 'run'
        ? [{ keys: run }]
        : scope === 'cell'
          ? [{ keys: selectedKeys }]
          : scope === 'separate'
            ? groups
            : [{ keys: selectedKeys }];
  const targetKeys = sections.flatMap(section => section.keys);
  // Paint what the note will cover.
  selection = new Set(targetKeys);
  const bounds = Core.selectionBoundsFromKeys(selection, visibleGridDays());
  if (bounds) selectionBounds = bounds;
  paintSelection();
  updateSelectionUI();
  closeQuickEntry();
  // Already open (switching what the note covers, say): the new sheet replaces it in place,
  // without the entrance animation, which faded in over the Activities pane each time.
  const replacing = Boolean(document.getElementById('note-sheet'));
  closeNoteEditor();
  $('#floating-picker')?.classList.add('hidden');
  const draftKey = `chrono-note-draft:${scope}:${targetKeys.join(',')}`;
  dispatchEditor({ type: 'OPEN_NOTE', value: { keys: targetKeys, draftKey } });
  const scopeLabels = {
    block: `Whole block · ${block ? (block.length / 2 >= 1 ? `${block.length / 2} hr` : '30 min') : ''}`,
    run: `This part · ${run ? (run.length / 2 >= 1 ? `${run.length / 2} hr` : '30 min') : ''}`,
    cell: single ? 'Just this half-hour' : 'Just these',
    together: 'One note for all',
    separate: `Separate per block · ${groups?.length || 0}`,
  };
  // With the Activities pane showing, the editor opens in it, like an inspector; otherwise
  // it floats beside the selection.
  const docked = Boolean(noteDockRect());
  const scopeControl =
    scopes.length < 2
      ? ''
      : docked
        ? `<div class="note-scope note-dock-list" role="radiogroup" aria-label="Note covers">${scopes.map(id => `<button type="button" role="radio" data-note-scope="${id}" aria-checked="${id === scope}" class="note-dock-option${id === scope ? ' active' : ''}"><span>${esc(scopeLabels[id])}</span>${id === scope ? `<span class="note-dock-check">${icon('check', 14)}</span>` : ''}</button>`).join('')}</div>`
        : `<div class="segmented note-scope" role="radiogroup" aria-label="Note covers">${scopes.map(id => `<button type="button" role="radio" data-note-scope="${id}" aria-checked="${id === scope}" class="${id === scope ? 'active' : ''}">${esc(scopeLabels[id])}</button>`).join('')}</div>`;
  let draftIndex = 0;
  const field = (section, primary) => {
    const values = [...new Set(notesIn(section.keys).map(n => n.note))],
      mixed = values.length > 1,
      shared = mixed ? '' : values[0],
      // Different notes inside the target are combined into the box (in time order), so
      // one note for the whole stretch keeps every word: nothing is replaced unseen.
      combined = mixed
        ? [
            ...new Set(
              noteRuns(section.keys)
                .map(run => run.note)
                .filter(Boolean),
            ),
          ].join('\n')
        : shared,
      key = draftIndex ? `${draftKey}#${draftIndex}` : draftKey,
      draft = sessionStorage.getItem(key);
    draftIndex++;
    const act = noteActivity(section.keys);
    const head =
      scope === 'separate'
        ? `<div class="note-block-head"><span class="note-swatch" style="${act.color ? `background:${act.color}` : ''}"></span><strong>${esc(act.name)}</strong><span>${esc(noteSpanLabel(section.keys))}</span></div>`
        : '';
    // Different notes already inside the target are listed, so nothing is replaced unseen.
    const others = mixed
      ? `<div class="note-existing"><div class="note-existing-title">${scope === 'block' ? 'This block has separate notes. They are combined below; saving gives the whole block that one note. Leave the box empty to keep them separate.' : 'These half-hours have different notes. They are combined below; saving gives them all that one note. Leave the box empty to keep them separate.'}</div>${noteRuns(
          section.keys,
        )
          .filter(run => run.note)
          .map(
            run =>
              `<button type="button" class="note-existing-row" data-note-edit="${esc(run.keys.join(','))}"><span class="note-existing-time">${esc(slotLabels[Number(run.keys[0].split('|')[1])])}</span><span class="note-existing-text">${esc(run.note)}</span>${icon('chevronRight', 12)}</button>`,
          )
          .join('')}</div>`
      : '';
    return `<div class="note-field" data-section="${draftIndex - 1}">${head}${others}<textarea class="note-input"${primary ? ' id="note-text"' : ''} rows="${scope === 'separate' ? 2 : 4}" data-draft-key="${esc(key)}" data-initial-value="${esc(mixed ? '\u0000mixed' : shared)}"${mixed ? ' data-mixed="1"' : ''} placeholder="${scope === 'separate' ? 'Note for this block' : 'What happened during this time?'}">${esc(draft ?? combined)}</textarea></div>`;
  };
  const title = scope === 'separate' ? `${groups.length} blocks` : noteActivity(targetKeys).name,
    act = noteActivity(targetKeys),
    hasNotes = notesIn(targetKeys).some(n => n.note);
  // Company ("With") for every half-hour in the target that holds an activity.
  const withCells = targetKeys
      .map(key => {
        const [date, i] = key.split('|'),
          day = dayByDate(date),
          code = day?.slots[Number(i)];
        return code && code !== 'X' ? Core.withAt(day, Number(i)) : undefined;
      })
      .filter(value => value !== undefined),
    withValues = [...new Set(withCells)],
    withMixed = withValues.length > 1,
    withInitial = withMixed ? '' : withValues[0] || '',
    targetCodes = new Set(
      targetKeys.map(key => dayByDate(key.split('|')[0])?.slots[Number(key.split('|')[1])]).filter(Boolean),
    );
  const tint = scope !== 'separate' && act.color ? act.color : 'var(--label-3)',
    spanLabel = esc(scope === 'separate' ? `${targetKeys.length / 2} hr selected` : noteSpanLabel(targetKeys)),
    withHTML = withCells.length ? withFieldHTML(withInitial, withMixed) : '',
    fieldsHTML = `<div class="note-fields">${sections.map((section, i) => field(section, i === 0)).join('')}</div>`,
    removeHTML = hasNotes
      ? `<button class="button" id="note-remove">${scope === 'separate' ? 'Remove All' : 'Remove'}</button>`
      : '',
    saveHTML = `<button class="button primary" id="note-save">${hasNotes ? 'Save' : 'Add Note'}</button>`;
  document.body.insertAdjacentHTML(
    'beforeend',
    docked
      ? `<section class="note-sheet note-docked" id="note-sheet" role="dialog" aria-labelledby="note-title" style="--note-tint:${tint}"><div class="note-dock-nav"><button type="button" class="note-back" id="note-close" title="Back to Activities (Esc)">${icon('chevronLeft', 13)}<span>Activities</span></button></div><div class="note-dock-body"><div class="note-dock-hero"><span class="note-dock-tile" aria-hidden="true">${scope !== 'separate' && act.code ? esc(act.code) : icon('notes', 18)}</span><h2 id="note-title">${esc(title)}</h2><div class="eyebrow">${spanLabel}</div></div><div class="note-dock-cap">Note</div>${fieldsHTML}${withHTML ? `<div class="note-dock-cap">With</div>${withHTML}` : ''}${scopeControl ? `<div class="note-dock-cap">Covers</div>${scopeControl}` : ''}</div><div class="note-actions">${removeHTML}<span class="note-dock-spacer"></span>${saveHTML}</div></section>`
      : `<section class="note-sheet note-popover" id="note-sheet" role="dialog" aria-labelledby="note-title" style="--note-tint:${scope !== 'separate' && act.color ? act.color : 'var(--label-3)'}"><div class="note-sheet-head"><div class="note-title-wrap"><div><h2 id="note-title">${scope !== 'separate' ? '<span class="note-swatch"></span>' : ''}${esc(title)}</h2><div class="eyebrow">${esc(scope === 'separate' ? `${targetKeys.length / 2} hr selected` : noteSpanLabel(targetKeys))}</div></div></div><button class="note-close" id="note-close" aria-label="Close" title="Close (Esc)">${icon('close', 14)}</button></div>${scopeControl ? `<div class="note-scope-row"><span>Applies to</span>${scopeControl}</div>` : ''}${withCells.length ? withFieldHTML(withInitial, withMixed) : ''}${fieldsHTML}<div class="note-actions"><span class="note-hint"><kbd>${shortcutLabel('Enter')}</kbd> Save <kbd>${shortcutLabel('Mod+Enter')}</kbd> New line</span>${hasNotes ? `<button class="button" id="note-remove">${scope === 'separate' ? 'Remove All' : 'Remove'}</button>` : ''}<button class="button primary" id="note-save">${hasNotes ? 'Save' : 'Add Note'}</button></div></section>`,
  );
  const sheet = $('#note-sheet'),
    anchor = cellByKey(targetKeys.at(-1)) || cellByKey(targetKeys[0]);
  if (replacing) sheet.classList.add('note-instant');
  const place = () => {
    if (docked) {
      // Cover the Activities pane; if it has been hidden since, float beside the selection.
      const rail = noteDockRect();
      if (rail) {
        Object.assign(sheet.style, {
          left: `${rail.left}px`,
          top: `${rail.top}px`,
          width: `${rail.width}px`,
          height: `${rail.height}px`,
        });
        sheet.classList.remove('note-undocked');
        return;
      }
      sheet.classList.add('note-undocked');
      sheet.style.width = sheet.style.height = '';
    }
    if (!anchor) return;
    const r = anchor.getBoundingClientRect(),
      w = sheet.offsetWidth,
      h = sheet.offsetHeight;
    let left = r.right + 10;
    if (left + w > innerWidth - 10)
      left = Math.max(10, cellByKey(targetKeys[0])?.getBoundingClientRect().left - w - 10 || 10);
    sheet.style.left = `${Math.max(10, Math.min(innerWidth - w - 10, left))}px`;
    sheet.style.top = `${Math.max(52, Math.min(innerHeight - h - 10, r.top - 18))}px`;
  };
  place();
  // Both the dock and the cell anchor can move when the desk layout changes.
  const follow = () => {
    if (sheet.isConnected) place();
    else {
      watch.disconnect();
      removeEventListener('resize', follow);
    }
  };
  const watch = new MutationObserver(follow);
  watch.observe(document.documentElement, { attributeFilter: ['data-desk-layout'] });
  watch.observe(document.body, {
    childList: true,
    attributeFilter: ['data-activity-rail', 'data-rail-peek', 'data-rail-squeezed', 'data-rail-mode', 'style'],
  });
  addEventListener('resize', follow);
  const inputs = [...sheet.querySelectorAll('.note-input')],
    withField = bindWithField(sheet, { initial: withInitial, exclude: targetCodes, place });
  // What's on disk while this note is open (E-02): the boxes that were typed in, with the notes
  // their half-hours held when it opened, so the next start can tell whether they changed.
  const noteBefore = sections.map(section =>
    section.keys.map(key => dayByDate(key.split('|')[0])?.notes[Number(key.split('|')[1])] ?? null),
  );
  noteDraftOf = () => {
    const typed = sections
      .map((section, i) => ({
        keys: section.keys,
        value: inputs[i].value,
        before: noteBefore[i],
        draftKey: inputs[i].dataset.draftKey,
        changed:
          inputs[i].value !== inputs[i].dataset.initialValue && !(inputs[i].dataset.mixed && !inputs[i].value.trim()),
      }))
      .filter(section => section.changed)
      .map(({ changed, ...section }) => section);
    return typed.length ? { version: 1, at: new Date().toISOString(), sections: typed } : null;
  };
  const commit = clear => {
    const valueFor = new Map();
    sections.forEach((section, i) => {
      // A box left as it opened keeps its half-hours as they are, so a block's separate notes are never cleared by accident.
      if (!clear && inputs[i].value === inputs[i].dataset.initialValue) return;
      // An emptied box over different notes keeps them; only Remove clears them.
      if (!clear && inputs[i].dataset.mixed && !inputs[i].value.trim()) return;
      const value = clear ? null : inputs[i].value.trim() || null;
      for (const key of section.keys) valueFor.set(key, value);
    });
    // Company changes only when the field was changed to an activity or emptied (an emptied
    // field over different company keeps it).
    const withChanged = Boolean(withField) && !clear && withField.changed(withMixed),
      withCode = withChanged ? withField.value() : null;
    if (!valueFor.size && !withChanged) {
      inputs.forEach(input => sessionStorage.removeItem(input.dataset.draftKey));
      closeNoteEditor();
      return;
    }
    const scroll = captureScrollPosition(),
      changes = editChanges(
        [...new Set([...valueFor.keys(), ...(withChanged ? targetKeys : [])])],
        items => {
          for (const { day, index } of items) {
            const key = `${day.date}|${index}`;
            if (valueFor.has(key)) day.notes[index] = valueFor.get(key) ?? null;
            if (withChanged) Core.setWith(day, index, withCode);
          }
          // Company splits or joins blocks, so repaint after every cell has its new value.
          for (const { day, index } of items) syncCell(day, index);
        },
        withChanged && !valueFor.size ? 'Done with' : 'Session note',
      );
    inputs.forEach(input => sessionStorage.removeItem(input.dataset.draftKey));
    closeNoteEditor();
    restoreScrollPosition(scroll);
    if (changes.length) save();
    const kept = [...valueFor.values()].some(Boolean),
      noteText =
        clear || (valueFor.size && !kept)
          ? 'Note removed'
          : sections.length > 1
            ? `Saved ${sections.length} notes`
            : 'Note saved';
    toast(
      !valueFor.size
        ? withCode
          ? `Done with ${withName(withCode)}`
          : 'Back to just you'
        : withChanged
          ? `${noteText} · ${withCode ? `with ${withName(withCode)}` : 'just you'}`
          : noteText,
    );
  };
  commitActiveNote = () => commit(false);
  $('#note-close').onclick = closeNoteEditor;
  if ($('#note-remove')) $('#note-remove').onclick = () => commit(true);
  $('#note-save').onclick = () => commit(false);
  sheet.querySelectorAll('[data-note-scope]').forEach(
    button =>
      (button.onclick = () => {
        if (button.dataset.noteScope === scope) return;
        const typed = inputs[0].value,
          carry = inputs.length === 1 && typed !== inputs[0].dataset.initialValue ? typed : null,
          carryWith = withField && withField.changed(withMixed) ? withField.input.value : null;
        selection = new Set(selectedKeys);
        openNoteEditor(button.dataset.noteScope);
        const withBox = $('#note-with');
        if (carryWith !== null && withBox) {
          withBox.value = carryWith;
          withBox.dispatchEvent(new Event('input', { bubbles: true }));
        }
        const box = $('#note-text');
        if (carry !== null && box) {
          if (!box.dataset.mixed) box.value = carry;
          else if (carry.trim() && !box.value.includes(carry.trim())) box.value = `${box.value}\n${carry.trim()}`;
          box.dispatchEvent(new Event('input', { bubbles: true }));
        }
      }),
  );
  sheet.querySelectorAll('[data-note-edit]').forEach(
    button =>
      (button.onclick = () => {
        selection = new Set([button.dataset.noteEdit.split(',')[0]]);
        openNoteEditor('cell');
      }),
  );
  for (const input of inputs) {
    // The box grows with its text, up to a limit, then scrolls.
    const grow = () => {
      input.style.height = 'auto';
      input.style.height = `${Math.min(input.scrollHeight, 280)}px`;
    };
    input.oninput = e => {
      sessionStorage.setItem(e.currentTarget.dataset.draftKey, e.currentTarget.value);
      keepNoteDraftSoon();
      grow();
      if (input === inputs[0]) withField?.fromNote(input.value);
    };
    requestAnimationFrame(() => {
      grow();
      place();
    });
    input.onkeydown = e => {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeNoteEditor();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        if (e.ctrlKey || e.metaKey || e.shiftKey) {
          const start = input.selectionStart,
            end = input.selectionEnd;
          input.setRangeText('\n', start, end, 'end');
          input.dispatchEvent(new Event('input', { bubbles: true }));
        } else commit(false);
      }
    };
  }
  sheet.addEventListener('keydown', e => {
    if (
      e.key !== 'Enter' ||
      e.defaultPrevented ||
      e.target.closest('textarea') ||
      e.target.closest(
        '#note-remove, #note-close, [data-note-edit], button.note-with-chip, button.note-usual-chip, .note-with-clear',
      )
    )
      return;
    e.preventDefault();
    commit(false);
  });
  withField?.input.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      e.preventDefault();
      closeNoteEditor();
    }
  });
  attachNoteSuggestions(
    sheet,
    sections.map(section => {
      const [date, i] = section.keys[0].split('|'),
        day = dayByDate(date),
        code = day?.slots[Number(i)];
      return {
        code: code && code !== 'X' ? code : null,
        name: code && code !== 'X' ? cat(code)?.name : null,
        with: withInitial || null,
        slot: Number(i),
      };
    }),
    { offerWith: code => withField?.offer(code), place },
  );
  (focusWith && withField ? withField.input : inputs[0]).focus();
}
// Consecutive half-hours that share one note, for listing a block's notes.
function noteRuns(keys) {
  const runs = [];
  for (const { key, note } of notesIn(keys)) {
    const prev = runs.at(-1);
    if (prev && prev.note === note) prev.keys.push(key);
    else runs.push({ note, keys: [key] });
  }
  return runs;
}
const signalValue = v => (typeof v === 'number' && Number.isFinite(v) ? Math.max(-2, Math.min(2, v)) : null);
const signalText = v => (v === null ? '—' : v > 0 ? `+${v}` : String(v));
function moodGlyph(day) {
  const mood = signalValue(day.mood),
    energy = signalValue(day.energy);
  if (mood === null && energy === null) return '<span class="mood-chip empty" aria-hidden="true"></span>';
  const color = mood === null ? '#8e8e93' : ['#ef6a6a', '#e89a4f', '#9a9aa2', '#62a0ea', '#4cc777'][mood + 2],
    level = energy === null ? 0 : energy + 3;
  return `<span class="mood-chip" style="--mood-color:${color}" aria-hidden="true"><b>${mood === null ? '·' : signalText(mood)}</b>${energy === null ? '' : `<i class="mood-energy" style="--e:${level / 5}"></i>`}</span>`;
}
function moodTitle(day) {
  return `Mood ${signalText(typeof day.mood === 'number' ? day.mood : null)} · Energy ${signalText(typeof day.energy === 'number' ? day.energy : null)}`;
}
let moodTrigger = null;
function closeMoodEditor() {
  const popover = document.querySelector('#mood-popover');
  if (!popover) return;
  const hadFocus = popover.contains(document.activeElement) || document.activeElement === document.body;
  popover.remove();
  const trigger = moodTrigger;
  moodTrigger = null;
  if (hadFocus && trigger?.isConnected) trigger.focus({ preventScroll: true });
}
function openMoodEditor(date, anchor) {
  const day = state.days.find(d => d.date === date);
  if (!day) return;
  closeMoodEditor();
  moodTrigger = anchor?.closest?.('button, [tabindex]') || anchor || null;
  const levels = [-2, -1, 0, 1, 2],
    labels = ['Very low', 'Low', 'Steady', 'Good', 'Very high'],
    currentMood = signalValue(day.mood),
    currentEnergy = signalValue(day.energy);
  document.body.insertAdjacentHTML(
    'beforeend',
    `<section class="mood-popover" id="mood-popover" role="dialog" aria-label="Mood and energy check-in"><div class="mood-popover-head"><div><span class="eyebrow">${esc(dateLabel(date))}</span><strong>Mood and energy</strong></div><button class="note-close" data-mood-close aria-label="Close">${icon('close', 14)}</button></div><div class="mood-map-wrap"><span class="mood-axis mood-axis-high">High energy</span><span class="mood-axis mood-axis-low">Low energy</span><div class="mood-map">${[
      ...levels,
    ]
      .reverse()
      .map(energy =>
        levels
          .map(
            mood =>
              `<button class="mood-choice ${currentMood === mood && currentEnergy === energy ? 'active' : ''}" data-mood-value="${mood}" data-energy-value="${energy}" title="Mood ${labels[mood + 2]} · Energy ${labels[energy + 2]}"><i style="--mood-color:${['#ef6a6a', '#d89955', '#a1a1aa', '#62a0ea', '#57c785'][mood + 2]}"></i></button>`,
          )
          .join(''),
      )
      .join(
        '',
      )}</div><div class="mood-axis-row"><span>Low mood</span><span>High mood</span></div></div><div class="mood-readout"><span>Mood <strong>${signalText(typeof day.mood === 'number' ? day.mood : null)}</strong></span><span>Energy <strong>${signalText(typeof day.energy === 'number' ? day.energy : null)}</strong></span></div><div class="mood-popover-actions"><span>One click records both.</span><button class="button" data-mood-clear>Clear</button></div></section>`,
  );
  const pop = $('#mood-popover'),
    r = anchor.getBoundingClientRect();
  pop.style.left = `${Math.max(10, Math.min(innerWidth - 286, r.right - 270))}px`;
  pop.style.top = `${Math.max(64, Math.min(innerHeight - pop.offsetHeight - 10, r.top - pop.offsetHeight / 2))}px`;
  pop.querySelectorAll('.mood-choice').forEach(
    button =>
      (button.onclick = e => {
        e.stopPropagation();
        day.mood = Number(button.dataset.moodValue);
        day.energy = Number(button.dataset.energyValue);
        anchor.innerHTML = moodGlyph(day);
        anchor.title = moodTitle(day);
        closeMoodEditor();
        save();
        toast('Daily state recorded');
      }),
  );
  pop.querySelector('[data-mood-clear]').onclick = () => {
    day.mood = null;
    day.energy = null;
    anchor.innerHTML = moodGlyph(day);
    anchor.title = moodTitle(day);
    closeMoodEditor();
    save();
    toast('Daily state cleared');
  };
  pop.querySelector('[data-mood-close]').onclick = closeMoodEditor;
  pop.querySelector('.mood-choice')?.focus();
}
function niceMax(value) {
  if (value <= 0) return 1;
  const exp = Math.pow(10, Math.floor(Math.log10(value))),
    n = value / exp;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * exp;
}
function chartBar(values) {
  const max = niceMax(Math.max(1, ...values.map(v => v.value))),
    w = 640,
    h = 220,
    l = 30,
    r = 6,
    b = 26,
    t = 18,
    ih = h - t - b,
    iw = w - l - r;
  let s = `<svg class="chart chart-bar" viewBox="0 0 ${w} ${h}" role="img" aria-label="Daily tracked hours">`;
  [0, 0.5, 1].forEach(p => {
    const y = t + ih * (1 - p);
    s += `<line class="chart-grid${p === 0 ? ' baseline' : ''}" x1="${l}" x2="${w - r}" y1="${y}" y2="${y}"/><text class="chart-axis" x="${l - 8}" y="${y + 3.5}" text-anchor="end">${+(max * p).toFixed(1)}</text>`;
  });
  const slot = iw / Math.max(1, values.length),
    bw = Math.max(3, Math.min(34, slot * 0.58)),
    labelEvery = values.length > 14 ? Math.ceil(values.length / 10) : 1;
  values.forEach((v, i) => {
    const x = l + i * slot + (slot - bw) / 2,
      bh = Math.max(v.value > 0 ? 2 : 0, (ih * v.value) / max),
      y = t + ih - bh,
      rad = Math.min(bw / 2, 5, bh),
      last = i === values.length - 1;
    const d = bh
      ? `M${x},${t + ih} V${y + rad} Q${x},${y} ${x + rad},${y} H${x + bw - rad} Q${x + bw},${y} ${x + bw},${y + rad} V${t + ih} Z`
      : '';
    s += `<g class="bar-group${last ? ' is-latest' : ''}"><title>${esc(v.label)} · ${v.value.toFixed(1)} h</title>${d ? `<path class="bar" d="${d}"/>` : ''}${values.length <= 14 && v.value > 0 ? `<text class="bar-value" x="${x + bw / 2}" y="${y - 6}" text-anchor="middle">${v.value.toFixed(1)}</text>` : ''}<text class="chart-axis" x="${x + bw / 2}" y="${h - 8}" text-anchor="middle">${i % labelEvery ? '' : esc(v.label)}</text></g>`;
  });
  return s + '</svg>';
}
function chartLine(values, { w = 640, h = 200 } = {}) {
  const l = 30,
    r = 10,
    b = 24,
    t = 14,
    ih = h - t - b,
    iw = w - l - r,
    min = -5,
    max = 5;
  const px = i => l + (values.length < 2 ? iw / 2 : (i / (values.length - 1)) * iw),
    py = v => t + ((max - Math.max(min, Math.min(max, v))) / (max - min)) * ih;
  let s = `<svg class="chart chart-line" viewBox="0 0 ${w} ${h}" role="img" aria-label="Mood trend">`;
  [5, 0, -5].forEach(v => {
    s += `<line class="chart-grid${v === 0 ? ' baseline' : ''}" x1="${l}" x2="${w - r}" y1="${py(v)}" y2="${py(v)}"/><text class="chart-axis" x="${l - 8}" y="${py(v) + 3.5}" text-anchor="end">${v > 0 ? '+' + v : v}</text>`;
  });
  const pts = values.map((v, i) => `${px(i)},${py(v.value)}`).join(' ');
  const labelEvery = values.length > Math.floor(w / 80) ? Math.ceil(values.length / Math.floor(w / 80)) : 1;
  return (
    s +
    (values.length > 1
      ? `<polygon class="line-area" points="${px(0)},${py(0)} ${pts} ${px(values.length - 1)},${py(0)}"/><polyline class="line" points="${pts}"/>`
      : '') +
    values
      .map(
        (v, i) =>
          `<circle class="line-dot" cx="${px(i)}" cy="${py(v.value)}" r="3.5"><title>${esc(v.label)} · ${v.value > 0 ? '+' : ''}${v.value}</title></circle><text class="chart-axis" x="${px(i)}" y="${h - 6}" text-anchor="middle">${i % labelEvery ? '' : esc(v.label)}</text>`,
      )
      .join('') +
    '</svg>'
  );
}
const periods = ['This Week', 'Last 7 Days', 'Last 30 Days', 'This Month', 'Custom Range', 'All Time'];
function viewDays() {
  if (selectedPeriod === 'Custom Range') rangeBounds();
  return Analysis.periodDays(Core, state, selectedPeriod);
}
function periodSelect() {
  return `<select id="period-select">${periods.map(p => `<option ${p === selectedPeriod ? 'selected' : ''}>${p}</option>`).join('')}</select>`;
}
function rankRows(values, empty = 'Nothing logged in this period.', limit = Infinity) {
  if (!values.length) return `<div class="panel-empty">${empty}</div>`;
  const max = Math.max(1, ...values.map(v => v.value)),
    total = values.reduce((n, v) => n + v.value, 0) || 1;
  const shown = values.slice(0, limit),
    more = values.length - shown.length;
  return `<div class="rank-list">${shown.map(v => `<div class="rank-row" title="${esc(v.label)} · ${v.value.toFixed(1)} h · ${Math.round((v.value / total) * 100)}%"><span class="swatch" style="background:${uiColor(v.color)}"></span><span class="rank-label">${esc(v.label)}</span><strong>${v.value.toFixed(1)}<small>h</small></strong><i class="rank-bar"><b style="width:${Math.max(1.5, (v.value / max) * 100)}%;background:${uiColor(v.color)}"></b></i></div>`).join('')}${more > 0 ? `<div class="rank-more">and ${more} more</div>` : ''}</div>`;
}
function groupGoalRows(counts, days) {
  const rows = Analysis.groupGoalProgress(state.categories, state.goals, counts, days.length);
  if (!rows.length) return `<div class="panel-empty">Set weekly targets for activity groups in Settings.</div>`;
  return `<div class="goal-list">${rows
    .map(row => {
      const pct = row.targetHours ? row.actualHours / row.targetHours : 0,
        color = groupColor(row.group);
      return `<div class="goal-row ${pct >= 1 ? 'is-met' : ''}"><div class="goal-head"><span class="goal-name">${esc(row.group)}</span><span class="goal-figures"><strong>${row.actualHours.toFixed(1)}</strong> of ${row.targetHours.toFixed(1)} h</span></div><div class="goal-track" role="meter" aria-valuemin="0" aria-valuemax="${row.targetHours.toFixed(1)}" aria-valuenow="${row.actualHours.toFixed(1)}" aria-label="${esc(row.group)} goal"><b style="width:${Math.min(100, pct * 100)}%;--goal-color:${color}"></b></div><span class="goal-pct">${Math.round(pct * 100)}%</span></div>`;
    })
    .join('')}</div>`;
}
function ringGauge(fraction, label) {
  const r = 22,
    c = 2 * Math.PI * r,
    f = Math.max(0, Math.min(1, fraction || 0));
  return `<svg class="ring" viewBox="0 0 56 56" role="img" aria-label="${esc(label)}"><circle class="ring-track" cx="28" cy="28" r="${r}"/><circle class="ring-fill" cx="28" cy="28" r="${r}" stroke-dasharray="${(c * f).toFixed(2)} ${c.toFixed(2)}" transform="rotate(-90 28 28)"/></svg>`;
}
function overviewDek(report) {
  // One plain-language sentence about the period, measured against waking time
  // only: sleep is excluded from the total, the productive share and the
  // "biggest block", because it would otherwise dominate every summary.
  // Same definition as the Analysis module: exactly the "Sleep" group.
  const sleepNames = new Set(state.categories.filter(c => c.group === 'Sleep').map(c => c.name));
  const sleepHours = report.sleepHours || 0;
  const awake = Math.max(0, report.hours - sleepHours),
    logged = report.loggedDays.length,
    days = report.days.length;
  if (!logged || !awake)
    return "<p class='overview-dek'>No waking time has been tracked in this window yet. Select a cell on the Timeline and type an activity code to begin.</p>";
  const fmt = v => (Math.round(v * 10) / 10).toFixed(1).replace(/\.0$/, '');
  const perDay = awake / logged;
  const share = Math.round(Math.min(1, report.productiveHours / awake) * 100);
  const top = (report.activities || []).find(a => !sleepNames.has(a.label));
  let text =
    logged === 1
      ? 'On your one logged day you tracked <strong>' + fmt(awake) + ' waking hours</strong>'
      : 'Across ' +
        logged +
        ' logged days you tracked <strong>' +
        fmt(awake) +
        ' waking hours</strong>, about ' +
        fmt(perDay) +
        ' hours a day';
  text += share > 0 ? ", and <span class='dek-accent'>" + share + '%</span> of that time was productive.' : '.';
  if (top) text += ' Your biggest block was <strong>' + esc(top.label) + '</strong>, at ' + fmt(top.value) + ' hours.';
  if (days > logged && logged / days < 0.5)
    text +=
      " <span class='dek-note'>" +
      (days - logged) +
      ' of the ' +
      days +
      ' days in this period have nothing logged.</span>';
  return "<p class='overview-dek'>" + text + '</p>';
}
// Time per activity group for each day, for the stacked daily chart.
function groupDefaultColor(group) {
  return hexColor(
    state.categories.find(c => c.group === group && c.code !== 'X' && c.active)?.color ||
      state.categories.find(c => c.group === group)?.color,
    '#8e8e93',
  );
}
function groupColor(group) {
  const own = state.preferences.groupColors?.[group];
  if (own) return uiColor(own);
  return (
    uiColor(
      state.categories.find(c => c.group === group && c.code !== 'X' && c.active)?.color ||
        state.categories.find(c => c.group === group)?.color,
    ) || '#8e8e93'
  );
}
function dayGroupHours(days) {
  const groupOf = new Map(state.categories.map(c => [c.code, c.group]));
  return Core.realizedDays(days).map(d => {
    const by = new Map();
    for (const v of d.slots) {
      if (!v || v === 'X') continue;
      const g = groupOf.get(v) || 'Other';
      by.set(g, (by.get(g) || 0) + 0.5);
    }
    return { date: d.date, by, total: [...by.values()].reduce((n, h) => n + h, 0) };
  });
}
// Stacked bars, one per day, split by activity group. Hovering shows the breakdown.
function stackedDays(perDay, order) {
  if (!perDay.some(d => d.total > 0)) return '<div class="panel-empty">No activity logged in this period.</div>';
  // Long ranges: one bar per week (or month) showing the average day, so it always fits.
  if (perDay.length > 70) {
    const byMonth = perDay.length > 400,
      buckets = new Map();
    for (const d of perDay) {
      const dt = dateObj(d.date),
        key = byMonth
          ? d.date.slice(0, 7)
          : (() => {
              // Weeks start on the day Settings says (audit 2026-12-01, C-05).
              const m = new Date(dt);
              m.setDate(m.getDate() - weekdayOffset(m));
              return localDateKey(m);
            })();
      if (!buckets.has(key)) buckets.set(key, { date: byMonth ? key + '-01' : key, n: 0, by: new Map(), total: 0 });
      const b = buckets.get(key);
      b.n++;
      b.total += d.total;
      for (const [g, h] of d.by) b.by.set(g, (b.by.get(g) || 0) + h);
    }
    const avg = [...buckets.values()].map(b => ({
      date: b.date,
      total: b.total / b.n,
      by: new Map([...b.by].map(([g, h]) => [g, h / b.n])),
      bucket: byMonth ? 'month' : 'week',
    }));
    perDay = avg;
  }
  const max = Math.max(24, ...perDay.map(d => d.total)),
    n = perDay.length,
    wide = n <= 14;
  const bucket = perDay[0]?.bucket;
  const label = d =>
    dateObj(d).toLocaleDateString(
      undefined,
      bucket === 'month'
        ? { month: 'short', year: '2-digit' }
        : n <= 7
          ? { weekday: 'short' }
          : { month: 'short', day: 'numeric' },
    );
  const every = n <= 14 ? 1 : Math.ceil(n / 10);
  const bars = perDay
    .map((d, i) => {
      const segs = order
        .filter(g => d.by.get(g))
        .map(
          g =>
            '<i style="height:' + ((d.by.get(g) / max) * 100).toFixed(2) + '%;background:' + groupColor(g) + '"></i>',
        )
        .join('');
      const tip = [
        (bucket ? (bucket === 'month' ? 'Month of ' : 'Week of ') : '') +
          dateLabel(d.date) +
          ' · ' +
          d.total.toFixed(1) +
          ' h' +
          (bucket ? ' a day' : ''),
        ...order.filter(g => d.by.get(g)).map(g => g + ' ' + d.by.get(g).toFixed(1) + ' h'),
      ].join('\n');
      return (
        '<div class="ovd-col' +
        (d.date === localDateKey() ? ' today' : '') +
        '" title="' +
        esc(tip) +
        '"><div class="ovd-stack">' +
        segs +
        '</div><span class="ovd-x">' +
        (i % every === 0 ? esc(label(d.date)) : '') +
        '</span>' +
        (wide && d.total ? '<span class="ovd-v">' + d.total.toFixed(d.total % 1 ? 1 : 0) + '</span>' : '') +
        '</div>'
      );
    })
    .join('');
  const lines = [24, 16, 8]
    .filter(h => h <= max)
    .map(h => '<i style="bottom:' + ((h / max) * 100).toFixed(2) + '%"><span>' + h + 'h</span></i>')
    .join('');
  return (
    '<div class="ovd"><div class="ovd-grid">' +
    lines +
    '</div><div class="ovd-bars' +
    (wide ? ' wide' : '') +
    '">' +
    bars +
    '</div></div>'
  );
}
// One friendly card instead of a page of zeros.
// Once, after 2.4: clear the backlog of old recovery points the new 30-day rule allows.
async function oneTimeBackupCleanup() {
  try {
    if (localStorage.getItem('chrono.cleanup.2.4') || !window.desktop?.recoveryCleanup) return;
    localStorage.setItem('chrono.cleanup.2.4', '1');
  } catch {
    return;
  }
  try {
    const r = await window.desktop.recoveryCleanup();
    if (r.removed) toast('Cleared ' + r.removed + ' old recovery point' + (r.removed === 1 ? '' : 's'));
  } catch {}
}
function emptyPageCard(title, text, action = '') {
  return (
    '<section class="empty-card"><div class="empty-card-art">' +
    icon('clock', 30) +
    '</div><h2>' +
    title +
    '</h2><p>' +
    text +
    '</p>' +
    action +
    '</section>'
  );
}
function renderDashboardV3() {
  // "Only days tagged …" (Day tags, 1.2.1): those days, and nothing left out of them.
  const onlyTag = window.ChronoDayTags?.viewTag?.() || null;
  const report = Analysis.dashboard(
    Core,
    onlyTag ? viewDays().filter(d => Core.dayTagIds(state, d).includes(onlyTag)) : viewDays(),
    state.categories,
    state.goals,
    state.preferences.accent,
    undefined,
    onlyTag ? new Set() : Core.excludedDates(state),
    onlyTag ? new Set() : Core.excludedDates(state, 'goals'),
  );
  const {
    days,
    hours,
    loggedDays,
    completeDays,
    coverage,
    focus,
    sleepHoursPerLoggedDay,
    averageMood,
    averageEnergy,
    moodEntries,
    activities,
    groups,
    moodPoints,
  } = report;
  const sleep = report.sleepHours || 0,
    awake = hours - sleep,
    focusShare = focus && awake > 0 ? Math.min(1, focus.hours / awake) : 0;
  const range = days.length ? dateLabel(days[0].date) + ' – ' + dateLabel(days.at(-1).date) : '';
  const spanDays = days.length ? Math.round((dateObj(days.at(-1).date) - dateObj(days[0].date)) / 86400000) + 1 : 0,
    missingDates = Math.max(0, spanDays - days.length);
  if (!hours)
    return (
      '<div class="page page-overview"><header class="page-head"><div><h1><span class="page-icon" style="--tint:var(--t-green)">' +
      icon('grid', 18) +
      '</span>Overview</h1><div class="page-sub">' +
      esc(range) +
      esc(window.ChronoDayTags?.note(report.excludedDays) || '') +
      '</div></div><div class="toolbar">' +
      periodSelect() +
      (window.ChronoDayTags?.viewSelect?.() || '') +
      '</div></header>' +
      emptyPageCard(
        'Nothing logged in this period',
        'Choose a longer period above, or log some time on the Timeline and it shows up here.',
        '<button class="button primary" data-go-view="tracker">Open the Timeline</button>',
      ) +
      '</div>'
    );
  const perDay = dayGroupHours(days),
    order = groups.map(g => g.label);
  const gcol = g => groupColor(g.label);
  // Hero: the total, one bar of where the time went (by group), and its legend.
  const total = groups.reduce((n, g) => n + g.value, 0) || 1;
  const heroBar = groups.length
    ? '<div class="ovh-bar">' +
      groups
        .map(
          g =>
            '<i style="flex:' +
            g.value +
            ';background:' +
            gcol(g) +
            '" title="' +
            esc(g.label) +
            ' · ' +
            g.value.toFixed(1) +
            ' h · ' +
            Math.round((g.value / total) * 100) +
            '%"></i>',
        )
        .join('') +
      '</div><div class="ovh-legend">' +
      groups
        .slice(0, 6)
        .map(
          g =>
            '<span><i style="background:' +
            gcol(g) +
            '"></i>' +
            esc(g.label) +
            '<b>' +
            Math.round((g.value / total) * 100) +
            '%</b></span>',
        )
        .join('') +
      '</div>'
    : '<div class="ovh-bar empty"></div>';
  const hero =
    '<section class="ovh"><div class="ov-label">Tracked</div><div class="ovh-value">' +
    hours.toFixed(1) +
    '<span>h</span></div><div class="ov-foot">' +
    loggedDays.length +
    ' logged day' +
    (loggedDays.length === 1 ? '' : 's') +
    ' · ' +
    (hours / (loggedDays.length || 1)).toFixed(1) +
    ' h a day</div>' +
    heroBar +
    '</section>';
  const ring = (label, frac, value, unit, foot) =>
    '<div class="ov-card ov-ring"><div class="ov-ring-g">' +
    ringGauge(frac, label) +
    '<span class="ov-ring-v">' +
    Math.round(frac * 100) +
    '<small>%</small></span></div><div><div class="ov-label">' +
    label +
    '</div><div class="ov-value">' +
    value +
    '<span class="ov-unit">' +
    unit +
    '</span></div><div class="ov-foot">' +
    foot +
    '</div></div></div>';
  // A tiny line of the last days (null = no data) under a stat.
  const spark = values => {
    const v = values.map((x, i) => [i, x]).filter(p => p[1] !== null);
    if (v.length < 3) return '';
    const lo = Math.min(...v.map(p => p[1])),
      hi = Math.max(...v.map(p => p[1])),
      span = hi - lo || 1,
      w = 100 / Math.max(1, values.length - 1),
      pts = v.map(([i, x]) => (i * w).toFixed(1) + ',' + (21 - ((x - lo) / span) * 18).toFixed(1)).join(' ');
    return (
      '<svg class="ov-spark" viewBox="0 0 100 24" preserveAspectRatio="none" aria-hidden="true"><polygon class="ov-spark-area" points="' +
      (v[0][0] * w).toFixed(1) +
      ',24 ' +
      pts +
      ' ' +
      (v.at(-1)[0] * w).toFixed(1) +
      ',24' +
      '"/><polyline points="' +
      pts +
      '"/></svg>'
    );
  };
  const lastDays = Core.realizedDays(days).slice(-14);
  const small = (label, value, unit, foot, line = '') =>
    '<div class="ov-card"><div class="ov-label">' +
    label +
    '</div><div class="ov-value">' +
    value +
    (unit ? '<span class="ov-unit">' + unit + '</span>' : '') +
    '</div>' +
    line +
    '<div class="ov-foot">' +
    foot +
    '</div></div>';
  const cards =
    ring(
      'Coverage',
      coverage / 100,
      completeDays,
      completeDays === 1 ? 'day' : 'days',
      'complete of ' + days.length + (missingDates ? ' · ' + missingDates + ' missing' : ''),
    ) +
    ring(focus ? esc(focus.label) : 'Productive', focusShare, (focus?.hours || 0).toFixed(1), 'h', 'of waking time') +
    small(
      'Sleep',
      sleepHoursPerLoggedDay.toFixed(1),
      'h',
      'a night on average',
      spark(
        lastDays.map(d => {
          const h =
            d.slots.filter(
              v =>
                v && (state.categories.find(c => c.code === v)?.group === 'Sleep' || /sleep/i.test(cat(v)?.name || '')),
            ).length / 2;
          return h || null;
        }),
      ),
    ) +
    small(
      'Mood',
      averageMood === null ? '—' : signalText(Number(averageMood.toFixed(1))),
      '',
      moodEntries
        ? 'Energy ' +
            (averageEnergy === null ? '—' : signalText(Number(averageEnergy.toFixed(1)))) +
            ' · ' +
            moodEntries +
            ' check-in' +
            (moodEntries === 1 ? '' : 's')
        : 'No check-ins yet',
      spark(lastDays.map(d => (typeof d.mood === 'number' ? d.mood : null))),
    );
  // Highlights: the days with the most and least time in the focus group (productive
  // time, or the biggest waking group), and where most waking time went.
  const prodCodes = new Set(focus ? focus.codes : []);
  const sleepCodes = new Set(
    state.categories.filter(c => c.group === 'Sleep' || /sleep/i.test(c.name)).map(c => c.code),
  );
  const prodDays = Core.realizedDays(days)
    .filter(d => d.slots.some(v => v && v !== 'X'))
    .map(d => ({ date: d.date, h: d.slots.filter(v => prodCodes.has(v)).length / 2 }));
  const most = prodDays.reduce((m, d) => (!m || d.h > m.h ? d : m), null),
    least = prodDays.reduce((m, d) => (!m || d.h < m.h ? d : m), null),
    // One day is never both; with no spread (every day equal) there is no "least".
    hasLeast = least && most && least.date !== most.date && least.h < most.h;
  const focusTitle = (word, label) =>
    focus?.productive ? word + ' productive day' : word + ' time on ' + esc(label || '');
  const focusUnit = focus?.productive ? ' h productive' : ' h';
  const awakeTop = activities.find(x => !sleepCodes.has(x.code) && !/sleep/i.test(x.label));
  const weekday = d => esc(dateObj(d).toLocaleDateString(undefined, { weekday: 'long' }));
  const hl = (label, value, sub) =>
    '<div class="ovl-item"><div class="ov-label">' +
    label +
    '</div><div class="ovl-value">' +
    value +
    '</div><div class="ov-foot">' +
    sub +
    '</div></div>';
  const hasMost = focus && most && most.h > 0;
  const highlights =
    prodDays.length && focus
      ? '<section class="panel ovl"><div class="panel-head"><h2>Highlights</h2></div><div class="ovl-grid">' +
        hl(
          focusTitle('Most', focus.label),
          hasMost ? weekday(most.date) : '—',
          hasMost ? dateLabel(most.date) + ' · ' + most.h.toFixed(1) + focusUnit : '',
        ) +
        hl(
          focusTitle('Least', focus.label),
          hasLeast ? weekday(least.date) : '—',
          hasLeast ? dateLabel(least.date) + ' · ' + least.h.toFixed(1) + focusUnit : '',
        ) +
        hl(
          'Top waking activity',
          awakeTop
            ? '<span class="swatch" style="background:' + uiColor(awakeTop.color) + '"></span>' + esc(awakeTop.label)
            : '—',
          awakeTop
            ? awakeTop.value.toFixed(1) +
                ' h · ' +
                Math.round((awakeTop.value / (awake || 1)) * 100) +
                '% of waking time'
            : '',
        ) +
        '</div></section>'
      : '';
  const moodPanel = moodPoints.length
    ? '<section class="panel"><div class="panel-head"><h2>Mood trend</h2><span class="panel-meta">' +
      moodEntries +
      ' check-in' +
      (moodEntries === 1 ? '' : 's') +
      '</span></div><div class="chart-wrap small-chart">' +
      chartLine(
        moodPoints.map(point => ({ label: dateLabel(point.date), value: point.value })),
        { w: 340, h: 210 },
      ) +
      '</div></section>'
    : '';
  return (
    '<div class="page page-overview"><header class="page-head"><div><h1><span class="page-icon" style="--tint:var(--t-green)">' +
    icon('grid', 18) +
    '</span>Overview</h1><div class="page-sub">' +
    esc(range) +
    esc(window.ChronoDayTags?.note(report.excludedDays) || '') +
    '</div></div><div class="toolbar">' +
    periodSelect() +
    (window.ChronoDayTags?.viewSelect?.() || '') +
    '<button class="button" id="export-btn">Export…</button></div></header>' +
    overviewDek(report) +
    '<div class="ov-top">' +
    hero +
    '<div class="ov-cards">' +
    cards +
    '</div></div>' +
    '<div class="grid overview-main"><section class="panel"><div class="panel-head"><h2>Every day</h2><span class="panel-meta">hours by group</span></div><div class="ov-chart">' +
    stackedDays(perDay, order) +
    '</div></section><section class="panel"><div class="panel-head"><h2>Time allocation</h2><span class="panel-meta">by group</span></div>' +
    rankRows(groups) +
    '</section></div>' +
    highlights +
    '<div class="grid overview-lower' +
    (moodPanel ? '' : ' two') +
    '"><section class="panel"><div class="panel-head"><h2>Top activities</h2></div>' +
    rankRows(activities, undefined, 8) +
    '</section><section class="panel"><div class="panel-head"><h2>Goals</h2><span class="panel-meta">scaled to ' +
    days.length +
    ' day' +
    (days.length === 1 ? '' : 's') +
    '</span></div>' +
    groupGoalRows(report.goalCounts, report.goalDays) +
    activityGoalRows(report.goalCounts, report.goalDays) +
    '</section>' +
    moodPanel +
    '</div></div>'
  );
}
// The hover tooltip for a cell, built when the pointer reaches it (see bindCellTitles)
// rather than written into every cell's markup.
function cellTitle(day, i) {
  const v = day.slots[i],
    secondary = day.secondarySlots?.[i] ?? null,
    c = cat(v),
    secondaryCategory = cat(secondary),
    split = v && v !== 'X' && Core.validSecondary(v, secondary),
    description = split
      ? `${c?.name || v} and ${secondaryCategory?.name || secondary} (simultaneous)`
      : c?.name || (v === 'X' ? 'Not tracked' : 'Unlogged');
  return `${slotLabels[i]} · ${description}${Core.withAt(day, i) ? ` · with ${withName(Core.withAt(day, i))}` : ''}${day.planned?.[i] ? ' · Pre-planned' : ''}${day.notes[i] ? ' · Note' : ''}`;
}
function cellV3(day, row, i) {
  const v = day.slots[i],
    secondary = day.secondarySlots?.[i] ?? null,
    c = cat(v),
    secondaryCategory = cat(secondary),
    filled = v && v !== 'X',
    split = filled && Core.validSecondary(v, secondary),
    note = day.notes[i],
    planned = Core.isFuturePlanned(day, i),
    run = split ? splitRun(day, i) : null,
    codes = cellCodes(day, i, run),
    style = splitStyle(run);
  return `<div role="gridcell" tabindex="-1"${style ? ` style="${style}"` : ''} class="slot${run && run.length > 1 ? ' split-run' : ''}${i % 2 === 0 ? ' hour-start' : ''}${i % 12 === 0 ? ' quarter-start' : ''}${runClasses(day, i)}${v === 'X' ? ' slot-x' : ''}${filled ? ' filled' : ''}${split ? ' split' : ''}${note ? ' has-note' : ''}${planned ? ' preplanned' : ''}${cellColorClasses(c, secondaryCategory, filled, split)}" data-key="${day.date}|${i}" data-slot="${i}">${codes}</div>`;
}
const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];
function timeAxisLabel(i) {
  if (i % 4) return '';
  const h = i / 2;
  if (Core.uses24h()) return String(h).padStart(2, '0');
  return h === 0 ? '12 AM' : h === 12 ? 'Noon' : String(h % 12);
}
function gridRowsHTML(days, monthDividers = true, previousMonth = null) {
  const today = localDateKey(),
    eventsByDate = new Map();
  for (const e of state.events || []) eventsByDate.set(e.date, [...(eventsByDate.get(e.date) || []), e]);
  let lastMonth = previousMonth;
  return days
    .map(d => {
      const dayEvents = eventsByDate.get(d.date),
        eventAttrs = dayEvents
          ? ` style="--ev-color:${EVENT_KINDS[dayEvents[0].kind].color}" data-events="${esc(dayEvents.map(e => e.title).join(' · '))}"`
          : '';
      const date = dateObj(d.date),
        monthKey = d.date.slice(0, 7);
      let divider = '';
      if (monthDividers && monthKey !== lastMonth)
        divider = `<div class="month-divider" data-month="${monthKey}" aria-hidden="true"><span>${MONTH_NAMES[date.getMonth()]} <em>${date.getFullYear()}</em></span></div>`;
      lastMonth = monthKey;
      const weekday = date.getDay(),
        weekend = weekday === 0 || weekday === 6;
      return `${divider}<div role="row" data-grid-date="${d.date}" class="grid-row${d.date === today ? ' today' : ''}${weekend ? ' weekend' : ''}${weekday === 1 ? ' week-start' : ''}${date.getDate() % 2 ? '' : ' alt'}${dayEvents ? ' has-event' : ''}"${eventAttrs}><div role="rowheader" class="day" aria-label="${esc(FORMAT.long.format(date))}">${FORMAT.weekday.format(date)}</div><div class="date" aria-hidden="true" title="${esc(FORMAT.long.format(date))}${dayEvents ? esc(dayEvents.map(e => `\n${EVENT_KINDS[e.kind].label}: ${e.title}`).join('')) : ''}"><span>${date.getDate()}</span></div>${d.slots.map((_, i) => cellV3(d, 0, i)).join('')}<div class="mood"><button class="mood-trigger" data-mood-date="${d.date}" title="${moodTitle(d)}" aria-label="Set mood and energy for ${d.date}">${moodGlyph(d)}</button></div></div>`;
    })
    .join('');
}
// Hours per activity for a set of days, as a strip under the Month and Range grids.
function totalsStripHTML(days, label) {
  const counts = new Map();
  for (const d of Core.realizedDays(days))
    for (const v of d.slots) if (v && v !== 'X') counts.set(v, (counts.get(v) || 0) + 0.5);
  const rows = [...counts.entries()].sort((x, y) => y[1] - x[1]);
  if (!rows.length) return '';
  if (state.preferences.totalsStrip === false)
    return (
      '<button type="button" class="ts-collapsed" data-ts-toggle title="Show the hours per activity">' +
      icon('chevronRight', 12) +
      'Show ' +
      esc(label) +
      ' totals</button>'
    );
  const total = rows.reduce((n, r) => n + r[1], 0),
    col = code => uiColor(cat(code)?.color) || '#8e8e93',
    name = code => esc(cat(code)?.name || code);
  const bar = rows
    .map(
      ([code, h]) =>
        '<i style="flex:' +
        h +
        ';background:' +
        col(code) +
        '" title="' +
        name(code) +
        ' · ' +
        h.toFixed(1) +
        ' h · ' +
        Math.round((h / total) * 100) +
        '%"></i>',
    )
    .join('');
  const chips = rows
    .slice(0, 8)
    .map(
      ([code, h]) =>
        '<span class="ts-chip"><i style="background:' +
        col(code) +
        '"></i>' +
        name(code) +
        '<b>' +
        h.toFixed(h % 1 ? 1 : 0) +
        ' h</b></span>',
    )
    .join('');
  return (
    '<div class="totals-strip" aria-label="' +
    esc(label) +
    ' totals"><div class="ts-head"><strong>' +
    esc(label) +
    '</strong><span>' +
    total.toFixed(1) +
    ' h tracked' +
    (rows.length > 8 ? ' · ' + rows.length + ' activities' : '') +
    '</span><button type="button" class="ts-hide" data-ts-toggle title="Hide the totals">Hide</button></div><div class="ts-bar">' +
    bar +
    '</div><div class="ts-chips">' +
    chips +
    '</div></div>'
  );
}
document.addEventListener('click', e => {
  const go = e.target.closest?.('[data-go-view]');
  if (go) switchView(go.dataset.goView);
});
document.addEventListener('click', e => {
  if (e.target.closest?.('[data-ts-toggle]'))
    setPreference('totalsStrip', state.preferences.totalsStrip === false, { rerender: true });
});
const deskNotesMarkup = new WeakMap();
function refreshDeskNotes() {
  const strip = $('#desk-notes');
  if (!strip) return;
  strip.hidden = window.ChronoDesk.layout !== '31';
  if (strip.hidden) return;
  const days = visibleGridDays(),
    today = localDateKey(),
    selectedDate = (paintedActiveKey || [...selection][0])?.split('|')[0],
    day = days.find(d => d.date === selectedDate) || days.findLast(d => d.date <= today) || days[0];
  if (!day) {
    strip.hidden = true;
    return;
  }
  const hours = Core.realizedHours([day]);
  const notes = notesForDay(day).map(({ note, start, end, code }) => {
    const category = cat(code),
      color = category && code !== 'X' ? uiColor(category.color) : 'var(--label-3)';
    return `<button type="button" class="desk-note" data-desk-note="${day.date}|${start}|${end}" style="--note-color:${color}" title="${esc(note)}"><span><time>${esc(Core.clockText(start * 30, { short: true }))}</time> ${esc(category?.name || 'Unlogged')}</span><strong>${esc(note)}</strong></button>`;
  });
  const markup = `<div class="desk-notes-date"><strong>${esc(dateObj(day.date).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }))}</strong><span>${hours.toLocaleString()} h logged</span></div><div class="desk-note-list">${notes.join('') || '<span>No notes for this day</span>'}</div>`;
  if (deskNotesMarkup.get(strip) === markup) return;
  strip.dataset.date = day.date;
  strip.innerHTML = markup;
  deskNotesMarkup.set(strip, markup);
}
window.addEventListener('chrono:desk-layout', refreshDeskNotes);
window.addEventListener('chrono:edited', refreshDeskNotes);
document.addEventListener('click', async event => {
  const note = event.target.closest?.('[data-desk-note]');
  if (!note) return;
  const [date, start, end] = note.dataset.deskNote.split('|');
  if (await selectSlots(date, Number(start), Number(end))) openNoteEditor('cell');
});
function gridV3(days, { leading = '', monthDividers = true, earlierDays = 0, laterDays = 0, footer = '' } = {}) {
  footer = '<section id="desk-notes" class="desk-notes" aria-label="Day notes" hidden></section>' + footer;
  const rows = gridRowsHTML(days, monthDividers);
  const timeHeads = slotHeads()
    .map(
      (l, i) =>
        `<div class="time-head${i % 4 === 0 ? ' labeled' : ''}${i % 12 === 0 ? ' quarter' : ''}" title="${l}"><span>${timeAxisLabel(i)}</span></div>`,
    )
    .join('');
  return `<div class="tracker-layout"><section class="tracker-panel"><div class="tracker-toolbar"><div class="toolbar-leading">${leading}</div><div class="toolbar-group"><button class="button" id="jump-today" title="Scroll to today">Today</button><div class="segmented icon-segmented history-controls"><button id="undo-edit" title="Undo (${shortcutLabel('Mod+Z')})" aria-label="Undo" ${editHistory.undo.length ? '' : 'disabled'}>${icon('undo')}</button><button id="redo-edit" title="Redo (${shortcutLabel(isMac ? 'Shift+Mod+Z' : 'Mod+Y')})" aria-label="Redo" ${editHistory.redo.length ? '' : 'disabled'}>${icon('redo')}</button></div>${state.preferences.autoFit === false ? `<label class="tl-zoom" title="Timeline zoom"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8h4"/></svg><input type="range" id="grid-zoom" min="20" max="150" step="2" value="${state.preferences.timelineZoom}" aria-label="Timeline zoom"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8h10M8 3v10"/></svg><span class="zoom-value">${state.preferences.timelineZoom}%</span></label>` : ''}</div><div class="toolbar-spacer"></div><div id="selection-summary" class="selection-summary" aria-live="polite"></div></div><div class="tracker-scroll" id="tracker-scroll"><div class="time-grid" role="grid" aria-label="Half-hour timeline"><div class="grid-head" role="row"><div class="day-head" aria-label="Weekday"></div><div class="date-head" aria-label="Date"></div>${timeHeads}<div class="mood-head" title="Mood and energy"><span>Mood</span></div></div><div class="grid-body">${earlierDays ? `<div class="load-earlier" id="load-earlier"><button type="button" class="load-more" id="show-earlier">${moreDaysLabel(earlierDays, 'earlier')}</button></div>` : ''}${rows}${laterDays ? `<div class="load-later" id="load-later"><button type="button" class="load-more" id="show-later">${moreDaysLabel(laterDays, 'more')}</button></div>` : ''}</div></div></div>${footer}</section><div class="rail-resizer" id="rail-resizer" role="separator" aria-orientation="vertical" aria-label="Resize activities pane"></div><aside class="activity-rail" aria-label="Activities"><div class="rail-head"><div class="rail-title">Activities<button type="button" class="rail-close" data-rail-close title="Hide Activities" aria-label="Hide Activities"><svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="m4 4 8 8M12 4l-8 8"/></svg></button></div><label class="search-field">${icon('search', 14)}<input class="activity-search" id="rail-search" type="search" placeholder="Search" aria-label="Search activities"></label></div><div class="activity-list" id="rail-list">${groupedActivities()}</div><div class="rail-foot">Select time, then click an activity or type its code. Right-click for more.</div></aside></div>${picker()}`;
}
// Every day up to the latest one (or today): the Notes page lists notes from all of them.
function allTimelineDays() {
  const latest = Core.latestDate(state),
    today = localDateKey(),
    last = today > latest && state.days.some(d => d.date === today) ? today : latest;
  return state.days.filter(d => d.date <= last);
}
// Settings › Timeline › Start date: the Timeline begins there (null = the first day).
const timelineStart = () => {
  const v = state?.preferences?.timelineStart;
  return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null;
};
// The Timeline runs 40 days past today, so there is always room to plan ahead: on Nov 21 it
// just reaches Dec 31. Days already planned further out still show.
const TIMELINE_AHEAD = 40;
function trackerDays() {
  const start = timelineStart(),
    ahead = addDaysKey(localDateKey(), TIMELINE_AHEAD);
  ensureDaysThrough(ahead);
  const latest = Core.latestDate(state),
    last = latest > ahead ? latest : ahead;
  return state.days.filter(d => d.date <= last && (!start || d.date >= start));
}
function renderTrackerV3() {
  const days = trackerDays(),
    hours = Core.realizedHours(days);
  // Planned future days must not push today out of the first paint: always include
  // the month before today, plus everything after it.
  const todayAt = days.findIndex(d => d.date >= localDateKey());
  if (todayAt >= 0) timelineWindow = Math.max(timelineWindow, days.length - todayAt + TIMELINE_INITIAL - 1);
  const shown = days.slice(-timelineWindow),
    earlierDays = days.length - shown.length;
  return gridV3(shown, {
    earlierDays,
    leading: `<div class="toolbar-title"><h1>Timeline</h1><span class="toolbar-meta">${(Math.round(hours * 2) / 2).toLocaleString()} hours logged</span></div>`,
  });
}
// "Oct 1 – 20", "Sep 28 – Oct 20", with the year only when it isn't this year.
function rangePillLabel(start, end) {
  if (!start || !end) return 'Choose dates';
  const a = new Date(`${start}T12:00:00`),
    b = new Date(`${end}T12:00:00`),
    thisYear = new Date().getFullYear();
  const fmt = (d, opts) => d.toLocaleDateString(undefined, opts);
  const yearA = a.getFullYear() !== thisYear || a.getFullYear() !== b.getFullYear(),
    yearB = b.getFullYear() !== thisYear;
  if (start === end) return fmt(a, { month: 'short', day: 'numeric', ...(yearA ? { year: 'numeric' } : {}) });
  const left = fmt(a, { month: 'short', day: 'numeric', ...(yearA ? { year: 'numeric' } : {}) });
  const right =
    a.getMonth() === b.getMonth() && a.getFullYear() === b.getFullYear()
      ? fmt(b, { day: 'numeric', ...(yearB ? { year: 'numeric' } : {}) })
      : fmt(b, { month: 'short', day: 'numeric', ...(yearB ? { year: 'numeric' } : {}) });
  return `${left} – ${right}`;
}
const RANGE_PRESETS = [
  ['next-2m', 'Next 2 months'],
  ['next-3m', 'Next 3 months'],
  ['next-6m', 'Next 6 months'],
  ['last-2m', 'Last 2 months'],
  ['last-6m', 'Last 6 months'],
];
// The dates Range shows. Presets are relative to today, so "Next 2 months" always starts
// today. They are copied into the custom range too, which Overview's Custom Range reads.
function rangeBounds() {
  const p = state.preferences,
    today = localDateKey(),
    match = /^(next|last)-(\d+)m$/.exec(p.rangePreset || '');
  if (!match) return { start: p.customRangeStart, end: p.customRangeEnd };
  const months = Number(match[2]),
    bounds =
      match[1] === 'next'
        ? { start: today, end: addDaysKey(addMonthsKey(today, months), -1) }
        : { start: addDaysKey(addMonthsKey(today, -months), 1), end: today };
  p.customRangeStart = bounds.start;
  p.customRangeEnd = bounds.end;
  return bounds;
}
function moreDaysLabel(count, direction) {
  return direction === 'earlier'
    ? `Show ${count} earlier day${count === 1 ? '' : 's'}`
    : `Show ${count} more day${count === 1 ? '' : 's'}`;
}
// Range opens at today (or the start of the range) and paints a few weeks; the rest of
// the range loads as you scroll down, and anything before today loads as you scroll up.
const RANGE_AHEAD = 28,
  RANGE_BEHIND = 7;
let rangeWindowState = null;
function rangeSlice(all, key) {
  if (rangeWindowState?.key !== key) {
    const today = localDateKey(),
      at = all.findIndex(d => d.date >= today),
      anchor = at < 0 ? Math.max(0, all.length - RANGE_AHEAD) : at;
    const to = Math.min(all.length, anchor + RANGE_AHEAD);
    // Near the end of a range (Last 2 months), fill the screen with the days before today.
    const from = Math.max(
      0,
      Math.min(all[anchor]?.date === today ? anchor - RANGE_BEHIND : anchor, to - RANGE_AHEAD - RANGE_BEHIND),
    );
    rangeWindowState = { key, from: all[from]?.date, to: all[to - 1]?.date };
  }
  let from = all.findIndex(d => d.date >= rangeWindowState.from),
    to = all.findIndex(d => d.date > rangeWindowState.to);
  if (from < 0) from = 0;
  if (to < 0) to = all.length;
  return { from, to };
}
function rangeAllDays() {
  const { start, end } = rangeBounds();
  ensureDaysThrough(end);
  return Core.rangeDays(state, start, end);
}
function rangePresetLabel() {
  return RANGE_PRESETS.find(([id]) => id === state.preferences.rangePreset)?.[1] || null;
}
function renderRangeV3() {
  const { start, end } = rangeBounds(),
    days = rangeAllDays(),
    preset = state.preferences.rangePreset,
    today = localDateKey(),
    maxDate = addMonthsKey(today, 12);
  // Up to today, as the footer counts (final audit 2026-12-05, DT-07).
  const label = rangePresetLabel() || rangePillLabel(start, end),
    hours = Core.realizedHours(days.filter(d => d.date <= today));
  const controls = `<div class="toolbar-title"><h1>Range</h1></div><div class="range-controls"><button type="button" class="range-pill" id="range-pill" aria-haspopup="dialog" aria-expanded="false" title="Change the dates">${esc(label)}<svg viewBox="0 0 12 12" aria-hidden="true"><path d="m3 4.5 3 3 3-3"/></svg></button><span class="toolbar-meta">${rangePresetLabel() ? `${rangePillLabel(start, end)} · ` : ''}${(Math.round(hours * 2) / 2).toLocaleString()} h logged</span><div class="range-pop" id="range-pop" role="dialog" aria-label="Range dates" hidden><div class="range-presets">${RANGE_PRESETS.map(([id, text]) => `<button type="button" data-range-preset="${id}" aria-pressed="${preset === id}">${text}</button>`).join('')}</div><div class="range-custom"><div class="range-custom-label">Custom</div><input id="range-start" type="hidden" value="${esc(start)}"><input id="range-end" type="hidden" value="${esc(end)}"><div class="rp" id="range-picker" data-min="${state.days[0]?.date || ''}" data-max="${maxDate}"></div></div></div></div>`;
  if (!days.length)
    return `<div class="tracker-layout"><section class="tracker-panel"><div class="tracker-toolbar"><div class="toolbar-leading">${controls}</div></div><div class="empty-state"><div class="empty-glyph">${icon('clock', 28)}</div><strong>No days in this range</strong><span>Choose a start date on or before the end date, up to a year from today.</span></div></section></div>`;
  const { from, to } = rangeSlice(days, `${start}:${end}`);
  return gridV3(days.slice(from, to), {
    leading: controls,
    earlierDays: from,
    laterDays: days.length - to,
    footer: totalsStripHTML(
      days.filter(d => d.date <= localDateKey()),
      rangePresetLabel() || rangePillLabel(start, end),
    ),
  });
}
function monthKeyOf(year, month) {
  return `${year}-${String(month + 1).padStart(2, '0')}`;
}
function stepMonth(delta) {
  let y = selectedYear,
    m = selectedMonth + delta;
  if (m < 0) {
    m = 11;
    y--;
  } else if (m > 11) {
    m = 0;
    y++;
  }
  return state.days.some(d => d.date.startsWith(monthKeyOf(y, m))) ? { y, m } : null;
}
function renderMonthlyV3() {
  const key = monthKeyOf(selectedYear, selectedMonth),
    days = state.days.filter(d => d.date.startsWith(key)),
    hours = Core.realizedHours(days);
  return gridV3(days, {
    monthDividers: false,
    footer: totalsStripHTML(days, MONTH_NAMES[selectedMonth] + ' ' + selectedYear),
    leading: `<div class="toolbar-title"><h1>${MONTH_NAMES[selectedMonth]} <span class="title-year">${selectedYear}</span></h1></div><div class="segmented icon-segmented month-stepper"><button data-month-step="-1" aria-label="Previous month" ${stepMonth(-1) ? '' : 'disabled'}>${icon('chevronLeft')}</button><button data-month-step="1" aria-label="Next month" ${stepMonth(1) ? '' : 'disabled'}>${icon('chevronRight')}</button></div><span class="toolbar-meta">${hours.toFixed(hours % 1 ? 1 : 0)} hours logged</span>`,
  });
}
function insightRow(row) {
  const cells = Analysis.insightCells(row, analysisMode)
    .map((cell, index) => {
      const has = row.values[index] > 0;
      return `<div class="heat-cell heat-value${has ? ' has-value' : ''}${index % 2 === 0 ? ' hour-start' : ''}${cell.strength >= 55 ? ' strong' : ''}" title="${slotLabels[index]} · ${(row.values[index] / 2).toFixed(1)} h${has ? ` · ${cell.label}` : ''}" style="--heat-color:${uiColor(row.category.color)};--heat-strength:${has ? Math.max(14, cell.strength) : 0}%">${has ? `<span>${cell.label}</span>` : ''}</div>`;
    })
    .join('');
  // Second-activity time is not part of a row (it counts under the main activity), so it
  // is only mentioned in the tooltip.
  const c = row.category,
    base = c.with ? cat(c.code)?.name || c.code : c.name,
    also = row.secondaryTotal
      ? ` · also ${(row.secondaryTotal / 2).toFixed(1)} h as a second activity, counted under the main one`
      : '';
  return `<div class="heat-cell heat-label${c.with ? ' is-with' : ''}" title="${esc(c.name)} · ${(row.total / 2).toFixed(1)} h${esc(also)}"><span class="swatch" style="background:${uiColor(c.color)}"></span><span class="heat-activity"><span>${esc(base)}${c.with ? `<em class="heat-with"> with ${esc(c.withName || withName(c.with))}</em>` : ''}</span><small>${(row.total / 2).toFixed(1)} h</small></span></div>${cells}`;
}
// Insights › The year: one square per day for the last 53 weeks, shaded by tracked
// hours (or by one activity). Click a day to open it on the Timeline.
let yearActivity = '';
function yearHeatmapHTML() {
  const today = dateObj(localDateKey()),
    startsMonday = state.preferences.weekStartsOn !== 'sunday';
  const end = new Date(today),
    start = new Date(today);
  start.setDate(start.getDate() - 7 * 52);
  start.setDate(start.getDate() - weekdayOffset(start));
  const from = localDateKey(start),
    to = localDateKey(end);
  const byDate = new Map(
    Core.realizedDays(state.days.filter(d => d.date >= from && d.date <= to)).map(d => [d.date, d]),
  );
  const valueOf = d => (d ? d.slots.filter(v => (yearActivity ? v === yearActivity : v && v !== 'X')).length / 2 : 0);
  const cells = [];
  let max = 0;
  for (const x = new Date(start); x <= end; x.setDate(x.getDate() + 1)) {
    const key = localDateKey(x),
      v = valueOf(byDate.get(key));
    max = Math.max(max, v);
    cells.push({
      key,
      v,
      month: x.getDate() <= 7 && x.getDay() === (startsMonday ? 1 : 0) ? MONTH_NAMES[x.getMonth()].slice(0, 3) : '',
    });
  }
  const color = yearActivity ? uiColor(cat(yearActivity)?.color) : 'var(--t-blue)';
  const total = cells.reduce((n, c) => n + c.v, 0),
    active = cells.filter(c => c.v > 0).length;
  const level = v => (v <= 0 ? 0 : Math.min(4, Math.ceil((v / (max || 1)) * 4)));
  const what = yearActivity ? ' of ' + esc(cat(yearActivity)?.name || yearActivity) : ' tracked';
  const weeks = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  const months = weeks.map(w => '<span>' + (w[0].month || '') + '</span>').join('');
  const grid = weeks
    .map(
      w =>
        '<div class="yh-week">' +
        w
          .map(
            c =>
              '<button class="yh-day l' +
              level(c.v) +
              '" data-year-day="' +
              c.key +
              '" title="' +
              esc(dateLabel(c.key)) +
              ' · ' +
              c.v.toFixed(1) +
              ' h' +
              what +
              '" aria-label="' +
              esc(dateLabel(c.key)) +
              ', ' +
              c.v.toFixed(1) +
              ' hours"></button>',
          )
          .join('') +
        '</div>',
    )
    .join('');
  const options = state.categories
    .filter(c => c.active && c.code !== 'X')
    .map(
      c =>
        '<option value="' +
        esc(c.code) +
        '"' +
        (c.code === yearActivity ? ' selected' : '') +
        '>' +
        esc(c.name) +
        '</option>',
    )
    .join('');
  return (
    '<section class="panel year-panel" style="--yh:' +
    color +
    '"><div class="panel-head"><h2>The year</h2><span class="panel-meta">' +
    total.toFixed(0) +
    ' h on ' +
    active +
    ' day' +
    (active === 1 ? '' : 's') +
    '</span><select id="year-activity" aria-label="Activity to show"><option value="">All tracked time</option>' +
    options +
    '</select></div>' +
    '<div class="yh"><div class="yh-months">' +
    months +
    '</div><div class="yh-grid">' +
    grid +
    '</div><div class="yh-key">Less<i class="yh-day l0"></i><i class="yh-day l1"></i><i class="yh-day l2"></i><i class="yh-day l3"></i><i class="yh-day l4"></i>More</div></div></section>'
  );
}
document.addEventListener('change', e => {
  if (e.target.id === 'year-activity') {
    yearActivity = e.target.value;
    render();
  }
});
// The year opens on its latest weeks (today), not the oldest, when it is wider than its panel.
window.addEventListener('chrono:rendered', () => {
  for (const el of document.querySelectorAll('.year-panel .yh')) el.scrollLeft = el.scrollWidth;
});
document.addEventListener('click', e => {
  const d = e.target.closest?.('[data-year-day]');
  if (!d) return;
  switchView('tracker');
  requestAnimationFrame(() =>
    document.querySelector('[data-grid-date="' + d.dataset.yearDay + '"]')?.scrollIntoView({ block: 'center' }),
  );
});
function renderAnalysisV3() {
  const period = viewDays(),
    report = Analysis.insights(Core, period, state.categories),
    { days, rows, hours, combinations, concurrentHours } = report;
  const range = period.length ? `${dateLabel(period[0].date)} – ${dateLabel(period.at(-1).date)}` : 'No dates';
  const modeButtons = `<div class="segmented"><button data-mode="PERCENT" class="${analysisMode === 'PERCENT' ? 'active' : ''}">Percent</button><button data-mode="HOURS" class="${analysisMode === 'HOURS' ? 'active' : ''}">Hours</button></div>`;
  const heatHeader = slotHeads()
    .map(
      (label, index) =>
        `<div class="heat-cell heat-time${index % 2 === 0 ? ' hour-start' : ''}" title="${label}">${index % 4 ? '' : timeAxisLabel(index)}</div>`,
    )
    .join('');
  const heatmap = rows.length
    ? `<div class="heat-scroll" tabindex="0" role="region" aria-label="Activity timing heatmap; scroll horizontally for the full day"><div class="heatmap"><div class="heat-cell heat-label heat-corner">Activity</div>${heatHeader}${rows.map(insightRow).join('')}</div></div>`
    : `<div class="empty-state"><div class="empty-glyph">${icon('clock', 28)}</div><strong>No tracked activity in this period</strong><span>Choose another period, or log time on the Timeline.</span></div>`;
  const pairRows =
    combinations
      .slice(0, 8)
      .map(pair => {
        const a = cat(pair.first),
          b = cat(pair.second);
        return `<div class="combination-row"><span class="dual-swatch" style="--first:${uiColor(a?.color) || '#888'};--second:${uiColor(b?.color) || '#888'}"></span><span>${esc(a?.name || pair.first)} <em>+</em> ${esc(b?.name || pair.second)}</span><strong>${pair.hours.toFixed(1)}<small>h</small></strong></div>`;
      })
      .join('') || `<div class="panel-empty">No simultaneous activities in this period.</div>`;
  const summary = (value, label) => `<div class="summary-item"><strong>${value}</strong><span>${label}</span></div>`;
  return `<div class="page page-wide"><header class="page-head"><div><h1><span class="page-icon" style="--tint:var(--t-indigo)">${icon('chart', 18)}</span>Insights</h1><div class="page-sub">${esc(range)}</div></div><div class="toolbar">${periodSelect()}${modeButtons}</div></header><div class="insights-summary">${summary(days.length, `logged day${days.length === 1 ? '' : 's'}`)}${summary(hours.toFixed(1) + '<small>h</small>', 'tracked')}${concurrentHours > 0 ? summary(concurrentHours.toFixed(1) + '<small>h</small>', 'overlapping') : ''}</div>${rows.length ? `<section class="panel insights-surface"><div class="panel-head"><h2>When activities happen</h2><span class="panel-meta">${analysisMode === 'PERCENT' ? 'Share of each activity’s time falling in each half-hour' : 'Hours at each half-hour across the period'} · color is relative within each row</span></div>${heatmap}</section>` : ''}${rows.length ? '' : '<p class="insights-empty-note">Nothing logged in this period — here is your year instead.</p>'}${combinations.length ? `<section class="panel combinations-panel"><div class="panel-head"><h2>Activity combinations</h2><span class="panel-meta">second activities · their time counts under the main one</span></div>${pairRows}</section>` : ''}${yearHeatmapHTML()}</div>`;
}
// Settings pages live in settings-view.js.
let trackerCache = null;
const trackerCacheKey = () =>
  `${saveVersion}|${localDateKey()}|${timelineWindow}|${document.documentElement.dataset.theme}|${state.preferences.showCodes}|${state.preferences.layoutProfile}`;
// Add-on scripts run fn after every page render (replaces page-wide DOM observers).
function onRendered(fn) {
  window.addEventListener('chrono:rendered', () => {
    try {
      fn();
    } catch (e) {
      console.warn(e);
    }
  });
}
// Time axis labels sit every 2 hours. When the cells are too narrow (small window,
// large text), the labels that would run into their neighbour are hidden: first the
// one after each wide "12 AM"/"Noon"/"6" label, then all but every 6 hours.
function fitTimeAxis() {
  for (const head of document.querySelectorAll('.grid-head')) {
    const cells = [...head.querySelectorAll('.time-head')];
    const labeled = cells.filter(c => c.classList.contains('labeled'));
    if (labeled.length < 2) continue;
    cells.forEach(c => c.classList.remove('axis-hide'));
    const pitch = labeled[1].getBoundingClientRect().left - labeled[0].getBoundingClientRect().left;
    if (pitch <= 0) continue;
    const width = c => c.querySelector('span')?.getBoundingClientRect().width || 0;
    const wide = Math.max(...labeled.filter(c => c.classList.contains('quarter')).map(width), 0);
    const narrow = Math.max(...labeled.filter(c => !c.classList.contains('quarter')).map(width), 0);
    const gap = 4,
      allButQuarters = narrow + gap > pitch || wide + gap > pitch * 2;
    cells.forEach((c, i) => {
      if (!c.classList.contains('labeled') || c.classList.contains('quarter')) return;
      if (allButQuarters || (wide + gap > pitch && i % 12 === 4)) c.classList.add('axis-hide');
    });
  }
}
onRendered(fitTimeAxis);
onRendered(showHistoryNotice);
{
  let axisFrame = 0;
  window.addEventListener('resize', () => {
    cancelAnimationFrame(axisFrame);
    axisFrame = requestAnimationFrame(fitTimeAxis);
  });
}
function render() {
  // The time format may have come with a load, a sync or a restore (Settings › General).
  if (slotLabels[0] !== Core.clockText(0)) refreshSlotLabels();
  const app = $('#app');
  if (app.dataset.view === 'tracker' && currentView !== 'tracker' && state) {
    paintSelection(); // clears the painted selection from the cells being kept
    const kept = document.createDocumentFragment();
    while (app.firstChild) kept.appendChild(app.firstChild);
    trackerCache = { kept, index: slotElementIndex, key: trackerCacheKey(), state };
  }
  closeQuickEntry();
  closeCellContextMenu();
  hoveredCell = null;
  fillState = null;
  delete document.body.dataset.filling;
  document.querySelector('#fill-handle')?.remove();
  paintedSelection = new Set();
  paintedBoundary = new Map();
  paintedActiveKey = null;
  selectionUICount = null;
  const views = {
    tracker: renderTrackerV3,
    range: renderRangeV3,
    events: renderEventsV3,
    notes: renderNotesV3,
    review: renderReviewV3,
    dashboard: renderDashboardV3,
    monthly: renderMonthlyV3,
    analysis: renderAnalysisV3,
    settings: renderSettingsV3,
  };
  const reuse =
    currentView === 'tracker' && trackerCache && trackerCache.state === state && trackerCache.key === trackerCacheKey();
  if (reuse) {
    app.replaceChildren(trackerCache.kept);
    slotElementIndex = trackerCache.index;
    visibleGridDaysCache = null;
  } else {
    app.innerHTML = (views[currentView] || renderTrackerV3)();
    slotElementIndex = new Map();
    for (const cell of document.querySelectorAll('#app .slot'))
      slotElementIndex.set(cell.getAttribute('data-key'), cell);
  }
  if (currentView === 'tracker') trackerCache = null;
  app.dataset.view = currentView;
  applyPreferences();
  $$('.nav-button').forEach(b => {
    const on = b.dataset.view === currentView;
    b.classList.toggle('active', on);
    if (on) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  });
  if (!reuse) bindV3();
  restoreViewScroll();
  paintSelection();
  updateSelectionUI();
  window.dispatchEvent(new CustomEvent('chrono:rendered', { detail: { view: currentView } }));
}
function bindAssign(container = document) {
  const restoreFocus = () => {
    if ($('#floating-picker')?.classList.contains('hidden'))
      cellByKey([...selection][0])?.focus({ preventScroll: true });
  };
  container.querySelectorAll('[data-assign]').forEach(
    button =>
      (button.onclick = event => {
        event.stopPropagation();
        const fromPicker = Boolean(button.closest('#floating-picker'));
        if (fromPicker && pickerPurpose === 'secondary') assignSecondary(button.dataset.assign);
        else assignSelection(button.dataset.assign, fromPicker && assignmentMode === 'planned');
        if (fromPicker) restoreFocus();
      }),
  );
  container.querySelectorAll('[data-combination-primary]').forEach(
    button =>
      (button.onclick = event => {
        event.stopPropagation();
        applyCombination(
          button.dataset.combinationPrimary,
          button.dataset.combinationSecondary,
          assignmentMode === 'planned',
        );
        restoreFocus();
      }),
  );
}
function bindV3() {
  bindRailResize();
  if (currentView === 'settings') loadRecoveryPanel();
  if (currentView === 'events') bindEvents();
  if (currentView === 'notes') bindNotes();
  if (currentView === 'review') bindReview();
  $$('.nav-button').forEach(
    b =>
      (b.onclick = () => {
        if (b.dataset.view === currentView) return;
        switchView(b.dataset.view);
      }),
  );
  $('#period-select')?.addEventListener('change', e => {
    selectedPeriod = e.target.value;
    state.preferences.overviewPeriod = selectedPeriod;
    resetSelection();
    save();
    render();
  });
  $('#month-select')?.addEventListener('change', e => {
    selectedMonth = Number(e.target.value);
    resetSelection();
    render();
  });
  $$('[data-month-step]').forEach(
    b =>
      (b.onclick = () => {
        const next = stepMonth(Number(b.dataset.monthStep));
        if (!next) return;
        selectedYear = next.y;
        selectedMonth = next.m;
        resetSelection();
        render();
      }),
  );
  const scrollKey = scrollMemoryKey(),
    scrollView = $('#tracker-scroll');
  scrollView?.addEventListener(
    'scroll',
    () => {
      viewScroll.set(scrollKey, { top: scrollView.scrollTop, left: scrollView.scrollLeft });
      renderFillHandle();
    },
    { passive: true },
  );
  $('#selection-summary')?.addEventListener('click', e => {
    if (e.target.closest('#clear-selection')) clearSelection();
  });
  bindSettingsControls();
  $('#show-earlier')?.addEventListener('click', showEarlierDays);
  $('#show-later')?.addEventListener('click', showLaterDays);
  armEarlierObserver();
  armLaterObserver();
  $$('[data-mode]').forEach(
    b =>
      (b.onclick = () => {
        analysisMode = b.dataset.mode;
        resetSelection();
        render();
      }),
  );
  const grid = $('.time-grid');
  if (grid) {
    grid.ondblclick = e => {
      const cell = e.target.closest('.slot') || document.elementFromPoint(e.clientX, e.clientY)?.closest('.slot');
      if (!cell) return;
      e.preventDefault();
      finishDrag();
      selection = new Set([cell.dataset.key]);
      activePoint = pointForCell(cell);
      selectionBounds = { anchor: activePoint, current: activePoint };
      paintSelection();
      updateSelectionUI();
      openNoteEditor();
    };
    grid.oncontextmenu = e => {
      const cell = e.target.closest('.slot');
      if (cell) openCellContextMenu(e, cell);
    };
    grid.onpointerdown = e => {
      const cell = e.target.closest('.slot');
      if (!cell || e.button !== 0) return;
      e.preventDefault();
      cell.focus({ preventScroll: true });
      closeQuickEntry();
      closeCellContextMenu();
      closeNoteEditor();
      closeMoodEditor();
      const point = pointForCell(cell);
      activePoint = point;
      dragState = {
        anchor: point,
        current: null,
        moved: false,
        days: visibleGridDays(),
        base: new Set(),
        pointerId: e.pointerId,
      };
      try {
        grid.setPointerCapture(e.pointerId);
      } catch {}
      updateRectangle(cell);
    };
  }
  if (!window.__chronoEditorPointerBound) {
    window.__chronoEditorPointerBound = true;
    let pointerFrame = 0,
      lastPointerX = 0,
      lastPointerY = 0;
    const applyPointerTarget = () => {
      pointerFrame = 0;
      if (editorState.mode === 'resizing-rail' || (!dragState && !fillState)) return;
      const cell = document.elementFromPoint(lastPointerX, lastPointerY)?.closest('.slot') || null;
      if (fillState) {
        if (cell) beginFillAt(cell);
        return;
      }
      if (dragState && cell) updateRectangle(cell);
    };
    const cancelPointerFrame = () => {
      if (pointerFrame) {
        cancelAnimationFrame(pointerFrame);
        pointerFrame = 0;
      }
    };
    const flushPointerFrame = e => {
      if (!pointerFrame) return;
      if (e) {
        lastPointerX = e.clientX;
        lastPointerY = e.clientY;
      }
      cancelPointerFrame();
      applyPointerTarget();
    };
    document.addEventListener(
      'pointermove',
      e => {
        if (
          editorState.mode === 'resizing-rail' ||
          (editorState.pointerId !== null && e.pointerId !== editorState.pointerId) ||
          (!dragState && !fillState)
        )
          return;
        lastPointerX = e.clientX;
        lastPointerY = e.clientY;
        if (!pointerFrame) pointerFrame = requestAnimationFrame(applyPointerTarget);
      },
      true,
    );
    document.addEventListener(
      'pointerup',
      e => {
        if (
          editorState.mode === 'resizing-rail' ||
          (editorState.pointerId !== null && e.pointerId !== editorState.pointerId)
        )
          return;
        flushPointerFrame(e);
        if (finishFill()) return;
        finishDrag();
      },
      true,
    );
    document.addEventListener(
      'pointercancel',
      e => {
        if (
          editorState.mode === 'resizing-rail' ||
          (editorState.pointerId !== null && e.pointerId !== editorState.pointerId)
        )
          return;
        cancelPointerFrame();
        if (fillState) {
          const source = fillState.source;
          fillState = null;
          delete document.body.dataset.filling;
          selectionBounds = { anchor: source.anchor, current: source.current };
          selection = new Set(Core.rectangleKeys(visibleGridDays(), source.anchor, source.current));
          paintSelection();
          updateSelectionUI();
        }
        finishDrag();
      },
      true,
    );
    window.addEventListener('blur', () => {
      if (editorState.mode === 'resizing-rail') return;
      cancelPointerFrame();
      if (fillState) finishFill();
      finishDrag();
    });
  }
  bindAssign();
  $('#undo-edit')?.addEventListener('click', undoEdit);
  $('#grid-zoom')?.addEventListener('input', e => {
    state.preferences.timelineZoom = Number(e.target.value);
    applyPreferences();
    lastFit = '';
    fitCells();
    $('.zoom-value').forEach(el => (el.textContent = `${e.target.value}%`));
  });
  $('#grid-zoom')?.addEventListener('change', () => save());
  $('#redo-edit')?.addEventListener('click', redoEdit);
  $('#tray-clear')?.addEventListener('click', clearSelected);
  $('#tray-note')?.addEventListener('click', openNoteEditor);
  $('#clear-selection')?.addEventListener('click', clearSelection);
  $('#tray-more')?.addEventListener('click', () => {
    const cell = $('.slot.selected');
    if (cell) openPicker(cell);
  });
  // Rail search: arrows move through the matches and Enter assigns the highlighted one.
  const railSearch = $('#rail-search'),
    railList = $('#rail-list');
  if (railSearch && railList && window.ChronoAutocomplete) {
    const nav = window.ChronoAutocomplete.listNav({
      input: railSearch,
      list: railList,
      option: '[data-assign],[data-combination-primary]',
      clicks: false,
      keepFocus: false,
      onPick: el => el.click(),
      onEscape: () => {
        if (railSearch.value) {
          railSearch.value = '';
          railList.innerHTML = groupedActivities('', false);
          bindAssign(railList);
        } else railSearch.blur();
      },
    });
    railSearch.addEventListener('input', () => {
      railList.innerHTML = groupedActivities(railSearch.value, false);
      bindAssign(railList);
      if (railSearch.value.trim()) nav.reset();
      else nav.setActive(null);
    });
    railSearch.addEventListener('blur', () => nav.setActive(null));
  }
  bindMoodButtons();
  // Scrolling closes the mood popover, but only scrolls the person makes (wheel, touch,
  // the scrollbar, keys); the Timeline's own scroll to today just after launch closed a
  // popover opened in that moment (audit 2026-11-24, A-11).
  const trackerScroll = $('#tracker-scroll');
  if (trackerScroll) {
    let userScrollAt = 0;
    const byUser = () => (userScrollAt = Date.now());
    for (const type of ['wheel', 'touchmove', 'keydown'])
      trackerScroll.addEventListener(type, byUser, { passive: true });
    trackerScroll.addEventListener('pointerdown', event => event.target === trackerScroll && byUser(), {
      passive: true,
    });
    trackerScroll.addEventListener(
      'scroll',
      () => {
        if (Date.now() - userScrollAt < 1000) closeMoodEditor();
      },
      { passive: true },
    );
  }
  $('#jump-latest')?.addEventListener('click', () => {
    $('#tracker-scroll').scrollTop = $('#tracker-scroll').scrollHeight;
  });
  $('#jump-today')?.addEventListener('click', () => scrollToToday('smooth'));
  const applyRange = () => {
    const start = $('#range-start')?.value,
      end = $('#range-end')?.value;
    if (!start || !end || document.querySelector('#chrono-dialog')) return;
    if (start > end) return alertDialog('Check the dates', 'Choose a start date on or before the end date.');
    if (
      state.preferences.rangePreset === 'custom' &&
      start === state.preferences.customRangeStart &&
      end === state.preferences.customRangeEnd
    )
      return;
    state.preferences.rangePreset = 'custom';
    state.preferences.customRangeStart = start;
    state.preferences.customRangeEnd = end;
    state.preferences.overviewPeriod = 'Custom Range';
    selectedPeriod = 'Custom Range';
    rangeWindowState = null;
    save();
    resetSelection();
    render();
  };
  $('#range-start')?.addEventListener('change', applyRange);
  $('#range-end')?.addEventListener('change', applyRange);
  const rangePop = $('#range-pop'),
    rangePill = $('#range-pill');
  if (rangePop && rangePill) {
    const setPop = open => {
      rangePop.hidden = !open;
      rangePill.setAttribute('aria-expanded', String(open));
      rangePill.classList.toggle('open', open);
      if (open) ($('#range-pop [aria-pressed="true"]') || $('#range-start'))?.focus();
    };
    rangePill.addEventListener('click', () => setPop(rangePop.hidden));
    rangePop.addEventListener('keydown', e => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setPop(false);
        rangePill.focus();
      }
    });
    // One document listener for the life of the page; renders replace the popover.
    if (!window.__rangePopOutside) {
      window.__rangePopOutside = true;
      document.addEventListener(
        'pointerdown',
        e => {
          const pop = $('#range-pop');
          if (pop && !pop.hidden && !e.target.closest('.range-controls')) {
            pop.hidden = true;
            $('#range-pill')?.setAttribute('aria-expanded', 'false');
            $('#range-pill')?.classList.remove('open');
          }
        },
        { capture: true },
      );
    }
    $$('[data-range-preset]').forEach(
      b =>
        (b.onclick = () => {
          if (state.preferences.rangePreset !== b.dataset.rangePreset) {
            state.preferences.rangePreset = b.dataset.rangePreset;
            rangeWindowState = null;
            save();
          }
          resetSelection();
          render();
        }),
    );
  }
  $('#range-home')?.addEventListener('change', e => {
    state.preferences.startView = e.target.checked ? 'range' : 'tracker';
    save();
    if (e.target.checked) requestAnimationFrame(scrollToTodayOrLatest);
    toast(e.target.checked ? 'Custom range set as home' : 'Timeline set as home');
  });
  $('#export-btn')?.addEventListener('click', exportBackup);
  $('#settings-export')?.addEventListener('click', exportBackup);
  $('#settings-import')?.addEventListener('click', restoreBackup);
  if ($('#start-view')) $('#start-view').value = state.preferences.startView;
  $('#settings-zoom')?.addEventListener('input', e => {
    state.preferences.timelineZoom = Number(e.target.value);
    applyPreferences();
    $('.zoom-value').textContent = `${e.target.value}%`;
  });
  $('#settings-zoom')?.addEventListener('change', () => save());
  $('#text-scale')?.addEventListener('input', e => {
    state.preferences.textScale = Number(e.target.value);
    applyPreferences();
    $('.text-scale-value').textContent = `${e.target.value}%`;
  });
  $('#text-scale')?.addEventListener('change', () => save());
  $('#add-category')?.addEventListener('click', () => {
    const editors = $('#category-editors'),
      taken = new Set($$('.category-editor .code-field').map(input => input.value.trim().toLowerCase()));
    let n = 1,
      code = 'custom1';
    while (cat(code) || taken.has(code)) code = `custom${++n}`;
    editors.insertAdjacentHTML('beforeend', newCategoryRow($$('.category-editor').length, code));
    markSettingsDirty();
    const row = editors.lastElementChild,
      field = row.querySelector('.name-field');
    row.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    field.focus();
    field.select();
  });
  $('#category-editors')?.addEventListener('click', e => {
    const button = e.target.closest('[data-remove]');
    if (!button || button.disabled) return;
    const row = button.closest('.category-editor');
    if (row?.dataset.new !== undefined) {
      row.remove();
      markSettingsDirty();
    } else removeCategory(Number(button.dataset.remove));
  });
  $('#save-settings')?.addEventListener('click', saveSettingsV3);
  $('#show-shortcuts')?.addEventListener('click', showShortcuts);
  $('#revert-settings')?.addEventListener('click', () => {
    settingsDirty = false;
    render();
    toast('Changes reverted');
  });
}
let settingsDirty = false,
  settingsFormBound = false;
function markSettingsDirty() {
  settingsDirty = true;
  const bar = $('#settings-save-bar');
  if (bar && bar.hidden) {
    bar.hidden = false;
    bar.classList.add('enter');
  }
}
// Settings › Activities › Shown: applies straight away, like the other switches in Settings.
function setCategoryShown(index, shown) {
  const c = state.categories[index];
  if (!c || c.code === 'X' || c.active === shown) return;
  c.active = shown;
  save();
  toast(shown ? `“${c.name}” is shown in the pickers` : `“${c.name}” is hidden from the pickers`);
}
// Settings › Activities: drag a row by its handle to reorder. Saved rows only; the
// new order is saved at once and carried into any unsaved edits on the page.
function bindCategoryReorder() {
  $('#app').addEventListener('pointerdown', e => {
    const grip = e.target.closest('[data-cat-grip]');
    if (!grip || e.button !== 0) return;
    const row = grip.closest('.category-editor'),
      list = $('#category-editors');
    if (!row || !list) return;
    e.preventDefault();
    // The rows never move in the page while dragging (moving the dragged row used to
    // drop the pointer and leave the list out of step with the saved order). Each row
    // slides with a transform; the order changes once, on release.
    const rows = [...list.querySelectorAll('.category-editor:not([data-new])')];
    const from = rows.indexOf(row);
    if (from < 0) return;
    const scroller = list.closest('.settings-body') || document.scrollingElement;
    const boxes = rows.map(r => {
      const b = r.getBoundingClientRect();
      return { top: b.top, mid: b.top + b.height / 2, height: b.height };
    });
    const pitch = from < rows.length - 1 ? boxes[from + 1].top - boxes[from].top : boxes[from].height;
    const startY = e.clientY,
      startScroll = scroller.scrollTop;
    let moved = false,
      to = from,
      lastY = e.clientY,
      scrollTimer = 0,
      done = false;
    const paint = () => {
      // dy: how far the row has travelled in the list (pointer movement plus scrolling).
      const dy = lastY - startY + (scroller.scrollTop - startScroll),
        y = boxes[from].mid + dy;
      row.style.transform = `translateY(${Math.round(dy)}px)`;
      // The new slot: the furthest row whose original centre the dragged row's centre has passed.
      to = from;
      for (let i = 0; i < from; i++)
        if (y < boxes[i].mid) {
          to = i;
          break;
        }
      if (to === from)
        for (let i = rows.length - 1; i > from; i--)
          if (y > boxes[i].mid) {
            to = i;
            break;
          }
      rows.forEach((r, i) => {
        if (i === from) return;
        const shift = from < to && i > from && i <= to ? -pitch : from > to && i >= to && i < from ? pitch : 0;
        r.style.transform = shift ? `translateY(${shift}px)` : '';
      });
    };
    const autoScroll = () => {
      const sb = scroller.getBoundingClientRect?.() || { top: 0, bottom: innerHeight },
        edge = 48;
      const speed =
        lastY < sb.top + edge
          ? -Math.ceil((sb.top + edge - lastY) / 4)
          : lastY > sb.bottom - edge
            ? Math.ceil((lastY - sb.bottom + edge) / 4)
            : 0;
      if (speed) {
        scroller.scrollTop += speed;
        paint();
      }
      scrollTimer = done ? 0 : requestAnimationFrame(autoScroll);
    };
    const move = ev => {
      if (ev.pointerId !== e.pointerId) return;
      lastY = ev.clientY;
      if (!moved) {
        if (Math.abs(ev.clientY - startY) < 3) return;
        moved = true;
        row.classList.add('is-dragging');
        document.body.classList.add('cat-reordering');
        list.classList.add('is-reordering');
        scrollTimer = requestAnimationFrame(autoScroll);
      }
      paint();
    };
    const up = ev => {
      if (ev && ev.pointerId !== undefined && ev.pointerId !== e.pointerId) return;
      done = true;
      cancelAnimationFrame(scrollTimer);
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', up, true);
      window.removeEventListener('pointercancel', up, true);
      window.removeEventListener('blur', up);
      list.classList.remove('is-reordering');
      rows.forEach(r => {
        r.style.transform = '';
      });
      row.classList.remove('is-dragging');
      document.body.classList.remove('cat-reordering');
      if (!moved || to === from) return;
      // Settings rows are matched to activities by data-category, so the draft is
      // carried across by activity, not by position.
      const draft = captureSettingsDraft();
      const order = rows.map(r => Number(r.dataset.category));
      const [picked] = order.splice(from, 1);
      order.splice(to, 0, picked);
      if (order.some(index => !state.categories[index]) || new Set(order).size !== state.categories.length) {
        render();
        return toast('The activity list changed meanwhile, so the order was not saved');
      }
      state.categories = order.map(index => state.categories[index]);
      save();
      render();
      restoreSettingsDraft(draft, -1, order);
      toast('Activity order saved');
    };
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', up, true);
    window.addEventListener('pointercancel', up, true);
    window.addEventListener('blur', up);
  });
}
// Settings › Activities › Group: the arrow lists every group (a datalist would only
// show the ones matching what is typed). Picking one fills the field.
function bindGroupPicker() {
  const close = () => $('#group-menu')?.remove();
  $('#app').addEventListener('click', e => {
    const button = e.target.closest('[data-group-pick]'),
      field = e.target.closest('.group-field');
    const choice = e.target.closest('[data-group-choice]');
    if (choice) {
      const menu = $('#group-menu'),
        input = menu?._field;
      close();
      if (!input) return;
      if (choice.dataset.groupNew !== undefined) {
        input.value = '';
        input.placeholder = 'New group name';
        input.focus();
      } else {
        input.value = choice.dataset.groupChoice;
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
      }
      return;
    }
    if (!button && !field) {
      if (!e.target.closest('#group-menu')) close();
      return;
    }
    const input = (button || field).closest('.group-cell')?.querySelector('.group-field');
    if (!input) return;
    if ($('#group-menu')?._field === input && button) {
      close();
      return;
    }
    close();
    const groups = [
      ...new Set([
        ...state.categories.filter(c => c.code !== 'X').map(c => c.group),
        ...$$('.category-editor .group-field')
          .map(f => f.value.trim())
          .filter(Boolean),
      ]),
    ].sort((a, b) => a.localeCompare(b));
    const menu = document.createElement('div');
    menu.id = 'group-menu';
    menu.className = 'group-menu';
    menu.setAttribute('role', 'listbox');
    menu.innerHTML =
      groups
        .map(
          g =>
            `<button type="button" role="option" class="group-menu-item${g === input.value.trim() ? ' is-current' : ''}" data-group-choice="${esc(g)}" aria-selected="${g === input.value.trim()}"><span class="group-dot" style="background:${groupColor(g)}"></span>${esc(g)}</button>`,
        )
        .join('') +
      '<div class="group-menu-sep"></div><button type="button" class="group-menu-item" data-group-choice="" data-group-new>New Group…</button>';
    menu._field = input;
    $('#app').appendChild(menu);
    const box = input.getBoundingClientRect(),
      h = menu.offsetHeight;
    menu.style.left = `${Math.round(box.left)}px`;
    menu.style.minWidth = `${Math.round(box.width + 24)}px`;
    menu.style.top = `${Math.round(box.bottom + h + 8 > innerHeight ? Math.max(8, box.top - h - 4) : box.bottom + 4)}px`;
  });
  $('#app').addEventListener('keydown', e => {
    if (e.key === 'Escape' && $('#group-menu')) {
      e.stopPropagation();
      close();
    }
    if (e.key === 'ArrowDown' && e.target.matches('.group-field')) {
      e.preventDefault();
      e.target.closest('.group-cell')?.querySelector('[data-group-pick]')?.click();
      $('#group-menu .group-menu-item')?.focus();
    }
  });
  document.addEventListener('keydown', e => {
    const menu = $('#group-menu');
    if (!menu || !e.target.closest?.('#group-menu')) return;
    if (e.key === 'Escape') {
      menu._field?.focus();
      close();
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const items = [...menu.querySelectorAll('.group-menu-item')],
        at = items.indexOf(e.target);
      items[(at + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
    }
  });
  window.addEventListener('scroll', close, true);
}
function newCategoryRow(index, code) {
  return `<div class="category-editor is-new" data-category="${index}" data-new><span class="cat-grip is-disabled" title="Save the new activity to reorder it" aria-hidden="true"></span><label class="color-well" style="--swatch:#8e8e93" title="Color"><input class="color-field" type="color" data-field="color" value="#8e8e93" aria-label="Color"></label><input class="code-field" type="text" data-field="code" value="${esc(code)}" aria-label="Code"><input class="name-field" type="text" data-field="name" value="New activity" aria-label="Name">${groupCellHTML('Other')}<input class="switch small" type="checkbox" data-field="active" checked aria-label="Show in pickers" title="Show in pickers"><button class="icon-button danger" data-remove="${index}" title="Remove activity" aria-label="Remove new activity">${icon('trash')}</button></div>`;
}
function setPreference(key, value, { rerender = false } = {}) {
  if (key === 'compactNav') {
    window.ChronoDesk.setCompactSidebar(value);
    return;
  }
  state.preferences[key] = value;
  applyPreferences();
  save();
  if (rerender) renderKeepingSettingsDraft();
}
// Unsaved goal/activity edits live only in the form. Re-rendering Settings (an
// appearance change, removing an activity) carries them across instead of discarding them.
function captureSettingsDraft() {
  if (currentView !== 'settings' || !settingsDirty) return null;
  // Each row remembers which activity it edits (data-category), so a draft is never
  // applied to a different activity after a reorder or a removal.
  const fieldsOf = row => ({
    ...Object.fromEntries(
      [...row.querySelectorAll('[data-field]')].map(input => [
        input.dataset.field,
        input.type === 'checkbox' ? input.checked : input.value,
      ]),
    ),
    isNew: row.dataset.new !== undefined,
    src: row.dataset.new !== undefined ? null : Number(row.dataset.category),
  });
  return {
    goals: Object.fromEntries($$('[data-group-goal]').map(input => [input.dataset.groupGoal, input.value])),
    goalPeriods: Object.fromEntries(
      $$('[data-group-goal-period]').map(input => [input.dataset.groupGoalPeriod, input.value]),
    ),
    rows: $$('.category-editor').map(fieldsOf),
  };
}
// removedIndex: the activity removed since the draft was taken. order: the new order
// after a reorder (order[newIndex] = old index).
function restoreSettingsDraft(draft, removedIndex = -1, order = null) {
  if (!draft || currentView !== 'settings') return;
  $$('[data-group-goal]').forEach(input => {
    if (input.dataset.groupGoal in draft.goals) input.value = draft.goals[input.dataset.groupGoal];
  });
  $$('[data-group-goal-period]').forEach(input => {
    if (input.dataset.groupGoalPeriod in (draft.goalPeriods || {}))
      input.value = draft.goalPeriods[input.dataset.groupGoalPeriod];
  });
  const editors = $('#category-editors');
  const apply = (row, fields) => {
    row.querySelectorAll('[data-field]').forEach(input => {
      const value = fields[input.dataset.field];
      if (value === undefined || input.disabled) return;
      if (input.type === 'checkbox') input.checked = value;
      else input.value = value;
    });
    row.querySelector('.color-well')?.style.setProperty('--swatch', row.querySelector('.color-field')?.value || '');
    row.classList.toggle('is-inactive', row.querySelector('[data-field="active"]')?.checked === false);
  };
  const newIndexOf = src =>
    order
      ? order.indexOf(src)
      : removedIndex >= 0
        ? src === removedIndex
          ? -1
          : src > removedIndex
            ? src - 1
            : src
        : src;
  for (const fields of draft.rows.filter(f => !f.isNew)) {
    const index = newIndexOf(fields.src),
      row = index >= 0 ? editors?.querySelector(`.category-editor[data-category="${index}"]:not([data-new])`) : null;
    if (row) apply(row, fields);
  }
  // Rows added but not yet saved exist only in the form; rebuild them after the saved ones.
  for (const fields of draft.rows.filter(f => f.isNew)) {
    if (!editors) break;
    editors.insertAdjacentHTML('beforeend', newCategoryRow($$('.category-editor').length, fields.code || ''));
    apply(editors.lastElementChild, fields);
  }
  markSettingsDirty();
}
function renderKeepingSettingsDraft(removedIndex = -1) {
  const draft = captureSettingsDraft();
  render();
  restoreSettingsDraft(draft, removedIndex);
}
function bindSettingsControls() {
  if (currentView !== 'settings') return;
  loadAccounts();
  loadAbout();
  settingsDirty = false;
  $$('[data-choice]').forEach(group =>
    group.addEventListener('click', e => {
      const button = e.target.closest('[data-choice-value]');
      if (!button) return;
      group.querySelectorAll('[data-choice-value]').forEach(b => {
        const on = b === button;
        b.classList.toggle('active', on);
        b.setAttribute('aria-checked', String(on));
      });
      const value = button.dataset.choiceValue;
      if (group.dataset.choice === 'appearance') setPreference('appearance', value, { rerender: true });
      else if (group.dataset.choice === 'grid-palette') setPreference('gridPalette', value);
      else if (group.dataset.choice === 'nav-icons') setPreference('navIcons', value);
      else if (group.dataset.choice === 'rail-mode') setPreference('activityRailMode', value);
      else if (group.dataset.choice === 'time-format') {
        Core.setTimeFormat(value);
        refreshSlotLabels();
        setPreference('timeFormat', value, { rerender: true });
        window.ChronoGlance?.refresh();
      } else if (group.dataset.choice === 'week-start') {
        setPreference('weekStartsOn', value);
        window.ChronoGlance?.refresh();
      } else if (group.dataset.choice === 'layout-profile') {
        $('#layout-profile').value = value;
        setPreference('layoutProfile', value);
      }
    }),
  );
  const markAccent = hex =>
    $$('.accent-swatch').forEach(s => {
      const on = s.dataset.accent ? s.dataset.accent === hex : !ACCENT_PRESETS.some(([preset]) => preset === hex);
      s.classList.toggle('active', on);
      s.setAttribute?.('aria-pressed', String(on));
    });
  $$('[data-accent]').forEach(
    button =>
      (button.onclick = () => {
        const hex = button.dataset.accent;
        $('#accent').value = hex;
        markAccent(hex);
        setPreference('accent', hex);
      }),
  );
  $('#accent')?.addEventListener('input', e => {
    const hex = e.target.value.toLowerCase();
    e.target.closest('.accent-swatch')?.style.setProperty('--swatch', hex);
    markAccent(hex);
    state.preferences.accent = hex;
    applyPreferences();
  });
  $('#accent')?.addEventListener('change', () => save());
  $('#start-view')?.addEventListener('change', e => setPreference('startView', e.target.value));
  const setTimelineStart = value => {
    timelineWindow = TIMELINE_INITIAL;
    viewScroll.delete('tracker');
    setPreference('timelineStart', value);
    const clear = $('#timeline-start-clear');
    if (clear) clear.disabled = !value;
    toast(value ? `Timeline now starts ${dateLabel(value)}` : 'Timeline starts at your first day');
  };
  $('#timeline-start')?.addEventListener('change', e => {
    const v = e.target.value;
    setTimelineStart(/^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
  });
  $('#timeline-start-clear')?.addEventListener('click', () => {
    $('#timeline-start').value = '';
    setTimelineStart(null);
  });
  $('#compact-nav')?.addEventListener('change', e => setPreference('compactNav', e.target.checked));
  $('#desk-layout')?.addEventListener('change', e => window.ChronoDesk.set(e.target.value));
  // Settings > General > Panels (F-14).
  $$('[data-panel-switch]').forEach(input =>
    input.addEventListener('change', () =>
      setPreference('optionalPanels', {
        ...(state.preferences.optionalPanels || {}),
        [input.dataset.panelSwitch]: input.checked,
      }),
    ),
  );
  $('#quick-log-hotkey')?.addEventListener('change', e => {
    setPreference('quickLogHotkey', e.target.checked);
    window.ChronoQuickLog?.syncHotkey();
  });
  // The nudge has a switch in General and one in Beta, both on the page at once: each
  // keeps the other in step (final audit 2026-12-05, SP-5).
  const setNudge = on => {
    setPreference('gapNudge', on);
    for (const id of ['gap-nudge', 'beta-nudge']) if ($('#' + id)) $('#' + id).checked = on;
    window.ChronoGlance?.refresh();
  };
  $('#gap-nudge')?.addEventListener('change', e => setNudge(e.target.checked));
  const setBeta = (k, v) => {
    state.preferences.beta = { ...(state.preferences.beta || {}), [k]: v };
    save();
    window.ChronoBeta?.refresh();
  };
  [
    ['beta-projects', 'projects'],
    ['beta-plan', 'planActual'],
    ['beta-smart', 'smartFill'],
    ['beta-idle', 'idle'],
  ].forEach(([id, k]) => $('#' + id)?.addEventListener('change', e => setBeta(k, e.target.checked)));
  $('#beta-idle-min')?.addEventListener('change', e => setBeta('idleMinutes', Number(e.target.value)));
  $('#beta-nudge')?.addEventListener('change', e => setNudge(e.target.checked));
  $('#reminder-hours')?.addEventListener('change', e => setPreference('reminderHours', Number(e.target.value)));
  $('#calendar-on-timeline')?.addEventListener('change', e => {
    setPreference('calendarOnTimeline', e.target.checked);
    window.ChronoTimelineEvents?.refresh();
  });
  $('#show-codes')?.addEventListener('change', e => setPreference('showCodes', e.target.checked));
  $('#shade-today')?.addEventListener('change', e => setPreference('shadeToday', e.target.checked));
  // "Shown" on a saved activity applies at once (see the change handler), so it is not a draft edit.
  const dirtyScope =
    '[data-group-goal], [data-group-goal-period], [data-group-color], .category-editor input:not([data-field="active"]), .category-editor[data-new] input';
  if (settingsFormBound) return;
  settingsFormBound = true;
  $('#app').addEventListener('input', e => {
    if (e.target.matches(dirtyScope)) markSettingsDirty();
    if (e.target.matches('.color-field'))
      e.target.closest('.color-well')?.style.setProperty('--swatch', uiColor(e.target.value) || e.target.value);
    if (e.target.matches('[data-group-color]')) {
      e.target.dataset.custom = '1';
      const reset = e.target.closest('.group-color-cell')?.querySelector('[data-group-color-reset]');
      if (reset) reset.disabled = false;
    }
  });
  $('#app').addEventListener('click', e => {
    const reset = e.target.closest('[data-group-color-reset]');
    if (!reset) return;
    const input = reset.closest('.group-color-cell')?.querySelector('[data-group-color]');
    if (!input) return;
    input.value = input.dataset.default;
    input.dataset.custom = '';
    input.closest('.color-well')?.style.setProperty('--swatch', uiColor(input.value) || input.value);
    reset.disabled = true;
    markSettingsDirty();
  });
  $('#app').addEventListener('change', e => {
    if (e.target.matches(dirtyScope)) markSettingsDirty();
    if (e.target.matches('[data-field="active"]')) {
      const row = e.target.closest('.category-editor');
      row?.classList.toggle('is-inactive', !e.target.checked);
      if (row && row.dataset.new === undefined) setCategoryShown(Number(row.dataset.category), e.target.checked);
    }
  });
  bindCategoryReorder();
  bindGroupPicker();
}
async function saveSettingsV3() {
  // A code rename reaches every day, so the older days must be on the page first.
  if (!(await requireFullHistory('renaming an activity'))) return;
  // Each row is matched to the activity it was drawn for (data-category), never by its
  // position on screen: a row that moved without the order being saved must not hand
  // its code to another activity (that swapped whole histories, e.g. Sleep ↔ Golf).
  let old = [],
    draft = [];
  {
    const before = state.categories,
      seen = new Set();
    for (const row of $$('.category-editor')) {
      const isNew = row.dataset.new !== undefined,
        src = isNew ? -1 : Number(row.dataset.category),
        orig = src >= 0 ? before[src] : null;
      if (!isNew && (!orig || seen.has(src))) {
        render();
        return alertDialog(
          'Settings were out of step',
          'The activity list changed while it was open, so nothing was saved. Check your changes and save again.',
        );
      }
      if (!isNew) seen.add(src);
      const get = f => row.querySelector(`[data-field="${f}"]`),
        code = orig?.code === 'X' ? 'X' : Core.normalizeCode(get('code').value.trim());
      old.push(orig ? orig.code : undefined);
      draft.push({
        textColor: '#ffffff',
        notes: '',
        ...(orig || {}),
        code,
        name: get('name').value.trim() || code,
        group: get('group').value.trim() || 'Other',
        color: get('color').value,
        active: get('active').checked,
      });
    }
    if (seen.size !== before.length) {
      render();
      return alertDialog(
        'Settings were out of step',
        'Some activities were missing from the form, so nothing was saved. Check your changes and save again.',
      );
    }
  }
  if (draft.some(c => !c.code))
    return alertDialog(
      'Every activity needs a code',
      'Give each activity a short code, such as 4 or 7b. Nothing was saved.',
    );
  if (new Set(draft.map(c => c.code.toLowerCase())).size !== draft.length)
    return alertDialog(
      'Activity codes must be unique',
      'Two activities share a code. Change one of them, then save again.',
    );
  // Changing an activity that already has logged time changes how those past cells read.
  // Ask first; "Keep past cells" leaves the old activity (hidden) on its history.
  let retarget = null;
  if (window.ChronoActivitySafety) {
    const decision = await window.ChronoActivitySafety.reviewChanges(old, draft);
    if (decision.cancelled) return;
    ({ old, draft } = decision);
    retarget = decision.retarget || null;
  }
  state.preferences.accent = $('#accent').value;
  state.preferences.timelineZoom = Number($('#settings-zoom').value);
  state.preferences.textScale = Number($('#text-scale').value);
  state.preferences.layoutProfile = $('#layout-profile')?.value || state.preferences.layoutProfile;
  state.preferences.startView = $('#start-view').value;
  state.preferences.showCodes = $('#show-codes').checked;
  // A group renamed in this save: every activity that was in it moved to one new name.
  const newGroups = new Set(draft.map(c => c.group)),
    movedTo = new Map();
  draft.forEach((d, i) => {
    const c = old[i] !== undefined ? state.categories.find(x => x.code === old[i]) : null;
    if (!c) return;
    if (!movedTo.has(c.group)) movedTo.set(c.group, new Set());
    movedTo.get(c.group).add(d.group);
  });
  const groupFor = g => {
    const to = movedTo.get(g);
    return !newGroups.has(g) && to?.size === 1 ? [...to][0] : g;
  };
  const groupRenames = new Map([...movedTo.keys()].filter(g => groupFor(g) !== g).map(g => [g, groupFor(g)]));
  if ($$('[data-group-color]').length) {
    // A renamed group keeps its colour.
    state.preferences.groupColors = Object.fromEntries(
      $$('[data-group-color]')
        .filter(i => i.dataset.custom === '1' && /^#[\da-f]{6}$/i.test(i.value))
        .map(i => [groupFor(i.dataset.groupColor), i.value])
        .filter(([g]) => newGroups.has(g)),
    );
  }
  state.goals.groupTargets = $$('[data-group-goal]')
    .map(i => {
      const period = $(`[data-group-goal-period="${CSS.escape(i.dataset.groupGoal)}"]`)?.value || 'week',
        max = { week: 168, month: 744, year: 8784 }[period] || 168,
        hours = Math.max(0, Math.min(max, Number(i.value) || 0));
      // weeklyHours: the weekly share, for older versions (core.js does the same).
      const weeklyHours =
        period === 'week' ? hours : Math.round(((hours * 7) / Core.GOAL_PERIOD_DAYS[period]) * 10) / 10;
      return { group: i.dataset.groupGoal, period, hours, weeklyHours };
    })
    .filter(g => g.hours > 0);
  // Renames apply as one simultaneous mapping, so swapping two codes (4 ↔ 4b) swaps
  // their history instead of merging it.
  const renames = new Map(
    draft.flatMap((c, i) => (old[i] !== undefined && old[i] !== c.code ? [[old[i], c.code]] : [])),
  );
  if (renames.size) {
    const renameCode = code => (code == null ? code : renames.has(code) ? renames.get(code) : code);
    state.days.forEach(d => {
      d.slots = d.slots.map(renameCode);
      d.secondarySlots = Array.from({ length: Core.SLOT_COUNT }, (_, index) =>
        renameCode(d.secondarySlots?.[index] ?? null),
      );
      if (Array.isArray(d.withSlots)) d.withSlots = d.withSlots.map(renameCode);
    });
    state.preferences.recentCombinations = (state.preferences.recentCombinations || []).map(pair => ({
      primary: renameCode(pair.primary),
      secondary: renameCode(pair.secondary),
    }));
    state.preferences.recentActivities = (state.preferences.recentActivities || []).map(renameCode);
    if (state.preferences.lastActivity) state.preferences.lastActivity = renameCode(state.preferences.lastActivity);
    if (state.preferences.lastAssignment)
      state.preferences.lastAssignment = {
        primary: renameCode(state.preferences.lastAssignment.primary),
        secondary: renameCode(state.preferences.lastAssignment.secondary),
      };
    // Undo entries refer to the old codes; replaying them would reintroduce codes that no longer exist.
    editHistory = Core.createEditHistory(100);
  }
  // Rules, goals, limits and plans that name a renamed code or group follow it (a swap
  // used to leave them pointing at the other activity, and goals were dropped).
  if (renames.size || groupRenames.size)
    window.ChronoActivitySafety?.remapReferences(state, renames, { plans: true, groups: groupRenames });
  state.categories = draft;
  // "Keep past cells": the old activity stays (hidden) on its history and the pickers
  // move to the new one.
  if (retarget?.size) {
    const to = code => (code == null ? code : (retarget.get(code) ?? code));
    state.preferences.recentActivities = [...new Set((state.preferences.recentActivities || []).map(to))];
    if (state.preferences.lastActivity) state.preferences.lastActivity = to(state.preferences.lastActivity);
    if (state.preferences.lastAssignment)
      state.preferences.lastAssignment = {
        primary: to(state.preferences.lastAssignment.primary),
        secondary: to(state.preferences.lastAssignment.secondary),
      };
    state.preferences.recentCombinations = (state.preferences.recentCombinations || []).map(pair => ({
      primary: to(pair.primary),
      secondary: to(pair.secondary),
    }));
    // Rules and goals move to the edited activity; past plans stay with the past cells.
    if (window.ChronoActivitySafety?.remapReferences)
      window.ChronoActivitySafety.remapReferences(state, retarget, { plans: false });
    else for (const goal of state.goals.activityTargets || []) goal.code = to(goal.code);
  }
  save();
  render();
  toast(
    retarget?.size ? 'Settings saved. Past cells keep the old activity (hidden in the pickers).' : 'Settings saved',
  );
}
async function removeCategory(i) {
  const c = state.categories[i];
  if (c.code === 'X') return;
  if (!(await requireFullHistory('removing an activity'))) return;
  const primaryUsed = state.days.some(d => d.slots.includes(c.code)),
    secondaryUsed = state.days.some(d => d.secondarySlots?.includes(c.code) || d.withSlots?.includes(c.code));
  if (
    !(await confirmDialog(
      `Remove “${c.name}”?`,
      primaryUsed
        ? 'It is logged as a primary activity. Those cells and their notes will be cleared. You can undo this from a recovery point.'
        : secondaryUsed
          ? 'Its secondary and “with” assignments will be removed.'
          : 'It isn’t used anywhere yet.',
      'Remove',
      true,
    ))
  )
    return;
  state.days.forEach(d => {
    d.slots = d.slots.map((v, index) => {
      if (v !== c.code) return v;
      Core.ensureSecondarySlots(d)[index] = null;
      Core.setWith(d, index, null);
      d.notes[index] = null;
      d.planned[index] = false;
      return null;
    });
    d.secondarySlots = Array.from({ length: Core.SLOT_COUNT }, (_, index) =>
      d.secondarySlots?.[index] === c.code ? null : (d.secondarySlots?.[index] ?? null),
    );
    if (Array.isArray(d.withSlots)) d.withSlots = d.withSlots.map(v => (v === c.code ? null : v));
  });
  state.preferences.recentCombinations = (state.preferences.recentCombinations || []).filter(
    pair => pair.primary !== c.code && pair.secondary !== c.code,
  );
  if (state.preferences.lastAssignment?.primary === c.code || state.preferences.lastAssignment?.secondary === c.code)
    state.preferences.lastAssignment = null;
  state.preferences.recentActivities = (state.preferences.recentActivities || []).filter(code => code !== c.code);
  state.categories.splice(i, 1);
  editHistory = Core.createEditHistory(100);
  save();
  renderKeepingSettingsDraft(i);
}
async function exportBackup() {
  try {
    const r = await Storage.export(state);
    if (!r.canceled) toast('Backup exported');
  } catch (error) {
    await alertDialog(
      'The backup couldn’t be exported',
      'Your tracker was left in place. Try another folder or check available disk space.',
      error.message,
    );
  }
}
async function reloadSavedTrackerAfterImportFailure() {
  clearTimeout(saveTimer);
  saveTimer = null;
  savePending = false;
  reportUnsaved();
  const stored = await Storage.load().catch(() => null);
  if (!stored) return false;
  state = Core.normalize(stored);
  ensureDaysThroughToday();
  currentView = state.preferences.startView;
  selectedPeriod = state.preferences.overviewPeriod;
  editHistory = Core.createEditHistory(100);
  resetSelection();
  render();
  loadOlderHistory();
  return true;
}
async function restoreBackup() {
  if (
    !(await confirmDialog(
      'Restore from a backup?',
      'The backup will replace your current tracker. Chronus saves a protected recovery point first, so you can undo this from Settings.',
      'Choose Backup…',
    ))
  )
    return;
  try {
    if (!(await saveNow('Saving current tracker…'))) return;
    const r = await Storage.import();
    if (r.canceled) return;
    if (r.error || r.validation?.valid === false || !r.payload?.days || !r.payload?.categories) {
      await alertDialog(
        'That file isn’t a Chronus backup',
        'Nothing was changed. Choose a file exported from Chronus.',
        r.validation?.errors?.join('\n') || '',
      );
      return;
    }
    state = Core.normalize(r.payload);
    ensureDaysThroughToday();
    currentView = state.preferences.startView;
    render();
    save('Restoring…');
    const saved = await saveNow('Restoring…', { source: 'import' });
    if (!saved) {
      const reloaded = await reloadSavedTrackerAfterImportFailure();
      await alertDialog(
        'The backup couldn’t be restored',
        reloaded
          ? 'Chronus reloaded the tracker currently saved on disk.'
          : 'Chronus could not reload the saved tracker. Keep this window open and export a copy if needed.',
        'The restore did not complete.',
      );
      return;
    }
    // The whole backup was saved, and the page holds all of it.
    Storage.markFullHistory();
    dayIndexSource = null;
    editHistory = Core.createEditHistory(100);
    resetSelection();
    selectedPeriod = state.preferences.overviewPeriod;
    render();
    toast('Backup restored');
  } catch (error) {
    const reloaded = await reloadSavedTrackerAfterImportFailure();
    await alertDialog(
      'The backup couldn’t be restored',
      reloaded
        ? 'Chronus reloaded the tracker currently saved on disk.'
        : 'Chronus could not reload the saved tracker. Keep this window open and export a copy if needed.',
      error.message,
    );
  }
}
// Saves made while Settings is open refresh the recovery list at most every few
// seconds, never once per save.
let recoveryRefreshTimer = null;
function scheduleRecoveryPanelRefresh() {
  if (recoveryRefreshTimer) return;
  recoveryRefreshTimer = setTimeout(() => {
    recoveryRefreshTimer = null;
    if (currentView === 'settings') loadRecoveryPanel();
  }, 4000);
}
// Backups tab: what each kind of recovery point is called and how it looks.
const RECOVERY_KINDS = {
  save: ['Autosave', '#8e8e93', '<circle cx="12" cy="12" r="8"/><path d="M12 7.5V12l3 2"/>'],
  'bulk-edit': ['Large edit', '#ff9f0a', '<path d="M4 7h16M4 12h16M4 17h10"/>'],
  'confirmed-large-edit': ['Large edit you confirmed', '#ff9f0a', '<path d="M4 7h16M4 12h16M4 17h10"/>'],
  'activity-definition-change': [
    'Activities changed',
    '#30d158',
    '<path d="M12 3.5 3.5 8 12 12.5 20.5 8z"/><path d="m3.5 12 8.5 4.5 8.5-4.5M3.5 16l8.5 4.5 8.5-4.5"/>',
  ],
  import: ['Restored from a file', '#5e5ce6', '<path d="M12 4v11M7.5 10.5 12 15l4.5-4.5M5 19.5h14"/>'],
  'before-restore': ['Before a restore', '#5e5ce6', '<path d="M5 9h10a5 5 0 0 1 0 10H9"/><path d="M9 5 5 9l4 4"/>'],
  'drive-sync': [
    'Before Google Drive sync',
    '#32ade6',
    '<path d="M7 18.5a4.5 4.5 0 0 1-.6-9 6 6 0 0 1 11.5 1.5 3.75 3.75 0 0 1-.4 7.5z"/>',
  ],
  'folder-sync': [
    'Before folder sync',
    '#32ade6',
    '<path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/>',
  ],
  manual: [
    'Made by you',
    '#0a84ff',
    '<path d="M12 3.5l2.5 5.2 5.6.7-4.1 3.9 1 5.6L12 16.2l-5 2.7 1-5.6-4.1-3.9 5.6-.7z"/>',
  ],
  'manual-initial-checkpoint': ['First checkpoint', '#0a84ff', '<path d="M6 21V4M6 4h11l-2.5 4L17 12H6"/>'],
  'schema-7-upgrade': [
    'Before an app update',
    '#bf5af2',
    '<path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M6 18l2.5-2.5M15.5 8.5 18 6"/>',
  ],
  'legacy-migration': ['Moved from the old app', '#bf5af2', '<path d="M4 8h16v11H4zM4 8l2-4h12l2 4M10 12h4"/>'],
};
const RV_ICONS = {
  lock: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5.5" y="10.5" width="13" height="9.5" rx="2"/><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5"/></svg>',
  export:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 15V4M7.5 8.5 12 4l4.5 4.5M5 14v4.5A1.5 1.5 0 0 0 6.5 20h11a1.5 1.5 0 0 0 1.5-1.5V14"/></svg>',
  warn: '<path d="M12 4 2.8 19.5h18.4z"/><path d="M12 10v4.5M12 17.2v.1"/>',
};
function recoveryRowHTML(revision) {
  const kind = RECOVERY_KINDS[revision.reason] || [
    String(revision.reason || 'Recovery point')
      .replace(/-/g, ' ')
      .replace(/^./, c => c.toUpperCase()),
    '#8e8e93',
    '<circle cx="12" cy="12" r="8"/>',
  ];
  const when = new Date(revision.timestamp);
  const time = Number.isNaN(when.getTime()) ? '' : Core.timeText(when);
  if (!revision.valid)
    return `<div class="recovery-row rv is-invalid"><span class="rv-icon" style="--tint:#ff453a"><svg viewBox="0 0 24 24" aria-hidden="true">${RV_ICONS.warn}</svg></span><div class="rv-copy"><div class="rv-title">Damaged recovery point</div><div class="rv-meta">${esc(time)}${time ? ' · ' : ''}${esc(revision.error || 'This file could not be checked.')}</div></div></div>`;
  const sum = revision.summary || {},
    n = v => Number(v || 0).toLocaleString();
  const facts = [
    `${n(sum.assignedBlocks)} blocks`,
    `${n(sum.noteCount)} notes`,
    sum.plannedCount ? `${n(sum.plannedCount)} planned` : '',
  ]
    .filter(Boolean)
    .join(' · ');
  const id = esc(revision.revisionId),
    on = !!revision.protected;
  return `<div class="recovery-row rv${on ? ' is-protected' : ''}"><span class="rv-icon" style="--tint:${kind[1]}"><svg viewBox="0 0 24 24" aria-hidden="true">${kind[2]}</svg></span><div class="rv-copy"><div class="rv-title">${esc(kind[0])}${revision.checksumVerified ? '' : '<span class="rv-tag" title="Chronus has no checksum for this file, so it can’t confirm the contents are undamaged.">Unverified</span>'}</div><div class="rv-meta">${esc(time)} · ${facts}</div></div><div class="rv-actions"><button class="button small" data-recovery-action="restore" data-revision-id="${id}">Restore…</button><button class="rv-btn" data-recovery-action="export" data-revision-id="${id}" title="Export a copy…" aria-label="Export a copy">${RV_ICONS.export}</button></div><button class="rv-btn rv-lock${on ? ' on' : ''}" data-recovery-action="protect" data-protected="${on ? 'false' : 'true'}" data-revision-id="${id}" aria-pressed="${on}" title="${on ? 'Protected: never cleared out automatically. Click to unprotect.' : 'Protect: keep this point until you unprotect it'}" aria-label="${on ? 'Unprotect' : 'Protect'}">${RV_ICONS.lock}</button></div>`;
}
function recoveryPanelHTML(revisions, dataPath) {
  const shown = revisions.slice(0, 25);
  const dayKey = r => {
    const d = new Date(r.timestamp);
    return Number.isNaN(d.getTime()) ? '' : localDateKey(d);
  };
  // By the calendar, not 24 hours back: the day after the clock springs forward has 23.
  const before = new Date();
  before.setDate(before.getDate() - 1);
  const today = localDateKey(),
    yesterday = localDateKey(before);
  const dayLabel = key =>
    key === today
      ? 'Today'
      : key === yesterday
        ? 'Yesterday'
        : !key
          ? 'Unknown date'
          : new Date(`${key}T12:00:00`).toLocaleDateString([], {
              weekday: 'long',
              month: 'short',
              day: 'numeric',
              ...(key.slice(0, 4) === today.slice(0, 4) ? {} : { year: 'numeric' }),
            });
  const groups = [];
  for (const r of shown) {
    const k = dayKey(r);
    const g = groups.at(-1);
    if (g && g.key === k) g.rows.push(r);
    else groups.push({ key: k, rows: [r] });
  }
  const protectedCount = revisions.filter(r => r.protected).length;
  const list = groups.length
    ? groups
        .map(
          g =>
            `<div class="rv-day">${esc(dayLabel(g.key))}</div><div class="form-group recovery-list">${g.rows.map(recoveryRowHTML).join('')}</div>`,
        )
        .join('')
    : '<div class="form-group recovery-list"><div class="rv-empty">No recovery points yet. Chronus makes one before it replaces saved data.</div></div>';
  return `<div class="settings-group"><div class="section-title-row"><h2>Recovery points<span class="rv-count">${revisions.length.toLocaleString()} saved${protectedCount ? ` · ${protectedCount.toLocaleString()} protected` : ''}<span id="rv-size"></span></span></h2><div class="inline"><button class="button small" id="recovery-cleanup" title="Remove every point the keep-rules allow">Clean Up Now</button><button class="button small" id="create-recovery-point">Create Recovery Point</button></div></div>${list}<p class="section-foot">Chronus makes a recovery point before it replaces saved data. Chronus keeps every point from the last day, one an hour for a week, then one a day for a year. Points Chronus protects for you (big edits, Drive syncs, restores) are kept for 30 days; points you protect (${RV_ICONS.lock.replace('<svg', '<svg class="rv-inline"')}) or create yourself are kept until you unprotect them.${revisions.length > 25 ? ` Showing the newest 25 of ${revisions.length.toLocaleString()}.` : ''}</p></div>
<div class="settings-group"><h2>Storage</h2><div class="form-group">${settingsRow('Tracker file', `<code class="rv-path" title="${esc(dataPath)}">${esc(dataPath)}</code>`, '<button class="button" id="open-recovery-folder">Show in Folder</button>')}</div></div>`;
}
let recoveryPanelLoading = null;
async function loadRecoveryPanel() {
  if (recoveryPanelLoading) return recoveryPanelLoading;
  recoveryPanelLoading = loadRecoveryPanelNow().finally(() => {
    recoveryPanelLoading = null;
  });
  return recoveryPanelLoading;
}
async function loadRecoveryPanelNow() {
  const panel = $('#recovery-panel');
  if (!panel) return;
  if (Storage.mode !== 'desktop') {
    panel.innerHTML = '<p class="section-foot">Recovery points are available in the installed desktop app.</p>';
    return;
  }
  panel.innerHTML = '<p class="section-foot">Loading recovery points…</p>';
  try {
    const [revisions, dataPath] = await Promise.all([Storage.listRevisions(), Storage.dataPath()]);
    panel.innerHTML = recoveryPanelHTML(revisions, dataPath);
    const fmtSize = n =>
      n >= 1e9 ? (n / 1e9).toFixed(1) + ' GB' : n >= 1e6 ? Math.round(n / 1e6) + ' MB' : Math.round(n / 1e3) + ' KB';
    window.desktop
      ?.recoveryStats?.()
      .then(st => {
        const el = document.getElementById('rv-size');
        if (el) el.textContent = ' · ' + fmtSize(st.bytes);
      })
      .catch(() => {});
    $('#recovery-cleanup')?.addEventListener('click', async e => {
      e.currentTarget.disabled = true;
      e.currentTarget.textContent = 'Cleaning up…';
      try {
        const r = await window.desktop.recoveryCleanup();
        toast(
          r.removed
            ? `Removed ${r.removed} old recovery point${r.removed === 1 ? '' : 's'} · ${fmtSize(r.bytes)} left`
            : 'Nothing to clean up yet',
        );
      } catch (err) {
        toast(err?.message || String(err));
      }
      await loadRecoveryPanel();
    });
    $('#create-recovery-point')?.addEventListener('click', async () => {
      await Storage.createRecoveryPoint();
      await loadRecoveryPanel();
      toast('Protected recovery point created');
    });
    $('#open-recovery-folder')?.addEventListener('click', () => Storage.openRecoveryFolder());
    panel.querySelectorAll('[data-recovery-action]').forEach(button =>
      button.addEventListener('click', async () => {
        const id = button.dataset.revisionId,
          action = button.dataset.recoveryAction;
        if (action === 'restore') {
          const revision = revisions.find(item => item.revisionId === id);
          if (
            !(await confirmDialog(
              `Restore the version from ${new Date(revision.timestamp).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}?`,
              revision.checksumVerified
                ? 'Your current tracker is protected as a recovery point before it is replaced.'
                : 'This recovery point has no checksum recorded by Chronus, so Chronus can’t confirm it is undamaged. Your current tracker is protected as a recovery point before it is replaced.',
              'Restore',
            ))
          )
            return;
          try {
            const restored = await Storage.restoreRevision(id);
            state = Core.normalize(restored.payload);
            ensureDaysThroughToday();
            editHistory = Core.createEditHistory(100);
            selection.clear();
            selectionBounds = null;
            activePoint = null;
            currentView = state.preferences.startView;
            render();
            if (restored.warning)
              await alertDialog(
                'Recovery point restored',
                'Your tracker now shows the restored version.',
                restored.warning,
              );
            else toast('Recovery point restored');
          } catch (error) {
            // Report what is actually on disk, not what we hoped happened.
            let reloaded = null;
            try {
              reloaded = await Storage.load();
            } catch {}
            if (reloaded) {
              state = Core.normalize(reloaded);
              ensureDaysThroughToday();
              editHistory = Core.createEditHistory(100);
              render();
              loadOlderHistory();
            }
            await alertDialog(
              'That version couldn’t be restored',
              reloaded
                ? 'Chronus reloaded the tracker that is currently saved on disk.'
                : 'Your current tracker was left in place.',
              error.message,
            );
          }
        } else if (action === 'export') {
          const result = await Storage.exportRevision(id);
          if (!result.canceled) toast('Recovery point exported');
        } else if (action === 'protect') {
          await Storage.protectRevision(id, button.dataset.protected === 'true');
          await loadRecoveryPanel();
          toast('Recovery point protection updated');
        }
      }),
    );
  } catch (error) {
    panel.innerHTML = `<p class="form-detail">Recovery points could not be loaded: ${esc(error.message)}</p>`;
  }
}
function moveActive(direction, expand) {
  let days = visibleGridDays();
  if (!days.length) return;
  let current = activePoint ||
    selectionBounds?.current ||
    selectionBounds?.anchor ||
    Core.selectionBoundsFromKeys(selection, days)?.current ||
    (document.activeElement?.matches?.('.slot[data-key]') ? pointForCell(document.activeElement) : null) || {
      row: 0,
      slot: 0,
    };
  if (direction === 'ArrowUp' && current.row === 0 && $('#load-earlier')) {
    const date = days[0].date;
    showEarlierDays();
    days = visibleGridDays();
    current = { row: days.findIndex(day => day.date === date), slot: current.slot };
  }
  if (direction === 'ArrowDown' && current.row === days.length - 1 && $('#load-later')) {
    showLaterDays();
    days = visibleGridDays();
  }
  hoveredCell = null;
  const next = Core.moveCursor(current, direction, { rows: days.length, slots: Core.SLOT_COUNT });
  const anchor = expand ? selectionBounds?.anchor || current : next;
  activePoint = next;
  selectionBounds = { anchor, current: next };
  selection = new Set(Core.rectangleKeys(days, anchor, next));
  paintSelection();
  updateSelectionUI();
  cellByKey(`${days[next.row].date}|${next.slot}`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}
const SHORTCUTS = [
  [
    'Views',
    [
      ['Mod+1 … Mod+4', 'Timeline, Month, Range, Upcoming'],
      ['Mod+5 … Mod+8', 'Overview, Insights, Notes, Weekly Review'],
      ['Mod+K', 'Quick Find'],
      ['Mod+,', 'Settings'],
      ['?', 'This list'],
    ],
  ],
  [
    'Panels',
    [
      ['Ctrl+Alt+C', 'Google Calendar'],
      ['Ctrl+Alt+T', 'Things'],
      ['Ctrl+Alt+M', 'MacroTrack'],
      ['Mod+\\', 'Sidebar'],
      ['↑ ↓ · Space', 'Move between to-dos · tick (Things)'],
      ['Esc', 'Close a menu or open to-do'],
    ],
  ],
  [
    'Selecting',
    [
      ['Click · drag', 'Select time'],
      ['Arrow keys', 'Move the selection'],
      ['Shift+Arrow keys', 'Extend the selection'],
      ['Tab · Shift+Tab', 'Next · previous half-hour'],
      ['Esc', 'Deselect or close'],
    ],
  ],
  [
    'Logging',
    [
      ['Type a code', 'Assign that activity'],
      ['Enter', 'Choose an activity…'],
      ['Delete', 'Clear the selection'],
      ['Opt+R', 'Repeat last assignment'],
      ['Opt+S', 'Add a secondary activity'],
      ['Opt+W', 'Done with… (Family, Friends)'],
      ['Opt+N · double-click', 'Add a note'],
      ['Opt+M', 'Mood and energy for the day'],
    ],
  ],
  [
    'Window',
    [
      ['F11', 'Full screen'],
      ['Ctrl+Alt+P', 'Keep on top'],
      ['Mod+M', 'Hide to the tray (keeps running)'],
      ['Mod+= · Mod+-', 'Larger · smaller text'],
      ['Mod+0', 'Actual text size'],
    ],
  ],
  [
    'Editing',
    [
      ['Mod+Z', 'Undo'],
      [isMac ? 'Shift+Mod+Z' : 'Mod+Y', 'Redo'],
      ['Mod+C · Mod+V', 'Copy · paste cells'],
      ['Mod+D · Mod+R', 'Fill down · fill right'],
      ['Right-click', 'More actions'],
    ],
  ],
];
function showShortcuts() {
  if (document.querySelector('#chrono-dialog')) return;
  closeActiveDialog?.();
  const keys = spec =>
    spec
      .split(' ')
      .map(part =>
        /^(·|…)$/.test(part)
          ? `<span class="kbd-sep">${part}</span>`
          : part.includes('+') ||
              (part.length <= 6 && !/^(Click|Type|Arrow|keys|drag|a|code|double-click|Right-click)$/.test(part))
            ? `<kbd>${esc(shortcutLabel(part))}</kbd>`
            : `<span>${esc(part)}</span>`,
      )
      .join(' ');
  const body = SHORTCUTS.map(
    ([group, rows]) =>
      `<section><h3>${group}</h3>${rows.map(([k, label]) => `<div class="shortcut-row"><span>${esc(label)}</span><span class="shortcut-keys">${keys(k)}</span></div>`).join('')}</section>`,
  ).join('');
  document.body.insertAdjacentHTML(
    'beforeend',
    `<div class="dialog-scrim" id="chrono-dialog"><section class="dialog shortcuts-sheet" role="dialog" aria-modal="true" aria-labelledby="shortcuts-title"><header><h2 id="shortcuts-title">Keyboard Shortcuts</h2><button class="note-close" data-close aria-label="Close">${icon('close', 14)}</button></header><div class="shortcuts-grid">${body}</div></section></div>`,
  );
  const scrim = document.querySelector('#chrono-dialog'),
    close = () => {
      if (!scrim.id) return;
      scrim.id = '';
      closeActiveDialog = null;
      scrim.classList.add('closing');
      document.removeEventListener('keydown', onKey, true);
      setTimeout(() => scrim.remove(), 140);
    };
  const onKey = e => {
    if (e.key === 'Escape' || e.key === '?') {
      e.preventDefault();
      e.stopPropagation();
      close();
    }
  };
  document.addEventListener('keydown', onKey, true);
  closeActiveDialog = close;
  scrim.addEventListener('click', e => {
    if (e.target === scrim || e.target.closest('[data-close]')) close();
  });
  scrim.querySelector('[data-close]').focus({ preventScroll: true });
}
// Ctrl+1 … Ctrl+8, in the sidebar's default order (Settings › Sidebar can reorder the pages;
// each page keeps its number).
const VIEW_ORDER = ['tracker', 'monthly', 'range', 'events', 'dashboard', 'analysis', 'notes', 'review'];
// Timeline and Range render recent days first; earlier days load as you scroll toward them,
// with the scroll position anchored so nothing jumps.
// About one screen of days paints first; earlier weeks are added just after, in place.
const TIMELINE_INITIAL = 30,
  TIMELINE_STEP = 30;
let timelineWindow = TIMELINE_INITIAL;
function showEarlierDays() {
  const view = $('#tracker-scroll'),
    loadRow = $('#load-earlier');
  if (!view || !loadRow || !['tracker', 'range'].includes(currentView)) return;
  if (dragState || fillState) {
    setTimeout(showEarlierDays, 250);
    return;
  }
  const all = currentView === 'range' ? rangeAllDays() : trackerDays(),
    shown = visibleGridDays(),
    firstShown = shown[0]?.date,
    start = all.findIndex(d => d.date === firstShown);
  if (start <= 0) return loadRow.remove();
  const chunk = all.slice(Math.max(0, start - TIMELINE_STEP), start),
    shift = chunk.length;
  const bounds = selectionBounds,
    active = activePoint,
    oldDivider = view.querySelector(`.month-divider[data-month="${firstShown.slice(0, 7)}"]`);
  const before = view.scrollHeight,
    top = view.scrollTop;
  loadRow.insertAdjacentHTML('afterend', gridRowsHTML(chunk, true));
  window.dispatchEvent(new Event('chrono:rows'));
  if (oldDivider && chunk.at(-1).date.slice(0, 7) === firstShown.slice(0, 7)) oldDivider.remove();
  if (currentView === 'range') {
    if (rangeWindowState) rangeWindowState.from = chunk[0].date;
  } else timelineWindow += shift;
  const remaining = start - shift;
  if (remaining <= 0) loadRow.remove();
  else loadRow.querySelector('button').textContent = moreDaysLabel(remaining, 'earlier');
  // Index the new cells and move row-based selection state down by the rows added above it.
  visibleGridDaysCache = null;
  selectionCache = null;
  for (const cell of view.querySelectorAll('.grid-body .slot'))
    if (!slotElementIndex.has(cell.dataset.key)) slotElementIndex.set(cell.dataset.key, cell);
  const move = point => (point ? { row: point.row + shift, slot: point.slot } : point);
  if (bounds?.anchor && selection.size)
    selectionBounds = { anchor: move(bounds.anchor), current: move(bounds.current || bounds.anchor) };
  if (active && selection.size) activePoint = move(active);
  bindMoodButtons(view);
  view.scrollTop = top + (view.scrollHeight - before);
  viewScroll.set(scrollMemoryKey(), { top: view.scrollTop, left: view.scrollLeft });
  paintSelection();
  if (remaining > 0) armEarlierObserver();
}
function armEarlierObserver() {
  const earlier = $('#load-earlier'),
    scrollView = $('#tracker-scroll');
  if (!earlier || !scrollView || !('IntersectionObserver' in window)) return;
  // Earlier weeks load when the main thread is idle, so they never delay the
  // first paint or a click that is already waiting.
  const later = () =>
    'requestIdleCallback' in window
      ? requestIdleCallback(showEarlierDays, { timeout: 700 })
      : setTimeout(showEarlierDays, 120);
  const observer = new IntersectionObserver(
    entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        observer.disconnect();
        later();
      }
    },
    { root: scrollView },
  );
  // Loading waits for an idle moment, so even a short first page that leaves the
  // button in view keeps its fast first paint and then fills in on its own.
  requestAnimationFrame(() => {
    if (earlier.isConnected) observer.observe(earlier);
  });
}
// Range: later days are added below as you scroll toward the end of what is painted.
// Rows are appended, so row-based selection state does not move.
function showLaterDays() {
  const view = $('#tracker-scroll'),
    loadRow = $('#load-later');
  if (!view || !loadRow || currentView !== 'range') return;
  if (dragState || fillState) {
    setTimeout(showLaterDays, 250);
    return;
  }
  const all = rangeAllDays(),
    shown = visibleGridDays(),
    lastShown = shown.at(-1)?.date,
    end = all.findIndex(d => d.date === lastShown);
  if (end < 0 || end >= all.length - 1) return loadRow.remove();
  const chunk = all.slice(end + 1, end + 1 + TIMELINE_STEP);
  loadRow.insertAdjacentHTML('beforebegin', gridRowsHTML(chunk, true, lastShown.slice(0, 7)));
  window.dispatchEvent(new Event('chrono:rows'));
  if (rangeWindowState) rangeWindowState.to = chunk.at(-1).date;
  const remaining = all.length - (end + 1 + chunk.length);
  if (remaining <= 0) loadRow.remove();
  else loadRow.querySelector('button').textContent = moreDaysLabel(remaining, 'more');
  visibleGridDaysCache = null;
  selectionCache = null;
  for (const cell of view.querySelectorAll('.grid-body .slot'))
    if (!slotElementIndex.has(cell.dataset.key)) slotElementIndex.set(cell.dataset.key, cell);
  bindMoodButtons(view);
  paintSelection();
  if (remaining > 0) armLaterObserver();
}
function armLaterObserver() {
  const later = $('#load-later'),
    scrollView = $('#tracker-scroll');
  if (!later || !scrollView || !('IntersectionObserver' in window)) return;
  const load = () =>
    'requestIdleCallback' in window
      ? requestIdleCallback(showLaterDays, { timeout: 500 })
      : setTimeout(showLaterDays, 80);
  // Start loading a screen before the bottom, so scrolling never meets an empty edge.
  const observer = new IntersectionObserver(
    entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        observer.disconnect();
        load();
      }
    },
    { root: scrollView, rootMargin: '0px 0px 600px 0px' },
  );
  requestAnimationFrame(() => {
    if (later.isConnected) observer.observe(later);
  });
}
function bindMoodButtons(root = document) {
  root.querySelectorAll('[data-mood-date]').forEach(
    button =>
      (button.onclick = e => {
        e.stopPropagation();
        openMoodEditor(button.dataset.moodDate, button);
      }),
  );
}
async function confirmLeaveSettings() {
  if (currentView !== 'settings' || !settingsDirty) return true;
  const choice = await showDialog({
    title: 'Save changes to goals and activities?',
    message: 'You have edits that haven’t been saved yet.',
    actions: [
      { label: 'Don’t Save', value: 'discard' },
      { label: 'Cancel', value: 'cancel', role: 'cancel' },
      { label: 'Save', value: 'save', role: 'default' },
    ],
  });
  if (choice === 'cancel') return false;
  if (choice === 'save') {
    await saveSettingsV3();
    // A successful save re-renders Settings and clears the flag; a validation
    // problem leaves it set, so stay on the page to fix it.
    if (settingsDirty) return false;
  }
  settingsDirty = false;
  return true;
}
async function switchView(view) {
  if (!view || view === currentView) return;
  if (!(await confirmLeaveSettings())) return;
  currentView = view;
  resetSelection();
  render();
  playViewEnter();
}
// A short fade when changing views. The class comes off again right away, so ordinary
// redraws after an edit never flash.
let viewEnterTimer = null;
function playViewEnter() {
  const app = $('#app');
  if (!app) return;
  clearTimeout(viewEnterTimer);
  app.classList.remove('view-enter');
  void app.offsetWidth;
  app.classList.add('view-enter');
  viewEnterTimer = setTimeout(() => app.classList.remove('view-enter'), 220);
}
function handleKeyboardEvent(event) {
  if (closingInProgress) {
    event.preventDefault();
    return;
  }
  if (document.querySelector('#chrono-dialog')) return;
  const mod = isMac ? event.metaKey : event.ctrlKey;
  if (mod && !event.altKey && !event.shiftKey && /^[1-8]$/.test(event.key)) {
    event.preventDefault();
    switchView(VIEW_ORDER[Number(event.key) - 1]);
    return;
  }
  if (mod && event.key === ',') {
    event.preventDefault();
    switchView('settings');
    return;
  }
  const typing = ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName);
  if (!typing && event.key === '?' && editorState.mode !== 'quick-entry') {
    event.preventDefault();
    showShortcuts();
    return;
  }
  // The activity picker's field handles its own keys (autocomplete.js); this only
  // closes it when focus has wandered off the field.
  const pickerOpen = !$('#floating-picker')?.classList.contains('hidden') && $('#floating-picker');
  if (pickerOpen && event.key === 'Escape' && !typing) {
    event.preventDefault();
    closePicker();
    cellByKey([...selection][0])?.focus({ preventScroll: true });
    return;
  }
  if (!typing && event.key === 'Enter' && selection.size && Date.now() - noteClosedAt < 1500) {
    event.preventDefault();
    return;
  }
  if (
    !typing &&
    event.key === 'Enter' &&
    selection.size &&
    editorState.mode !== 'quick-entry' &&
    !document.activeElement?.closest('button,.cell-context-menu') &&
    !$('#note-sheet')
  ) {
    const point = selectedPoint(),
      day = point && visibleGridDays()[point.row],
      cell = day && cellByKey(`${day.date}|${point.slot}`);
    if (cell) {
      event.preventDefault();
      openPicker(cell, 'actual');
      return;
    }
  }
  if (typing) {
    return;
  }
  // Navigation keys belong to whatever control has focus (a toolbar button, a
  // popover, a menu); the grid only takes them when focus is in the grid or nowhere.
  const focused = document.activeElement,
    inOtherControl = focused && focused !== document.body && !focused.closest('.time-grid');
  if (
    inOtherControl &&
    editorState.mode !== 'quick-entry' &&
    /^(Tab|Arrow(Up|Down|Left|Right)|Home|End|PageUp|PageDown| |Enter)$/.test(event.key)
  )
    return;
  const command = EditorState.resolveKey(event, {
    mode: editorState.mode,
    hasSelection: selection.size > 0,
    textEditing: false,
  });
  if (!command) return;
  event.preventDefault();
  switch (command.type) {
    case 'CANCEL_QUICK_ENTRY':
      closeQuickEntry();
      break;
    case 'COMMIT_QUICK_ENTRY':
      if (commitQuickEntry() && command.move) moveActive(command.move === 'left' ? 'ArrowLeft' : 'ArrowRight', false);
      break;
    case 'QUICK_ENTRY_BACKSPACE':
      quickEntry.buffer = quickEntry.buffer.slice(0, -1);
      if (quickEntry.buffer) renderQuickEntry();
      else closeQuickEntry();
      break;
    case 'APPEND_QUICK_ENTRY':
      if (
        command.value === '+' &&
        (!quickEntry || quickEntry.buffer.includes('+') || !quickEntryPrimary(quickEntry.buffer))
      )
        break;
      if (command.value === '+' && quickEntry.navigated && quickEntry.activeCode) {
        quickEntry.buffer = `${quickEntry.activeCode}+`;
        quickEntry.navigated = false;
        renderQuickEntry();
        break;
      }
      if (quickEntry) quickEntry.navigated = false;
      appendQuickEntry(command.value);
      break;
    case 'QUICK_ENTRY_MOVE':
      moveQuickEntry(command.delta);
      break;
    case 'ESCAPE':
      if ($('#cell-context-menu')) closeCellContextMenu();
      else if ($('#mood-popover')) closeMoodEditor();
      else if ($('#note-sheet')) closeNoteEditor();
      else clearSelection();
      break;
    case 'MOVE_TAB':
      hoveredCell = null;
      moveActive(command.direction === 'left' ? 'ArrowLeft' : 'ArrowRight', false);
      break;
    case 'UNDO':
      undoEdit();
      break;
    case 'REDO':
      redoEdit();
      break;
    case 'COPY':
      copySelection();
      break;
    case 'PASTE':
      pasteFromSystem();
      break;
    case 'FILL_DOWN':
      fillSelection('down');
      break;
    case 'FILL_RIGHT':
      fillSelection('right');
      break;
    case 'MOVE_CURSOR':
      moveActive(command.direction, command.extend);
      break;
    case 'CLEAR_SELECTION':
      clearSelected();
      break;
    case 'OPEN_NOTE':
      openNoteEditor();
      break;
    case 'OPEN_WITH': {
      const cell = cellByKey([...selection][0]);
      if (cell) openPicker(cell, 'with');
      break;
    }
    case 'OPEN_MOOD': {
      const key = [...selection][0],
        date = key?.split('|')[0] || localDateKey(),
        button = $(`[data-mood-date="${date}"]`);
      if (button) openMoodEditor(date, button);
      break;
    }
    case 'OPEN_SECONDARY': {
      const cell = cellByKey([...selection][0]);
      if (cell) openPicker(cell, 'secondary');
      break;
    }
    case 'REPEAT_ASSIGNMENT':
      repeatLastAssignment();
      break;
    case 'BEGIN_QUICK_ENTRY':
      startQuickEntry(command.value);
      break;
  }
}
document.addEventListener('keydown', handleKeyboardEvent);
// Tabbing into the grid with nothing selected selects the cell that received focus.
document.addEventListener('focusin', e => {
  const cell = e.target.closest?.('.slot[data-key]');
  if (!cell || selection.size || dragState || fillState) return;
  const point = pointForCell(cell);
  if (!point || !Number.isInteger(point.row) || point.row < 0) return;
  activePoint = point;
  selectionBounds = { anchor: point, current: point };
  selection = new Set([cell.dataset.key]);
  paintSelection();
  updateSelectionUI();
});
// Where a click landed is judged by the path it took, not by e.target's ancestors now:
// a control that redraws itself when clicked (the note's "with" chips) is already out of
// the page by the time this runs, so closest() found nothing and the note closed.
const clickWithin = (e, selector) => e.composedPath().some(n => n instanceof Element && n.matches(selector));
document.addEventListener('click', e => {
  const within = selector => clickWithin(e, selector);
  if (within('.dialog-scrim, [data-desk-menu]')) return;
  if (!within('.cell-context-menu')) closeCellContextMenu();
  if (!within('.floating-picker') && !within('.slot') && !within('#tray-more'))
    $('#floating-picker')?.classList.add('hidden');
  if (!within('.mood-popover') && !within('[data-mood-date]')) closeMoodEditor();
  if (!within('.quick-entry') && !within('.slot')) closeQuickEntry();
  if ($('#note-sheet') && !within('#note-sheet, .slot, #tray-note, [data-desk-note]')) closeNoteEditor();
});
// From the moment a close begins, the page takes no more input, so nothing can
// change between the final save and the window closing. If the close is
// abandoned (a failed save the user chose to keep open), input comes back.
Storage.onPrepareClose(async request => {
  // Windows is signing out or shutting down (F-02): nobody is there to answer a
  // question, so save everything without dialogs and report back within seconds.
  if (request?.sessionEnding) {
    await saveBeforeSessionEnd();
    return;
  }
  if (preparingToClose) return;
  preparingToClose = true;
  let saved = false;
  try {
    const note = $('#note-text');
    if (
      note &&
      [...document.querySelectorAll('#note-sheet .note-input')].some(
        input => input.value !== input.dataset.initialValue,
      )
    ) {
      const choice = await showDialog({
        title: 'Save this session note?',
        message: 'You have a note that hasn’t been saved yet.',
        actions: [
          { label: 'Don’t Save', value: 'discard' },
          { label: 'Cancel', value: 'cancel', role: 'cancel' },
          { label: 'Save', value: 'save', role: 'default' },
        ],
      });
      if (choice === 'cancel') {
        await Storage.completeClose({ cancelled: true });
        return;
      }
      if (choice === 'save') commitActiveNote?.();
      else if (editorState.noteSession?.draftKey) sessionStorage.removeItem(editorState.noteSession.draftKey);
    }
    if (!(await confirmLeaveSettings())) {
      await Storage.completeClose({ cancelled: true });
      return;
    }
    // Freeze input only after draft decisions, then drain all pending edits.
    closingInProgress = true;
    document.body.inert = true;
    saved = await saveNow('Saving before close…');
    if (saved) await pushBeforeQuit();
    await Storage.completeClose({ saved });
  } catch (error) {
    saved = false;
    await Storage.completeClose({ saved: false }).catch(() => {});
    setSaveState('Save failed');
  } finally {
    preparingToClose = false;
    if (!saved) {
      closingInProgress = false;
      document.body.inert = false;
    }
  }
});
// ---------- Google Drive sync ----------
// The main process does the syncing (drive-sync.js). The page decides when: shortly
// after edits settle, every few minutes, on focus and before closing — and only
// while nothing is mid-edit, so a pull never lands under an open editor.
const Drive = Storage.drive;
const DRIVE_AUTO_DELAY_MS = 20000;
const DRIVE_POLL_MS = 5 * 60 * 1000;
let driveStatus = null,
  driveSyncTimer = null,
  driveLastRun = 0,
  driveSetupOpen = false;
const DRIVE_LOGO = `<svg class="drive-logo" viewBox="0 0 87.3 78" aria-hidden="true"><path d="m6.6 66.85 3.85 6.65c.8 1.4 1.95 2.5 3.3 3.3l13.75-23.8h-27.5c0 1.55.4 3.1 1.2 4.5z" fill="#0066da"/><path d="m43.65 25-13.75-23.8c-1.35.8-2.5 1.9-3.3 3.3l-25.4 44a9.06 9.06 0 0 0 -1.2 4.5h27.5z" fill="#00ac47"/><path d="m73.55 76.8c1.35-.8 2.5-1.9 3.3-3.3l1.6-2.75 7.65-13.25c.8-1.4 1.2-2.95 1.2-4.5h-27.502l5.852 11.5z" fill="#ea4335"/><path d="m43.65 25 13.75-23.8c-1.35-.8-2.9-1.2-4.5-1.2h-18.5c-1.6 0-3.15.45-4.5 1.2z" fill="#00832d"/><path d="m59.8 53h-32.3l-13.75 23.8c1.35.8 2.9 1.2 4.5 1.2h50.8c1.6 0 3.15-.45 4.5-1.2z" fill="#2684fc"/><path d="m73.4 26.5-12.7-22c-.8-1.4-1.95-2.5-3.3-3.3l-13.75 23.8 16.15 28h27.45c0-1.55-.4-3.1-1.2-4.5z" fill="#ffba00"/></svg>`;
const driveErrorText = error =>
  String(error?.message || error || 'Google Drive sync failed.').replace(
    /^Error invoking remote method '[^']+': (?:\w*Error: )?/,
    '',
  );
function driveWhen(iso) {
  if (!iso) return '';
  const then = new Date(iso),
    minutes = Math.round((Date.now() - then) / 60000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  return then.toDateString() === new Date().toDateString()
    ? `at ${Core.timeText(then)}`
    : `on ${then.toLocaleDateString([], { month: 'short', day: 'numeric' })}`;
}
// Google stopped accepting the saved sign-in (expired or removed): sync is off until it is
// connected again. Said everywhere the sync state shows, not only in Settings (audit A-01).
const DRIVE_RECONNECT_TEXT = 'Sync is off: Google Drive needs to be connected again';
function driveStatusLine(s = driveStatus) {
  if (!s?.connected)
    return s?.needsReconnect ? { tone: 'error', text: DRIVE_RECONNECT_TEXT } : { tone: 'off', text: 'Not connected' };
  if (s.busy) return { tone: 'busy', text: 'Syncing…' };
  if (s.conflict) return { tone: 'error', text: 'Paused — this computer and Google Drive both changed' };
  if (s.lastError) return { tone: 'error', text: s.lastError };
  if (s.lastSyncAt) return { tone: 'ok', text: `Synced ${driveWhen(s.lastSyncAt)}` };
  return { tone: 'off', text: 'Not synced yet' };
}
function driveSectionMarkup() {
  if (!Drive) return '';
  const s = driveStatus || {},
    line = driveStatusLine(s);
  const status = `<span class="drive-status" data-tone="${line.tone}">${esc(line.text)}</span>`;
  let rows;
  if (s.connected) {
    rows =
      settingsRow(
        `<span class="drive-account">${DRIVE_LOGO}<strong>${esc(s.email || 'Google Drive')}</strong></span>`,
        status,
        `<div class="inline"><button class="button" data-drive="sync" ${s.busy ? 'disabled' : ''}>${s.conflict ? 'Resolve…' : 'Sync Now'}</button><button class="button" data-drive="disconnect">Disconnect</button></div>`,
      ) +
      settingsRow(
        'Sync automatically',
        'After edits, every few minutes, and before Chronus closes.',
        `<input class="switch" type="checkbox" data-drive="auto" ${s.autoSync ? 'checked' : ''}>`,
      );
  } else if (s.configured && !driveSetupOpen) {
    rows =
      settingsRow(
        `<span class="drive-account">${DRIVE_LOGO}<strong>Google Drive</strong></span>`,
        s.needsReconnect
          ? `<span class="drive-status" data-tone="error">${esc(DRIVE_RECONNECT_TEXT)}</span>`
          : 'Keep this tracker in sync on every computer you use, through your Google account.',
        `<div class="inline">${s.needsReconnect ? '<button class="button" data-drive="forget">Don’t Use Google Drive</button>' : ''}${s.bundledCredentials ? '' : '<button class="button" data-drive="setup">Change Client…</button>'}<button class="button primary" data-drive="connect" ${s.busy ? 'disabled' : ''}>${s.busy ? 'Waiting for Google…' : 'Connect…'}</button></div>`,
      ) +
      (s.lastError
        ? settingsRow('Last attempt', '', `<span class="drive-status" data-tone="error">${esc(s.lastError)}</span>`)
        : '');
  } else if (!driveSetupOpen) {
    rows = settingsRow(
      `<span class="drive-account">${DRIVE_LOGO}<strong>Google Drive</strong></span>`,
      'Keep this tracker in sync on every computer you use, through your Google account.',
      '<button class="button primary" data-drive="setup">Set Up…</button>',
    );
  } else {
    rows = settingsRow(
      'Google OAuth client',
      `<div class="drive-help">Chronus signs in with your own Google Cloud client, so no one else is involved.<ol><li>In <a href="https://console.cloud.google.com/apis/library/drive.googleapis.com" target="_blank" rel="noreferrer">Google Cloud</a>, enable the Google Drive API.</li><li>Under <a href="https://console.cloud.google.com/auth/clients" target="_blank" rel="noreferrer">Clients</a>, create a <b>Desktop app</b> client.</li><li>Paste its client ID and secret here. Use the same client on each computer.</li><li>Under <a href="https://console.cloud.google.com/auth/audience" target="_blank" rel="noreferrer">Audience</a>, choose <b>Publish app</b>. While it says “Testing”, Google signs you out after 7 days and sync stops.</li></ol></div>`,
      `<div class="drive-fields"><input type="text" id="drive-client-id" placeholder="Client ID (….apps.googleusercontent.com)" value="${esc(s.clientId || '')}" spellcheck="false" autocomplete="off"><input type="password" id="drive-client-secret" placeholder="Client secret" spellcheck="false" autocomplete="off"><div class="inline"><button class="button" data-drive="cancel-setup">Cancel</button><button class="button primary" data-drive="save-client">Save</button></div></div>`,
    );
  }
  return `<section class="setting-section settings-group" id="drive-section"><h2>Account</h2><div class="form-group" id="drive-panel">${rows}</div><p class="section-foot">Chronus keeps one file in a private app folder in your Google Drive that only Chronus can open. Your Google sign-in is encrypted on this computer. Before Chronus replaces your tracker with a synced copy, it saves a recovery point.</p></section>`;
}
function refreshDriveIndicator() {
  const indicator = $('#save-state');
  if (indicator) {
    const line = driveStatusLine();
    // A lost Drive sign-in is no alarm while the sync folder has the tracker (I-07).
    const lost = driveStatus?.needsReconnect && !window.ChronoSyncHealth?.folderIsCurrent?.();
    const text = `${indicator.textContent}${saveProblem ? ` (${saveProblem})` : ''}`;
    if (driveStatus?.connected) indicator.dataset.sync = line.tone === 'off' ? 'ok' : line.tone;
    else if (lost) indicator.dataset.sync = 'error';
    else delete indicator.dataset.sync;
    indicator.title = driveStatus?.connected || lost ? `${text} · Google Drive: ${line.text}` : text;
  }
}
function refreshDriveUI() {
  refreshDriveIndicator();
  const section = $('#drive-section');
  if (section && currentView === 'settings') {
    const focused = document.activeElement?.id;
    if (focused === 'drive-client-id' || focused === 'drive-client-secret') return;
    section.outerHTML = driveSectionMarkup();
  }
}
function setDriveStatus(next) {
  if (!next) return;
  const wasConnected = driveStatus?.connected,
    first = driveStatus === null || driveStatus === undefined;
  driveStatus = next;
  refreshDriveUI();
  if (next.connected && !wasConnected) scheduleDriveSync(1500);
  // Lost while running, or found lost at launch: say so once, with the way back.
  if (next.needsReconnect && (wasConnected || first)) notifyDriveReconnect();
}
// Once per launch. Waits for any other dialog: showing one closes the dialog before it.
// Says nothing while folder sync keeps a copy off this PC: it claimed the tracker "hasn’t
// synced since November 7" at every start while the folder was current (audit 2026-12-27, I-07).
// Folder sync gets two minutes after the start to show that it works.
let driveReconnectNotified = false;
const DRIVE_FOLDER_GRACE_MS = 2 * 60 * 1000,
  driveNoticeFrom = Date.now();
function notifyDriveReconnect() {
  if (driveReconnectNotified || !driveStatus?.needsReconnect) return;
  if (window.ChronoSyncHealth?.folderIsCurrent?.()) return;
  if (window.ChronoSyncHealth?.folderInUse?.() && Date.now() - driveNoticeFrom < DRIVE_FOLDER_GRACE_MS) {
    setTimeout(notifyDriveReconnect, 15000);
    return;
  }
  if (document.querySelector('#chrono-dialog, #note-sheet') || !document.body.classList.contains('ready')) {
    setTimeout(notifyDriveReconnect, 5000);
    return;
  }
  driveReconnectNotified = true;
  const since = driveStatus?.lastSyncAt
    ? ` since ${new Date(driveStatus.lastSyncAt).toLocaleDateString([], { month: 'long', day: 'numeric' })}`
    : '';
  showDialog({
    title: 'Google Drive sync is off',
    message: `Google stopped accepting Chronus’s sign-in (it expired or was removed), so this tracker hasn’t synced${since}. Your data on this computer is safe. Connect Google Drive again to sync.`,
    tone: 'warning',
    actions: [
      { label: 'Later', value: 'later', role: 'cancel' },
      { label: 'Don’t Use Google Drive', value: 'forget' },
      { label: 'Open Sync Settings', value: 'open', role: 'default' },
    ],
  }).then(choice => {
    if (!driveStatus?.needsReconnect) return;
    if (choice === 'open') openSettings('sync');
    else if (choice === 'forget') driveAction('forget');
  });
}
function driveIdle() {
  return (
    !savePending &&
    !saveTimer &&
    !closingInProgress &&
    !preparingToClose &&
    !dragState &&
    !fillState &&
    !settingsDirty &&
    !document.querySelector('#note-sheet, #mood-popover, #chrono-dialog, #cell-context-menu, #quick-entry')
  );
}
function scheduleDriveSync(delay = DRIVE_AUTO_DELAY_MS) {
  if (!Drive || !driveStatus?.connected || driveStatus.autoSync === false || driveStatus.conflict) return;
  clearTimeout(driveSyncTimer);
  driveSyncTimer = setTimeout(runAutoDriveSync, delay);
}
async function runAutoDriveSync() {
  driveSyncTimer = null;
  if (!driveIdle()) {
    scheduleDriveSync(8000);
    return;
  }
  await runDriveSync();
}
async function runDriveSync({ interactive = false } = {}) {
  if (!Drive) return null;
  driveLastRun = Date.now();
  try {
    const result = await Drive.sync({ interactive });
    setDriveStatus(result.status);
    if (interactive) {
      const messages = {
        pushed: 'Uploaded to Google Drive',
        pulled: 'Updated from Google Drive',
        merged: 'Merged changes from Google Drive',
        'in-sync': 'Already up to date',
        none: 'Nothing to sync yet',
        conflict: 'Sync paused until you choose a version',
      };
      toast(result.action === 'error' ? result.error : messages[result.action] || 'Synced');
    }
    return result;
  } catch (error) {
    if (interactive) toast(driveErrorText(error));
    return null;
  }
}
// Pushes to run before quitting, after Drive's: sync-extras.js adds the sync folder's. They
// register here rather than replacing pushBeforeQuit, which is how B-01 stayed hidden
// (audit 2026-12-01, C-04).
const beforeQuitPushes = [];
function addBeforeQuitPush(push) {
  beforeQuitPushes.push(push);
}
// `limitMs` is the whole budget for every push before quitting; each push gets what is left.
async function pushBeforeQuit(limitMs = 8000) {
  const deadline = Date.now() + limitMs;
  const within = (work, ms) =>
    Promise.race([
      Promise.resolve()
        .then(work)
        .catch(() => null),
      new Promise(resolve => setTimeout(resolve, ms)),
    ]);
  if (limitMs <= 0) return;
  if (Drive && driveStatus?.connected && driveStatus.autoSync !== false && !driveStatus.conflict) {
    setSaveState('Syncing to Google Drive…');
    await within(() => Drive.sync({ pushOnly: true }), limitMs);
  }
  for (const push of beforeQuitPushes) {
    const left = deadline - Date.now();
    if (left <= 0) return;
    await within(push, left);
  }
}
// The session-end half of the close handshake: an open note is kept (not discarded),
// pending edits are drained, and the page stays usable in case Windows cancels the sign-out.
// Rust asks only when the page has reported something unsaved (reportUnsaved, E-02).
// Only the local save runs, never a push: Windows waits 4.5 s, and on 2026-11-30 the page
// never answered even though its folder push failed within 171 ms (audit 2026-12-01, C-01).
// Sync catches up at the next start. The save is marked `sessionEnd`, so Rust counts it as
// the answer once it is on disk, and every step is logged, so a stall shows where it was.
async function saveBeforeSessionEnd() {
  const started = Date.now(),
    trace = step => Storage.trace?.(`session end: ${step} after ${Date.now() - started} ms`);
  trace('asked');
  let saved = false;
  try {
    // An open note stays open: its draft goes to disk now, and the next start puts it in
    // (E-02). Taking it into the tracker here would leave it nowhere if the save below
    // doesn't finish before Windows ends Chronus.
    await flushNoteDraft();
    saved = await saveNow('Saving before Windows signs out…', { sessionEnd: true });
    trace(saved ? 'saved' : 'the save failed');
  } catch (error) {
    saved = false;
    trace(`the save threw: ${error?.message || error}`);
  }
  await Storage.completeClose({ saved, sessionEnding: true }).catch(() => {});
}
// Where a pull came from, for its messages (B-07): Drive or the sync folder.
let pulledFrom = 'Google Drive';
async function reloadAfterDrivePull() {
  // No input while the pulled tracker replaces the page's: an edit made in
  // between would be an edit of data that is about to disappear.
  const wasInert = document.body.inert;
  document.body.inert = true;
  try {
    await reloadAfterDrivePullNow();
  } finally {
    if (!closingInProgress) document.body.inert = wasInert;
  }
}
async function reloadAfterDrivePullNow() {
  // Edits made while the pull was in flight (still waiting to save) are copied
  // first: the reload below would otherwise replace them.
  const unsavedVersion = saveVersion;
  const unsaved = savePending || saveTimer ? JSON.parse(JSON.stringify(state)) : null;
  clearTimeout(saveTimer);
  saveTimer = null;
  await saveQueue.catch(() => {});
  // The page keeps its old generation until the pulled data is actually on screen,
  // so a save of the old state in between is refused instead of undoing the pull.
  const loaded = await Storage.loadDeferred();
  const stored = loaded.payload;
  if (!stored) return;
  let kept = false;
  if (unsaved) {
    unsaved.updatedAt = new Date().toISOString();
    kept = await keepUnsavedCopy(unsaved, unsavedVersion);
  }
  // An edit made during the awaits above is kept too.
  let later = null;
  if (saveVersion !== unsavedVersion && (savePending || saveTimer)) {
    later = JSON.parse(JSON.stringify(state));
    later.updatedAt = new Date().toISOString();
    kept = (await keepUnsavedCopy(later, saveVersion)) || kept;
  }
  const lostEdit = unsaved || later;
  clearTimeout(saveTimer);
  saveTimer = null;
  savePending = false;
  reportUnsaved();
  state = Core.normalize(stored);
  loaded.adopt();
  ensureDaysThroughToday();
  editHistory = Core.createEditHistory(100);
  resetSelection();
  render();
  loadOlderHistory();
  const updated = `Updated from ${pulledFrom}`;
  setSaveState(updated);
  toast(
    !lostEdit
      ? updated
      : kept
        ? `${updated}. An edit you made during the sync was kept as a recovery point (Settings → Recovery).`
        : `${updated}. An edit you made during the sync could not be kept.`,
  );
}
async function driveAction(action, control) {
  try {
    if (action === 'setup') {
      driveSetupOpen = true;
      refreshDriveUI();
      $('#drive-client-id')?.focus();
    } else if (action === 'cancel-setup') {
      driveSetupOpen = false;
      document.activeElement?.blur();
      refreshDriveUI();
    } else if (action === 'save-client') {
      const clientId = $('#drive-client-id')?.value.trim(),
        clientSecret = $('#drive-client-secret')?.value.trim();
      if (!clientId || !clientSecret) {
        toast('Enter both the client ID and the client secret');
        return;
      }
      const next = await Drive.setCredentials({ clientId, clientSecret });
      driveSetupOpen = false;
      document.activeElement?.blur();
      setDriveStatus(next);
      toast('Google client saved');
    } else if (action === 'connect') {
      toast('Finish signing in to Google in your browser');
      const result = await Drive.connect();
      setDriveStatus(result?.status || (await Drive.status()));
      toast(result?.action === 'error' ? result.error : 'Google Drive connected');
    } else if (action === 'disconnect') {
      const choice = await showDialog({
        title: 'Disconnect Google Drive?',
        message:
          'Chronus stops syncing on this computer. Your tracker stays here, and the copy in Google Drive stays there.',
        actions: [
          { label: 'Cancel', value: 'cancel', role: 'cancel' },
          { label: 'Disconnect', value: 'disconnect', role: 'destructive' },
        ],
      });
      if (choice !== 'disconnect') return;
      clearTimeout(driveSyncTimer);
      setDriveStatus(await Drive.disconnect());
      toast('Google Drive disconnected');
    } else if (action === 'forget') {
      // The sign-in is already gone; this only stops Chronus asking for it back.
      setDriveStatus(await Drive.disconnect());
      toast('Chronus won’t ask about Google Drive again');
    } else if (action === 'sync') {
      if (settingsDirty) {
        toast('Save or revert your settings changes first');
        return;
      }
      // Never sync over edits that didn't reach disk.
      if (!(await saveNow())) {
        toast('Your latest edit isn’t saved yet, so sync was skipped. Try again in a moment.');
        return;
      }
      await runDriveSync({ interactive: true });
    } else if (action === 'auto') {
      setDriveStatus(await Drive.setAutoSync(control.checked));
      if (control.checked) scheduleDriveSync(1000);
    }
  } catch (error) {
    setDriveStatus(await Drive.status().catch(() => driveStatus));
    toast(driveErrorText(error));
  }
}
async function initDrive() {
  if (!Drive) return;
  document.addEventListener('click', e => {
    const button = e.target.closest('button[data-drive]');
    if (button && !button.disabled) driveAction(button.dataset.drive, button);
  });
  document.addEventListener('change', e => {
    if (e.target.matches?.('input[data-drive="auto"]')) driveAction('auto', e.target);
  });
  document.addEventListener(
    'keydown',
    e => {
      if (e.key === 'Enter' && e.target.matches?.('#drive-client-id, #drive-client-secret')) {
        e.preventDefault();
        e.stopPropagation();
        driveAction('save-client');
      }
    },
    true,
  );
  Drive.onStatus(setDriveStatus);
  Drive.onApplied(applied => {
    pulledFrom = applied?.source === 'folder' ? 'the sync folder' : 'Google Drive';
    reloadAfterDrivePull();
  });
  window.addEventListener('focus', () => {
    if (Date.now() - driveLastRun > 60000) scheduleDriveSync(1000);
  });
  setInterval(() => {
    if (Date.now() - driveLastRun >= DRIVE_POLL_MS - 1000) scheduleDriveSync(0);
  }, DRIVE_POLL_MS);
  setDriveStatus(await Drive.status());
  scheduleDriveSync(2500);
}
async function boot() {
  const version = await Storage.version();
  if (version) document.querySelector('.brand-version').textContent = version;
  let payload = await Storage.load();
  const storedTrackerFound = Boolean(payload);
  if (!payload) payload = await Storage.loadInitial();
  state = Core.normalize(payload);
  window.ChronoPanels?.resolveDefaults(state.preferences, storedTrackerFound);
  ensureDaysThroughToday();
  currentView = state.preferences.startView;
  selectedPeriod = state.preferences.overviewPeriod;
  {
    const anchor = state.days.some(d => d.date === localDateKey()) ? new Date() : dateObj(Core.latestDate(state));
    selectedYear = anchor.getFullYear();
    selectedMonth = anchor.getMonth();
  }
  $$('.nav-button[data-view]').forEach(button => {
    const index = VIEW_ORDER.indexOf(button.dataset.view),
      name = button.dataset.view === 'settings' ? 'Settings' : button.textContent.trim();
    button.title = `${name} (${shortcutLabel(index >= 0 ? `Mod+${index + 1}` : 'Mod+,')})`;
  });
  render();
  requestAnimationFrame(() => document.body.classList.add('ready'));
  window.dispatchEvent(new Event('chrono:ready'));
  setTimeout(loadOlderHistory, 0);
  setTimeout(oneTimeBackupCleanup, 8000);
  initDrive().catch(() => {});
  showFirstRunCard(storedTrackerFound);
}
// A brand-new tracker gets a one-time welcome card (F-12). Dismissing it is saved, so it
// never comes back; an existing tracker never shows it.
async function showFirstRunCard(storedTrackerFound) {
  if (!window.ChronoFirstRun?.shouldShow({ storedTrackerFound, preferences: state.preferences })) return;
  const dataPath = (await Storage.dataPath?.().catch(() => '')) || '';
  window.ChronoFirstRun.show(document, {
    dataPath,
    onDismiss: () => {
      state.preferences.welcomeDismissed = true;
      save('Saving…');
    },
  });
}
// Start once every script in index.html has run: render() uses views that later scripts
// define (settings-view.js and others). In the app the first await in boot() is an IPC
// round trip, which hid this; in a browser with saved data it is not.
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => boot(), { once: true });
else boot();
