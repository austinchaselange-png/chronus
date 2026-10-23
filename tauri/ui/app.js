const Core = window.TimeTrackerCore, Storage = window.TimeTrackerStorage, EditorState = window.ChronoEditorState, Analysis = window.TimeTrackerAnalysis, TimelineLayout = window.TimeTrackerLayout, $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' }[c]));
const slotLabels = Array.from({ length: 48 }, (_, i) => { const h = Math.floor(i / 2); return `${h % 12 || 12}:${i % 2 ? '30' : '00'} ${h < 12 ? 'AM' : 'PM'}`; });
// ---------------------------------------------------------------------------
// Platform, icons, dialogs and appearance (v0.14 interface layer)
// ---------------------------------------------------------------------------
const platformName = window.desktop?.platform || (/Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent) ? 'darwin' : /Win/.test(navigator.platform || '') ? 'win32' : 'linux');
const isMac = platformName === 'darwin';
document.documentElement.dataset.platform = platformName;
// Shortcut labels follow the platform: ⌘C on macOS, Ctrl+C elsewhere.
function shortcutLabel(spec) {
    if (!spec)
        return '';
    if (!isMac)
        return spec.replace(/Mod/g, 'Ctrl').replace(/Opt/g, 'Alt');
    return spec.split('+').map(part => ({ Mod: '⌘', Ctrl: '⌃', Opt: '⌥', Alt: '⌥', Shift: '⇧', Enter: '↩', Delete: '⌫', Esc: 'esc', Tab: '⇥' }[part] || part)).join('');
}
const svgIcon = (body, size = 16) => `<svg class="icon" width="${size}" height="${size}" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
const ICONS = {
    plus: '<path d="M8 3.25v9.5M3.25 8h9.5"/>',
    layers: '<rect x="2.5" y="2.5" width="11" height="11" rx="2.5"/><path d="M2.9 13.1 13.1 2.9"/>',
    minusCircle: '<circle cx="8" cy="8" r="5.75"/><path d="M5.5 8h5"/>',
    swap: '<path d="M3 5.5h9.5M10 3l2.5 2.5L10 8M13 10.5H3.5M6 8l-2.5 2.5L6 13"/>',
    repeat: '<path d="M12.75 6.25A5 5 0 0 0 3.6 5.1M3.25 9.75a5 5 0 0 0 9.15 1.15"/><path d="M3.25 2.75v2.6h2.6M12.75 13.25v-2.6h-2.6"/>',
    check: '<path d="m3.5 8.5 3 3 6-7"/>',
    clock: '<circle cx="8" cy="8" r="5.75"/><path d="M8 4.75V8l2.25 1.5"/>',
    pencil: '<path d="M10.5 3.25 12.75 5.5 6 12.25l-3 .75.75-3z"/><path d="m9.25 4.5 2.25 2.25"/>',
    copy: '<rect x="5.25" y="5.25" width="8" height="8" rx="1.75"/><path d="M10.75 5.25V4.5a1.75 1.75 0 0 0-1.75-1.75H4.5A1.75 1.75 0 0 0 2.75 4.5V9a1.75 1.75 0 0 0 1.75 1.75h.75"/>',
    paste: '<rect x="3.25" y="3.5" width="9.5" height="10" rx="2"/><path d="M6 3.5V3a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v.5M5.75 7.5h4.5M5.75 10h3"/>',
    arrowRight: '<path d="M3 8h10M9.5 4.5 13 8l-3.5 3.5"/>',
    arrowDown: '<path d="M8 3v10M4.5 9.5 8 13l3.5-3.5"/>',
    trash: '<path d="M3 4.5h10M6.5 4.5V3.25h3V4.5M4.5 4.5l.6 8.1a1.25 1.25 0 0 0 1.25 1.15h3.3a1.25 1.25 0 0 0 1.25-1.15l.6-8.1"/>',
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
function showDialog({ title, message = '', detail = '', actions = [{ label: 'OK', value: true, role: 'default' }], tone = 'info' }) {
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
        const finish = value => { if (done)
            return; done = true; closeActiveDialog = null; scrim.classList.add('closing'); scrim.id = ''; document.removeEventListener('keydown', onKey, true); setTimeout(() => scrim.remove(), 140); previous?.focus?.({ preventScroll: true }); resolve(value); };
        const cancelAction = actions.find(action => action.role === 'cancel');
        const defaultAction = actions.find(action => action.role === 'default') || actions.at(-1);
        const onKey = event => {
            if (event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                finish(cancelAction ? cancelAction.value : false);
            }
            else if (event.key === 'Enter' && !event.target.closest?.('button')) {
                event.preventDefault();
                event.stopPropagation();
                finish(defaultAction.value);
            }
            else if (event.key === 'Tab') {
                const buttons = [...scrim.querySelectorAll('button')], index = buttons.indexOf(document.activeElement);
                event.preventDefault();
                buttons[(index + (event.shiftKey ? -1 : 1) + buttons.length) % buttons.length]?.focus();
            }
            else
                event.stopPropagation();
        };
        document.addEventListener('keydown', onKey, true);
        closeActiveDialog = () => finish(cancelAction ? cancelAction.value : false);
        scrim.querySelectorAll('[data-dialog-index]').forEach(button => button.onclick = () => finish(actions[Number(button.dataset.dialogIndex)].value));
        scrim.querySelector('.button.primary, .button.destructive, button')?.focus({ preventScroll: true });
    });
}
const alertDialog = (title, message = '', detail = '') => showDialog({ title, message, detail, tone: 'warning', actions: [{ label: 'OK', value: true, role: 'default' }] });
const confirmDialog = (title, message, confirmLabel = 'OK', destructive = false) => showDialog({ title, message, tone: destructive ? 'warning' : 'info', actions: [{ label: 'Cancel', value: false, role: 'cancel' }, { label: confirmLabel, value: true, role: destructive ? 'destructive' : 'default' }] });
// Near-black activity colours (Sleep is #242424) vanish against the dark window, so
// dark appearance draws them lifted toward graphite. Stored colours never change.
const uiColorCache = new Map();
// Only #rrggbb ever reaches a style attribute; anything else falls back.
const hexColor = (v, fallback = '') => typeof v === 'string' && /^#[\da-f]{6}$/i.test(v) ? v : fallback;
// Code text is chosen for contrast against the colour actually drawn, so any
// activity colour stays legible (stored colours are never changed).
const readableTextCache = new Map();
function readableText(hex) {
    if (readableTextCache.has(hex))
        return readableTextCache.get(hex);
    const m = /^#([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(hex);
    let out = '#ffffff';
    if (m) {
        const lin = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
        const L = 0.2126 * lin(parseInt(m[1], 16)) + 0.7152 * lin(parseInt(m[2], 16)) + 0.0722 * lin(parseInt(m[3], 16));
        const whiteContrast = 1.05 / (L + 0.05), darkContrast = (L + 0.05) / 0.05;
        out = whiteContrast >= darkContrast ? '#ffffff' : '#000000';
    }
    readableTextCache.set(hex, out);
    return out;
}
function uiColor(hex) {
    hex = hexColor(hex);
    if (!hex || document.documentElement.dataset.theme !== 'dark')
        return hex;
    if (uiColorCache.has(hex))
        return uiColorCache.get(hex);
    let out = hex;
    const m = /^#([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(hex);
    if (m) {
        const [r, g, b] = m.slice(1).map(x => parseInt(x, 16)), lin = v => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; };
        if (.2126 * lin(r) + .7152 * lin(g) + .0722 * lin(b) < .045)
            out = '#' + [r, g, b].map((v, i) => Math.round(v * .55 + [142, 142, 147][i] * .45).toString(16).padStart(2, '0')).join('');
    }
    uiColorCache.set(hex, out);
    return out;
}
const darkQuery = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
function resolvedTheme() {
    const choice = state?.preferences?.appearance || 'system';
    if (choice === 'light' || choice === 'dark')
        return choice;
    return darkQuery?.matches === false ? 'light' : 'dark';
}
let lastAppearanceSent = null;
function applyTheme() {
    const theme = resolvedTheme();
    if (document.documentElement.dataset.theme === theme)
        return;
    document.documentElement.dataset.theme = theme;
    try {
        localStorage.setItem('chrono-theme', theme);
    }
    catch { }
    document.documentElement.style.colorScheme = theme;
    const appearance = state?.preferences?.appearance || 'system';
    if (appearance !== lastAppearanceSent) {
        lastAppearanceSent = appearance;
        try {
            window.desktop?.setAppearance?.(appearance);
        }
        catch { }
    }
}
darkQuery?.addEventListener?.('change', () => { if (state) {
    applyTheme();
    render();
} });
let state, currentView = 'tracker', selectedMonth = 8, selectedPeriod = 'Last 7 Days', analysisMode = 'PERCENT', paintedSelection = new Set(), paintedBoundary = new Map(), paintedActiveKey = null, visibleGridDaysCache = null, visibleGridDaysCacheGrid = null, selectionUICount = null, saveTimer, saveQueue = Promise.resolve(), saveVersion = 0, savePending = false, pickerPurpose = 'primary', selectionCache = null, selectionCacheGrid = null, dayIndexSource = null, dayIndexCache = null, slotElementIndex = new Map();
const editorState = EditorState.create();
function dispatchEditor(action) { const next = EditorState.reduce(editorState, action); if (next !== editorState) {
    if (next.anchorCell !== editorState.anchorCell || next.extentCell !== editorState.extentCell)
        selectionCache = null;
    Object.assign(editorState, next);
} return editorState; }
function selectionForCurrentGrid() { const grid = $('.time-grid'); if (selectionCache === null || selectionCacheGrid !== grid) {
    selectionCacheGrid = grid;
    selectionCache = new Set(EditorState.selectionKeys(editorState, visibleGridDays(), Core.SLOT_COUNT));
} return selectionCache; }
function setRangeFromKeys(keys) { const days = visibleGridDays(), bounds = EditorState.rangeFromKeys(keys, days); if (bounds)
    dispatchEditor({ type: 'SET_RANGE', anchor: bounds.anchor, extent: bounds.current });
else
    dispatchEditor({ type: 'CLEAR_SELECTION' }); selectionCacheGrid = $('.time-grid'); selectionCache = new Set(EditorState.selectionKeys(editorState, days, Core.SLOT_COUNT)); }
Object.defineProperties(window, {
    selection: { configurable: false, get: selectionForCurrentGrid, set: value => setRangeFromKeys(value || []) },
    selectionBounds: { configurable: false, get: () => EditorState.selectionBounds(editorState), set: value => value ? dispatchEditor({ type: 'SET_RANGE', anchor: value.anchor, extent: value.current }) : dispatchEditor({ type: 'CLEAR_SELECTION' }) },
    activePoint: { configurable: false, get: () => editorState.activeCell, set: value => dispatchEditor({ type: 'SET_ACTIVE_CELL', point: value }) },
    dragState: { configurable: false, get: () => editorState.dragSession, set: value => value ? dispatchEditor({ type: 'BEGIN_SELECTION', anchor: value.anchor, extent: value.current, pointerId: value.pointerId, dragSession: value }) : dispatchEditor({ type: 'END_SELECTION' }) },
    hoveredCell: { configurable: false, get: () => editorState.hoverCell, set: cell => dispatchEditor({ type: 'SET_HOVER', cell }) },
    quickEntry: { configurable: false, get: () => editorState.quickEntry, set: value => value ? dispatchEditor({ type: editorState.quickEntry ? 'UPDATE_QUICK_ENTRY' : 'BEGIN_QUICK_ENTRY', value }) : dispatchEditor({ type: 'END_QUICK_ENTRY' }) },
    fillState: { configurable: false, get: () => editorState.fillPreview, set: value => value ? dispatchEditor({ type: editorState.fillPreview ? 'UPDATE_FILL' : 'BEGIN_FILL', value, pointerId: value.pointerId }) : dispatchEditor({ type: 'END_FILL' }) },
    internalClipboard: { configurable: false, get: () => editorState.copiedRange, set: value => dispatchEditor({ type: 'SET_CLIPBOARD', value }) },
    assignmentMode: { configurable: false, get: () => editorState.assignmentMode, set: value => dispatchEditor({ type: 'SET_ASSIGNMENT_MODE', value }) },
    editHistory: { configurable: false, get: () => editorState.editHistory, set: value => dispatchEditor({ type: 'SET_HISTORY', value }) },
});
editorState.editHistory = Core.createEditHistory(100);
// Code → category, rebuilt whenever the category list is replaced or resized.
let catMapSource = null, catMapLength = -1, catMap = new Map();
const cat = code => { if (code == null)
    return undefined; if (state.categories !== catMapSource || state.categories.length !== catMapLength) {
    catMapSource = state.categories;
    catMapLength = state.categories.length;
    catMap = new Map();
    for (const c of state.categories)
        if (!catMap.has(c.code))
            catMap.set(c.code, c);
} return catMap.get(String(code)); };
const dateObj = d => new Date(`${d}T12:00:00`);
// Intl formatters are costly to create; build each once and reuse it for every row.
const FORMAT = { short: new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }), weekday: new Intl.DateTimeFormat(undefined, { weekday: 'short' }), long: new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }) };
const dateLabel = d => FORMAT.short.format(dateObj(d));
const localDateKey = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
let toastTimer = null;
// The tracker grows with the calendar: days through the end of the current year are
// added when needed, and the view refreshes when the date changes while Chrono is open.
function emptyDay(date) { return { date, slots: Array(Core.SLOT_COUNT).fill(null), secondarySlots: Array(Core.SLOT_COUNT).fill(null), notes: Array(Core.SLOT_COUNT).fill(null), planned: Array(Core.SLOT_COUNT).fill(false), mood: null, energy: null, legacyMood: null }; }
function ensureDaysThroughToday() {
    const today = localDateKey();
    let last = state.days.map(d => d.date).sort().at(-1);
    if (!last) {
        // An empty tracker starts with the current calendar year.
        last = `${today.slice(0, 4)}-01-01`;
        state.days.push(emptyDay(last));
    }
    else if (today <= last)
        return false;
    const endOfYear = `${today.slice(0, 4)}-12-31`, cursor = dateObj(last);
    for (;;) {
        cursor.setDate(cursor.getDate() + 1);
        const key = localDateKey(cursor);
        if (key > endOfYear)
            break;
        state.days.push(emptyDay(key));
    }
    state.days.sort((a, b) => a.date < b.date ? -1 : 1);
    dayIndexSource = null;
    return true;
}
// Planning ahead: Range can reach past the end of the year, up to a year from today.
// The empty days it needs are added the same way the calendar adds new days.
function ensureDaysThrough(date) {
    const cap = addMonthsKey(localDateKey(), 12), target = date > cap ? cap : date;
    const last = state.days.map(d => d.date).sort().at(-1);
    if (!last || last >= target)
        return false;
    const cursor = dateObj(last);
    for (;;) {
        cursor.setDate(cursor.getDate() + 1);
        const key = localDateKey(cursor);
        if (key > target)
            break;
        state.days.push(emptyDay(key));
    }
    dayIndexSource = null;
    return true;
}
function addDaysKey(key, n) { const d = dateObj(key); d.setDate(d.getDate() + n); return localDateKey(d); }
function addMonthsKey(key, n) { const d = dateObj(key), day = d.getDate(); d.setDate(1); d.setMonth(d.getMonth() + n); d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate())); return localDateKey(d); }
let renderedDay = localDateKey();
function checkDayRollover() {
    const today = localDateKey();
    if (!state || today === renderedDay)
        return;
    ensureDaysThroughToday();
    // Only mark the day as handled once the grid has actually been redrawn;
    // a busy moment (open note, dialog, drag) retries on the next tick.
    const busy = dragState || fillState || document.querySelector('#note-sheet, #mood-popover, #chrono-dialog, #cell-context-menu, #quick-entry') || settingsDirty;
    if (busy)
        return;
    renderedDay = today;
    render();
}
window.addEventListener('focus', checkDayRollover);
document.addEventListener('visibilitychange', () => { if (!document.hidden)
    checkDayRollover(); });
setInterval(checkDayRollover, 60000);
let selectedYear = new Date().getFullYear();
function toast(m) { const e = $('#toast'); clearTimeout(toastTimer); e.textContent = m; e.classList.remove('show'); void e.offsetWidth; e.classList.add('show'); toastTimer = setTimeout(() => e.classList.remove('show'), 2000); }
function setSaveState(message) { const indicator = $('#save-state'); indicator.textContent = message; indicator.dataset.status = /failed/i.test(message) ? 'error' : /saving|restoring|syncing/i.test(message) ? 'pending' : 'saved'; indicator.title = message; refreshDriveIndicator(); }
function applyPreferences() {
    const zoom = TimelineLayout.clampZoom(state.preferences.timelineZoom);
    const profile = ['compact', 'balanced', 'glance'].includes(state.preferences.layoutProfile) ? state.preferences.layoutProfile : 'balanced';
    const size = TimelineLayout.cellSize(zoom, profile);
    const textScale = Math.max(80, Math.min(140, Number(state.preferences.textScale) || 100)) / 100;
    // Only touch values that changed: rewriting root variables restyles the whole page.
    const root = document.documentElement, setVar = (el, name, value) => { if (el.style.getPropertyValue(name) !== String(value)) el.style.setProperty(name, value); }, setData = (name, value) => { if (document.body.dataset[name] !== value) document.body.dataset[name] = value; };
    setVar(root, '--accent', state.preferences.accent);
    for (const name of ['--timeline-cell-size', '--cell-size', '--row'])
        setVar(root, name, size + 'px');
    cellHeightCap = size;
    setVar(root, '--chrono-code-size', TimelineLayout.PROFILES[profile].codeSize + 'px');
    setVar(document.body, '--chrono-rail-width', Math.max(180, Math.min(520, Number(state.preferences.activityRailWidth) || 240)) + 'px');
    setVar(root, '--text-scale', String(textScale));
    for (const value of [8, 9, 10, 11, 12, 13, 14, 15, 20])
        setVar(root, '--text-' + value, value * textScale + 'px');
    setData('compactNav', String(state.preferences.compactNav));
    setData('shadeToday', String(state.preferences.shadeToday !== false));
    setData('layoutProfile', profile);
    setData('activityRail', state.preferences.showActivityRail === false ? 'hidden' : 'visible');
    setData('page', currentView);
    $('#app').classList.toggle('full-width', ['tracker', 'range', 'monthly', 'analysis'].includes(currentView));
    $('#app').classList.toggle('grid-view', ['tracker', 'range', 'monthly'].includes(currentView));
    applyTheme();
    fitCells();
    scheduleViewportFit();
}
// Cells always fill the timeline's width: the 48 half-hours share whatever room the
// window, sidebar, calendar and activities pane leave, and refit whenever that room
// changes. Row height follows the Row height setting, but a cell never gets much
// taller than it is wide.
const MIN_CELL_WIDTH = 13;
let cellHeightCap = 24, fitObserver = null, fitObserved = null, lastFit = '';
function fitCells() {
    const view = document.getElementById('tracker-scroll'), root = document.documentElement;
    if (!view || !state)
        return;
    if (fitObserved !== view) {
        fitObserver?.disconnect();
        fitObserved = view;
        if ('ResizeObserver' in window) {
            fitObserver = new ResizeObserver(() => requestAnimationFrame(() => { if (fitObserved?.isConnected) { fitCells(); renderFillHandle(); } }));
            fitObserver.observe(view);
        }
    }
    const css = getComputedStyle(root), fixed = ['--day-col', '--date-col', '--mood-col'].reduce((total, name) => total + (parseFloat(css.getPropertyValue(name)) || 0), 0);
    const width = Math.max(MIN_CELL_WIDTH, Math.floor((view.clientWidth - fixed - 4) / Core.SLOT_COUNT * 100) / 100);
    const height = Math.round(Math.max(16, Math.min(cellHeightCap, width * 1.2)) * 10) / 10;
    const key = `${width}/${height}`;
    if (key === lastFit)
        return;
    lastFit = key;
    root.style.setProperty('--slot-w', width + 'px');
    root.style.setProperty('--slot', height + 'px');
    const small = String(width < 18 || height < 18);
    if (document.body.dataset.zoomSmall !== small)
        document.body.dataset.zoomSmall = small;
}
// The timeline pane fills the window through flex layout (see chrono.css), so the
// grid scrolls internally without measuring. The fill handle still follows the
// selection when the window resizes.
let viewportFitFrame = null;
function scheduleViewportFit() {
    if (viewportFitFrame !== null)
        cancelAnimationFrame(viewportFitFrame);
    viewportFitFrame = requestAnimationFrame(() => { viewportFitFrame = null; if (typeof renderFillHandle === 'function' && state)
        renderFillHandle(); });
}
window.addEventListener('resize', scheduleViewportFit);
// Each grid view remembers where it was scrolled; a view opened for the first time
// lands on today (or the latest logged day) instead of the first of January.
const viewScroll = new Map();
const scrollMemoryKey = () => currentView === 'monthly' ? `monthly:${selectedYear}-${selectedMonth}` : currentView === 'range' ? `range:${rangeBounds().start}:${rangeBounds().end}` : currentView;
function rememberScroll() { const view = $('#tracker-scroll'); if (view)
    viewScroll.set(scrollMemoryKey(), { top: view.scrollTop, left: view.scrollLeft }); }
function restoreViewScroll() { const view = $('#tracker-scroll'); if (!view)
    return; const saved = viewScroll.get(scrollMemoryKey()); if (saved) {
    view.scrollTop = saved.top;
    view.scrollLeft = saved.left;
}
else
    scrollToToday('auto'); }
function scrollToToday(behavior = 'smooth') {
    const view = $('#tracker-scroll');
    if (!view)
        return;
    const row = document.querySelector(`[data-grid-date="${localDateKey()}"]`) || $$('[data-grid-date]').at(-1);
    if (!row)
        return;
    const head = view.querySelector('.grid-head')?.getBoundingClientRect().height || 0;
    // Range reads forward from today, so today sits at the top; Timeline ends at today,
    // so today sits low with the past week above it.
    const top = currentView === 'range' ? row.offsetTop - head - 10 : row.offsetTop - head - Math.max(0, (view.clientHeight - head) * 0.62);
    view.scrollTo({ top: Math.max(0, top), behavior });
    row.classList.remove('flash');
    void row.offsetWidth;
    if (behavior !== 'auto')
        row.classList.add('flash');
}
let closingInProgress = false;
let preparingToClose = false;
function save(m = 'Saving…', metadata = {}) { if (closingInProgress) {
    // Still recorded, so a flush that is running drains it; no timer during close.
    ++saveVersion;
    savePending = true;
    return;
} clearTimeout(saveTimer); const version = ++saveVersion; savePending = true; setSaveState(m); saveTimer = setTimeout(() => { saveTimer = null; persistPendingSave(version, metadata); }, 180); }
// Highest edit version already kept as a recovery point, so one edit is never kept twice.
let keptUnsavedVersion = 0;
async function keepUnsavedCopy(snapshot, version) { if (version <= keptUnsavedVersion)
    return true; keptUnsavedVersion = version; try {
    return !!await Storage.keepUnsavedEdits(snapshot);
}
catch {
    return false;
} }
async function persistPendingSave(version, metadata = {}) { const snapshot = JSON.parse(JSON.stringify(state)); snapshot.updatedAt = new Date().toISOString();
// The generation this snapshot was taken from travels with it through the queue.
const generation = Storage.currentGeneration?.(); if (Number.isInteger(generation)) metadata = { ...metadata, generation };
const operation = saveQueue.catch(() => { }).then(() => Storage.save(snapshot, metadata)); saveQueue = operation; try {
    const result = await operation;
    if (result?.cancelled) {
        // Refused because Drive replaced the tracker meanwhile: the edit is kept as a recovery point, not dropped.
        const kept = result.stale ? await keepUnsavedCopy(snapshot, version) : false;
        if (version === saveVersion) {
            savePending = false;
            const stored = await Storage.load() || await Storage.loadInitial();
            state = Core.normalize(stored);
            ensureDaysThroughToday();
            editHistory = Core.createEditHistory(100);
            resetSelection();
            render();
            setSaveState('Edit canceled — saved tracker restored');
            toast(kept ? `${result.message} It was kept as a recovery point (Settings → Recovery).` : result.message || 'Edit canceled');
        }
        return false;
    }
    if (version === saveVersion) {
        state.updatedAt = snapshot.updatedAt;
        if (result?.metadata)
            state._chrono = result.metadata;
        savePending = false;
        setSaveState(`Saved ${new Date(result?.savedAt || snapshot.updatedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`);
        if (currentView === 'settings')
            scheduleRecoveryPanelRefresh();
        scheduleDriveSync();
    }
    return true;
}
catch (error) {
    if (version === saveVersion)
        setSaveState('Save failed');
    return false;
} }
async function saveNow(message = 'Saving…', metadata = {}) {
    clearTimeout(saveTimer);
    saveTimer = null;
    await saveQueue.catch(() => { });
    // Drain: an edit made while a save is in flight must also reach disk.
    while (savePending) {
        clearTimeout(saveTimer);
        saveTimer = null;
        setSaveState(message);
        if (!await persistPendingSave(saveVersion, metadata))
            return false;
    }
    return true;
}
const restoreRevisionDirect = Storage.restoreRevision.bind(Storage);
Storage.restoreRevision = async (revisionId) => { if (!await saveNow('Saving before restore…'))
    throw new Error('Recovery restore stopped because the current tracker could not be saved.'); return restoreRevisionDirect(revisionId); };
function captureScrollPosition() { const view = $('#tracker-scroll'); return view ? { top: view.scrollTop, left: view.scrollLeft } : null; }
function restoreScrollPosition(position) { const view = $('#tracker-scroll'); if (!view || !position)
    return; view.scrollTop = position.top; view.scrollLeft = position.left; }
function dayByDate(date) { const days = state?.days || []; if (dayIndexSource !== days) {
    dayIndexSource = days;
    dayIndexCache = new Map(days.map(day => [day.date, day]));
} return dayIndexCache.get(date); }
function selectedCells() { return [...selection].map(k => { const [date, index] = k.split('|'); return { day: dayByDate(date), index: Number(index) }; }).filter(x => x.day); }
let visibleRowIndex = new Map();
function visibleGridDays() { const grid = $('.time-grid'); if (visibleGridDaysCache === null || visibleGridDaysCacheGrid !== grid) {
    visibleGridDaysCacheGrid = grid;
    visibleGridDaysCache = grid ? $$('[data-grid-date]').map(row => dayByDate(row.dataset.gridDate)).filter(Boolean) : [];
    visibleRowIndex = new Map(visibleGridDaysCache.map((day, index) => [day.date, index]));
} return visibleGridDaysCache; }
// A cell's row is its day's position among the rendered days, looked up by date so
// rows can be prepended without renumbering every cell.
function rowOfCell(cell) { visibleGridDays(); return visibleRowIndex.get(cell.dataset.key.slice(0, cell.dataset.key.indexOf('|'))) ?? 0; }
function pointForCell(cell) { return cell ? { row: rowOfCell(cell), slot: Number(cell.dataset.slot) } : null; }
// Keyboard navigation and entry must follow the explicit selection, never the
// cell the pointer happens to be hovering over. Hover is visual-only state.
function selectionPoint() { return activePoint || selectionBounds?.current || selectionBounds?.anchor || Core.selectionBoundsFromKeys(selection, visibleGridDays())?.current || null; }
function selectedPoint() { const days = visibleGridDays(); if (activePoint) {
    const day = days[activePoint.row], key = day ? `${day.date}|${activePoint.slot}` : null;
    if (key && selection.has(key))
        return activePoint;
} return selectionBounds?.current || selectionBounds?.anchor || Core.selectionBoundsFromKeys(selection, days)?.anchor || null; }
function setActivePoint(point) { activePoint = point ? { row: Number(point.row), slot: Number(point.slot) } : null; paintSelection(); }
function snapshotKeys(keys) { return [...new Set(keys)].map(key => { const [date, raw] = String(key).split('|'), day = dayByDate(date), index = Number(raw); return day && index >= 0 && index < Core.SLOT_COUNT ? { key, day, index, before: { slot: day.slots[index] ?? null, secondarySlot: day.secondarySlots?.[index] ?? null, note: day.notes[index] ?? null, planned: Boolean(day.planned?.[index]) } } : null; }).filter(Boolean); }
function updateHistoryControls() { const undo = $('#undo-edit'), redo = $('#redo-edit'); if (undo)
    undo.disabled = !editHistory.undo.length; if (redo)
    redo.disabled = !editHistory.redo.length; }
function performEdit({ label, affectedKeys, apply, recordHistory = true, persist = true, saveMetadata = {} }) {
    if (closingInProgress)
        return [];
    const snapshots = snapshotKeys(affectedKeys), categoriesBefore = state.categories.map(category => ({ ...category }));
    try {
        apply(snapshots);
        const changes = snapshots.map(item => ({ key: item.key, before: item.before, after: { slot: item.day.slots[item.index] ?? null, secondarySlot: item.day.secondarySlots?.[item.index] ?? null, note: item.day.notes[item.index] ?? null, planned: Boolean(item.day.planned?.[item.index]) } })).filter(change => change.before.slot !== change.after.slot || change.before.secondarySlot !== change.after.secondarySlot || change.before.note !== change.after.note || change.before.planned !== change.after.planned);
        for (const change of changes) {
            if (change.after.slot !== null && change.after.slot !== undefined && !cat(change.after.slot))
                throw new Error(`Edit contains unknown activity code “${change.after.slot}”.`);
            if (change.after.secondarySlot !== null && (!cat(change.after.secondarySlot) || !Core.validSecondary(change.after.slot, change.after.secondarySlot)))
                throw new Error('Edit contains an invalid secondary activity.');
            if (change.after.note !== null && typeof change.after.note !== 'string')
                throw new Error('Edit contains an invalid note.');
            if (typeof change.after.planned !== 'boolean')
                throw new Error('Edit contains an invalid planned flag.');
        }
        const categoriesChanged = JSON.stringify(categoriesBefore) !== JSON.stringify(state.categories);
        const changedKeys = new Set(changes.map(change => change.key));
        for (const item of snapshots)
            if (changedKeys.has(item.key))
                syncCell(item.day, item.index);
        if (recordHistory && (changes.length || categoriesChanged))
            Core.recordEdit(editHistory, { label, changes, metadata: categoriesChanged ? { categoriesBefore, categoriesAfter: state.categories.map(category => ({ ...category })) } : null });
        updateHistoryControls();
        if (persist && (changes.length || categoriesChanged))
            save('Saving…', saveMetadata);
        return changes;
    }
    catch (error) {
        for (const item of snapshots) {
            item.day.slots[item.index] = item.before.slot;
            Core.ensureSecondarySlots(item.day)[item.index] = item.before.secondarySlot;
            item.day.notes[item.index] = item.before.note;
            item.day.planned[item.index] = item.before.planned;
        }
        state.categories = categoriesBefore;
        for (const item of snapshots)
            syncCell(item.day, item.index);
        updateHistoryControls();
        throw error;
    }
}
function editChanges(keys, mutate, label) { return performEdit({ label, affectedKeys: keys, apply: mutate, persist: false }); }
function selectionKeysFromBounds(bounds, days = visibleGridDays()) { return bounds ? Core.rectangleKeys(days, bounds.anchor, bounds.current) : [...selection]; }
function noteTargetKeys() { const cells = selectedCells(); if (cells.length !== 1)
    return [...selection]; const only = cells[0], session = Core.sessionKeys({ days: state.days }, only.day.date, only.index); return session.length ? session : [`${only.day.date}|${only.index}`]; }
function updateSelectionUI() { const n = selection.size; if (n === selectionUICount)
    return; selectionUICount = n; const summary = $('#selection-summary'); if (summary) {
    // Update text in place: rebuilding the pill on every pointer move re-ran its layout.
    if (!summary.firstElementChild)
        summary.innerHTML = `<span class="selection-pill"><strong></strong><span></span><button type="button" id="clear-selection" class="pill-close" title="Deselect (esc)" aria-label="Deselect">${icon('close', 12)}</button></span><span class="selection-hint">Drag to select, then type a code</span>`;
    const hrs = n / 2, duration = hrs < 1 ? `${n * 30} min` : `${Number.isInteger(hrs) ? hrs : hrs.toFixed(1)} hr`;
    summary.classList.toggle('has-selection', n > 0);
    if (n) {
        summary.querySelector('.selection-pill strong').textContent = duration;
        summary.querySelector('.selection-pill > span').textContent = `${n} cell${n === 1 ? '' : 's'}`;
    }
} $('#selection-tray')?.classList.toggle('visible', n > 0); }
const cellByKey = key => { let cell = slotElementIndex.get(key); if (cell?.isConnected)
    return cell; slotElementIndex = new Map($$('.slot').map(item => [item.dataset.key, item])); return slotElementIndex.get(key) || null; }, selectionClasses = ['selected', 'selection-top', 'selection-right', 'selection-bottom', 'selection-left', 'active-cell'];
function selectionBoundaryClasses(bounds, days) { const classes = new Map(); if (!bounds)
    return classes; const r1 = Math.min(bounds.anchor.row, bounds.current.row), r2 = Math.max(bounds.anchor.row, bounds.current.row), c1 = Math.min(bounds.anchor.slot, bounds.current.slot), c2 = Math.max(bounds.anchor.slot, bounds.current.slot), add = (row, slot, name) => { const day = days[row]; if (!day)
    return; const key = `${day.date}|${slot}`; if (!selection.has(key))
    return; let names = classes.get(key); if (!names) {
    names = new Set();
    classes.set(key, names);
} names.add(name); }; for (let row = r1; row <= r2; row++) {
    add(row, c1, 'selection-left');
    add(row, c2, 'selection-right');
} for (let slot = c1; slot <= c2; slot++) {
    add(r1, slot, 'selection-top');
    add(r2, slot, 'selection-bottom');
} return classes; }
// One roving tab stop: the current cell carries tabindex 0, a full spoken name,
// and DOM focus whenever keyboard focus is already in the grid (or nowhere).
let focusedGridKey = null;
function cellSpokenName(key) { const [date, rawIndex] = key.split('|'), index = Number(rawIndex), day = state.days.find(d => d.date === date); if (!day)
    return ''; const v = day.slots[index], secondary = day.secondarySlots?.[index] ?? null, c = cat(v), split = v && v !== 'X' && Core.validSecondary(v, secondary), activity = split ? `${c?.name || v} and ${cat(secondary)?.name || secondary}` : c?.name || (v === 'X' ? 'Not tracked' : 'Unlogged'); return `${dateObj(date).toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' })}, ${slotLabels[index]}, ${activity}${day.planned?.[index] ? ', pre-planned' : ''}${day.notes[index] ? ', has note' : ''}`; }
function gridEntryCell() {
    const now = new Date(), slot = now.getHours() * 2 + (now.getMinutes() >= 30 ? 1 : 0);
    return cellByKey(`${localDateKey(now)}|${slot}`) || document.querySelector('.time-grid .grid-row:last-of-type .slot') || document.querySelector('.time-grid .slot');
}
function syncGridFocus(key) {
    const previous = focusedGridKey && cellByKey(focusedGridKey), next = key && cellByKey(key);
    if (previous && previous !== next) {
        previous.tabIndex = -1;
        previous.removeAttribute('aria-label');
    }
    focusedGridKey = next ? key : null;
    if (!next) {
        // No selection: still keep one cell reachable with Tab (now on today, else the latest row).
        const fallback = gridEntryCell();
        if (fallback) {
            if (fallback !== previous && previous) { previous.tabIndex = -1; previous.removeAttribute('aria-label'); }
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
function paintSelection() {
    for (const key of paintedSelection) {
        if (selection.has(key))
            continue;
        const cell = cellByKey(key);
        if (cell) {
            cell.classList.remove(...selectionClasses);
            cell.removeAttribute('aria-selected');
        }
    }
    for (const key of selection) {
        if (paintedSelection.has(key))
            continue;
        const cell = cellByKey(key);
        if (cell) {
            cell.classList.add('selected');
            cell.setAttribute('aria-selected', 'true');
        }
    }
    const days = visibleGridDays(), nextBoundary = selectionBoundaryClasses(dragState || selectionBounds, days);
    for (const [key, oldClasses] of paintedBoundary) {
        const cell = cellByKey(key);
        if (!cell)
            continue;
        const nextClasses = nextBoundary.get(key);
        for (const name of oldClasses)
            if (!nextClasses?.has(name))
                cell.classList.remove(name);
    }
    for (const [key, nextClasses] of nextBoundary) {
        const cell = cellByKey(key);
        if (!cell)
            continue;
        const oldClasses = paintedBoundary.get(key);
        for (const name of nextClasses)
            if (!oldClasses?.has(name))
                cell.classList.add(name);
    }
    const activeDay = activePoint && days[activePoint.row], nextActiveKey = activeDay ? `${activeDay.date}|${activePoint.slot}` : null, visibleActiveKey = nextActiveKey && selection.has(nextActiveKey) ? nextActiveKey : null;
    if (paintedActiveKey !== visibleActiveKey) {
        if (paintedActiveKey)
            cellByKey(paintedActiveKey)?.classList.remove('active-cell');
        if (visibleActiveKey)
            cellByKey(visibleActiveKey)?.classList.add('active-cell');
    }
    syncGridFocus(visibleActiveKey || (selection.size ? [...selection][0] : null));
    paintedSelection = selection;
    paintedBoundary = nextBoundary;
    paintedActiveKey = visibleActiveKey;
    renderFillHandle();
}
function updateRectangle(cell) { if (!dragState)
    return; const p = pointForCell(cell); if (dragState.current?.row === p.row && dragState.current?.slot === p.slot)
    return; if (p.row !== dragState.anchor.row || p.slot !== dragState.anchor.slot)
    dragState.moved = true; dragState.current = p; activePoint = p; selectionBounds = { anchor: dragState.anchor, current: p }; selection = new Set(Core.rectangleKeys(dragState.days, dragState.anchor, p)); paintSelection(); updateSelectionUI(); }
function finishDrag() { if (!dragState)
    return; dragState = null; paintSelection(); }
function resetSelection() { selection = new Set(); selectionBounds = null; dragState = null; fillState = null; activePoint = null; paintSelection(); updateSelectionUI(); }
function boundsForCurrentSelection() { return selectionBounds ? Core.selectionBounds(selectionBounds.anchor, selectionBounds.current) : Core.selectionBoundsFromKeys(selection, visibleGridDays()); }
function renderFillHandle() {
    let handle = document.querySelector('#fill-handle');
    if (fillState) {
        handle?.remove();
        return;
    }
    const bounds = boundsForCurrentSelection(), days = visibleGridDays();
    if (!bounds || !selection.size || !days.length || currentView === 'settings' || currentView === 'analysis' || currentView === 'dashboard') {
        handle?.remove();
        return;
    }
    const day = days[bounds.bottom], cell = day && cellByKey(`${day.date}|${bounds.right}`);
    if (!cell)
        return;
    if (!handle) {
        handle = document.createElement('button');
        handle.id = 'fill-handle';
        handle.className = 'fill-handle';
        handle.type = 'button';
        handle.title = 'Drag to repeat this selection';
        handle.setAttribute('aria-label', 'Drag to fill selection');
        document.body.appendChild(handle);
    }
    handle.onpointerdown = e => { if (e.button !== 0)
        return; e.preventDefault(); e.stopPropagation(); const source = boundsForCurrentSelection(); if (!source)
        return; fillState = { source, days: visibleGridDays(), target: source.current, pointerId: e.pointerId }; document.body.dataset.filling = 'true'; try {
        document.documentElement.setPointerCapture(e.pointerId);
    }
    catch { } };
    const rect = cell.getBoundingClientRect();
    handle.style.left = `${Math.max(0, rect.right - 4)}px`;
    handle.style.top = `${Math.max(0, rect.bottom - 4)}px`;
}
function beginFillAt(cell) { if (!fillState || !cell)
    return; const point = pointForCell(cell); if (fillState.target?.row === point.row && fillState.target?.slot === point.slot)
    return; const origin = { row: fillState.source.top, slot: fillState.source.left }; fillState.target = point; const preview = Core.rectangleKeys(fillState.days, origin, point); selection = new Set(preview); selectionBounds = { anchor: origin, current: point }; paintSelection(); updateSelectionUI(); }
function finishFill() { if (!fillState)
    return false; const fill = fillState; fillState = null; delete document.body.dataset.filling; const origin = { row: fill.source.top, slot: fill.source.left }, target = { anchor: origin, current: fill.target }, days = fill.days, bounds = Core.selectionBounds(target.anchor, target.current), keys = Core.rectangleKeys(days, target.anchor, target.current); const changes = performEdit({ label: 'Fill selection', affectedKeys: keys, apply: () => Core.fillRectangle(days, fill.source, target) }); selection = new Set(keys); selectionBounds = target; paintSelection(); updateSelectionUI(); if (changes.length)
    toast('Selection filled'); return true; }
const CLIPBOARD_PREFIX = 'CHRONO_CELLS_V2:', LEGACY_CLIPBOARD_PREFIX = 'CHRONO_CELLS_V1:';
function encodeClipboard(value) { return `${CLIPBOARD_PREFIX}${JSON.stringify({ width: value.width, height: value.height, rows: value.rows, categories: value.categories || [] })}`; }
function decodeClipboard(text) { const raw = String(text || ''), prefix = raw.startsWith(CLIPBOARD_PREFIX) ? CLIPBOARD_PREFIX : (raw.startsWith(LEGACY_CLIPBOARD_PREFIX) ? LEGACY_CLIPBOARD_PREFIX : null); if (prefix) {
    try {
        const value = JSON.parse(raw.slice(prefix.length));
        if (!Array.isArray(value.rows) || !value.rows.length)
            return null;
        if (value.categories !== undefined && !Array.isArray(value.categories))
            return null;
        // Clipboard text is untrusted: validate every field before it can reach state or markup.
        const isCode = code => typeof code === 'string' || (typeof code === 'number' && Number.isFinite(code));
        const colorPattern = /^#[\da-f]{6}$/i;
        const categories = (value.categories || []).map(category => {
            if (!category || typeof category !== 'object' || !isCode(category.code) || !String(category.code).trim()
                || ['name', 'group', 'notes'].some(key => category[key] !== undefined && typeof category[key] !== 'string')
                || ['color', 'textColor'].some(key => category[key] !== undefined && !colorPattern.test(String(category[key])))
                || (category.active !== undefined && typeof category.active !== 'boolean'))
                throw new Error('Invalid clipboard activity');
            const code = Core.normalizeCode(category.code);
            return { code, name: category.name || code, group: category.group || 'Other', color: category.color || '#636366', textColor: category.textColor || '#ffffff', active: category.active !== false, notes: category.notes || '' };
        });
        if (new Set(categories.map(category => category.code)).size !== categories.length)
            return null;
        const validCodes = new Set([...state.categories.map(category => category.code), ...categories.map(category => category.code)]);
        const rows = value.rows.map(row => {
            if (!Array.isArray(row) || row.length > Core.SLOT_COUNT)
                throw new Error('Invalid clipboard row');
            return row.map(cell => {
                if (cell !== null && (!cell || typeof cell !== 'object' || Array.isArray(cell)))
                    throw new Error('Invalid clipboard cell');
                const primary = cell?.slot, secondary = prefix === CLIPBOARD_PREFIX ? cell?.secondarySlot : null;
                if ([primary, secondary].some(code => code != null && !isCode(code))
                    || (cell?.note != null && typeof cell.note !== 'string')
                    || (cell?.planned != null && typeof cell.planned !== 'boolean' && cell.planned !== 0 && cell.planned !== 1))
                    throw new Error('Invalid clipboard cell values');
                const slot = primary === '' || primary == null ? null : Core.normalizeCode(primary);
                const secondarySlot = secondary === '' || secondary == null ? null : Core.normalizeCode(secondary);
                if ((slot !== null && !validCodes.has(slot)) || (secondarySlot !== null && !validCodes.has(secondarySlot)))
                    throw new Error('Invalid clipboard activity assignment');
                return { slot, secondarySlot, note: cell?.note ?? null, planned: Boolean(cell?.planned) };
            });
        });
        let width = 0;
        for (const row of rows) width = Math.max(width, row.length);
        return width ? { width, height: rows.length, rows, categories } : null;
    }
    catch {
        return null;
    }
} const lines = raw.trim().split(/\r?\n/); if (!raw.trim() || (!raw.includes('\t') && lines.length === 1))
    return null; const rows = lines.map(line => line.split('\t').map(value => { const code = value.trim(); return { slot: code === '' ? null : (cat(code) ? code : null), secondarySlot: null, note: null }; })); const width = Math.max(0, ...rows.map(row => row.length)); return width ? { width, height: rows.length, rows } : null; }
function systemClipboard() { try {
    const text = window.desktop?.clipboardReadText?.();
    return decodeClipboard(text) || (!text ? window.desktop?.clipboardReadCells?.() : null);
}
catch {
    return internalClipboard;
} }
function copySelection() { const bounds = boundsForCurrentSelection(), days = visibleGridDays(); if (!bounds || !selection.size || !days.length) {
    toast('Select time first');
    return null;
} internalClipboard = Core.copyRectangle(days, bounds); internalClipboard.source = bounds; internalClipboard.categories = state.categories.filter(c => internalClipboard.cells.some(cell => cell.slot === c.code || cell.secondarySlot === c.code)).map(c => ({ ...c })); try {
    window.desktop?.clipboardWriteCells?.(internalClipboard);
    window.desktop?.clipboardWriteText?.(encodeClipboard(internalClipboard));
}
catch { } toast(`${internalClipboard.width} × ${internalClipboard.height} copied`); return internalClipboard; }
function pasteSelection() { const clipboard = systemClipboard() || internalClipboard; if (!clipboard) {
    toast('Nothing compatible to paste');
    return false;
} const days = visibleGridDays(), point = selectedPoint(); if (!point || !selection.size || !days.length) {
    toast('Select a destination cell first');
    return false;
} internalClipboard = clipboard; const bounds = { anchor: point, current: { row: point.row + clipboard.height - 1, slot: point.slot + clipboard.width - 1 } }, keys = Core.rectangleKeys(days, bounds.anchor, bounds.current), changes = performEdit({ label: 'Paste selection', affectedKeys: keys, apply: () => { for (const category of clipboard.categories || [])
        if (category?.code && !cat(category.code))
            state.categories.push({ ...category }); Core.pasteRectangle(days, point, clipboard); } }); selection = new Set(keys); selectionBounds = bounds; activePoint = point; hoveredCell = null; paintSelection(); updateSelectionUI(); if (changes.length)
    toast(`${clipboard.width} × ${clipboard.height} pasted`);
else
    toast('Paste made no changes'); return true; }
function fillSelection(direction = 'down', sourceOverride = null, targetOverride = null) {
    const days = visibleGridDays(), base = sourceOverride || boundsForCurrentSelection();
    if (!base || !selection.size || !days.length)
        return false;
    let source = sourceOverride, target = targetOverride;
    if (!source) {
        const b = Core.selectionBounds(base.anchor, base.current);
        if (direction === 'right') {
            source = { anchor: { row: b.top, slot: b.left }, current: { row: b.bottom, slot: b.left } };
            target = { anchor: { row: b.top, slot: b.left }, current: { row: b.bottom, slot: b.right } };
        }
        else {
            source = { anchor: { row: b.top, slot: b.left }, current: { row: b.top, slot: b.right } };
            target = { anchor: { row: b.top, slot: b.left }, current: { row: b.bottom, slot: b.right } };
        }
    }
    if (!target)
        target = targetOverride || base;
    const b = Core.selectionBounds(target.anchor, target.current), keys = Core.rectangleKeys(days, target.anchor, target.current), changes = performEdit({ label: direction === 'right' ? 'Fill right' : 'Fill down', affectedKeys: keys, apply: () => Core.fillRectangle(days, source, target) });
    selection = new Set(keys);
    selectionBounds = target;
    paintSelection();
    updateSelectionUI();
    if (changes.length)
        toast(direction === 'right' ? 'Filled right' : 'Filled down');
    return true;
}
function undoEdit() { const edit = Core.undoEdit(editHistory); if (!edit) {
    toast('Nothing to undo');
    return false;
} const scroll = captureScrollPosition(); const changeByKey = new Map(edit.changes.map(change => [change.key, change])); performEdit({ label: `Undo ${edit.label || 'edit'}`, affectedKeys: [...changeByKey.keys()], recordHistory: false, apply: items => { for (const item of items) {
        const change = changeByKey.get(item.key);
        if (change) {
            item.day.slots[item.index] = change.before.slot;
            Core.ensureSecondarySlots(item.day)[item.index] = change.before.secondarySlot ?? null;
            item.day.notes[item.index] = change.before.note;
            item.day.planned[item.index] = change.before.planned;
        }
    } if (edit.metadata?.categoriesBefore)
        state.categories = edit.metadata.categoriesBefore.map(category => ({ ...category })); } }); selection = new Set(changeByKey.keys()); selectionBounds = Core.selectionBoundsFromKeys(selection, visibleGridDays()); paintSelection(); updateSelectionUI(); restoreScrollPosition(scroll); updateHistoryControls(); toast(`Undid ${edit.label || 'edit'}`); return true; }
function redoEdit() { const edit = Core.redoEdit(editHistory); if (!edit) {
    toast('Nothing to redo');
    return false;
} const scroll = captureScrollPosition(); const changeByKey = new Map(edit.changes.map(change => [change.key, change])); performEdit({ label: `Redo ${edit.label || 'edit'}`, affectedKeys: [...changeByKey.keys()], recordHistory: false, apply: items => { for (const item of items) {
        const change = changeByKey.get(item.key);
        if (change) {
            item.day.slots[item.index] = change.after.slot;
            Core.ensureSecondarySlots(item.day)[item.index] = change.after.secondarySlot ?? null;
            item.day.notes[item.index] = change.after.note;
            item.day.planned[item.index] = change.after.planned;
        }
    } if (edit.metadata?.categoriesAfter)
        state.categories = edit.metadata.categoriesAfter.map(category => ({ ...category })); } }); selection = new Set(changeByKey.keys()); selectionBounds = Core.selectionBoundsFromKeys(selection, visibleGridDays()); paintSelection(); updateSelectionUI(); restoreScrollPosition(scroll); updateHistoryControls(); toast(`Redid ${edit.label || 'edit'}`); return true; }
function clearSelection() { resetSelection(); $('#floating-picker')?.classList.add('hidden'); closeQuickEntry(); }
function setZoom(value) { const next = Number(value); state.preferences.timelineZoom = Math.max(20, Math.min(150, Number.isFinite(next) ? next : 54)); applyPreferences(); $$('#grid-zoom,#settings-zoom').forEach(i => i.value = state.preferences.timelineZoom); $$('.zoom-value').forEach(e => e.textContent = `${state.preferences.timelineZoom}%`); save(); }
function bindRailResize() { if (window.__chronoRailResizeBound)
    return; window.__chronoRailResizeBound = true; let startX = 0, startWidth = 0, pointerId = null; const stop = e => { if (pointerId === null || e?.pointerId !== undefined && e.pointerId !== pointerId)
    return; pointerId = null; dispatchEditor({ type: 'END_RESIZE_RAIL' }); document.body.classList.remove('resizing-rail'); window.removeEventListener('pointermove', move, true); window.removeEventListener('pointerup', stop, true); window.removeEventListener('pointercancel', stop, true); window.removeEventListener('blur', stop); save(); paintSelection(); }; const move = e => { if (pointerId === null || e.pointerId !== pointerId)
    return; const width = Math.max(180, Math.min(Math.min(520, innerWidth * .55), startWidth + startX - e.clientX)); state.preferences.activityRailWidth = Math.round(width); document.body.style.setProperty('--chrono-rail-width', `${state.preferences.activityRailWidth}px`); }; const start = e => { if (e.button !== 0 || pointerId !== null)
    return; const handle = e.target.closest?.('#rail-resizer'); if (!handle)
    return; const rail = document.querySelector('.activity-rail'); if (!rail)
    return; pointerId = e.pointerId; startX = e.clientX; startWidth = rail.getBoundingClientRect().width; dispatchEditor({ type: 'BEGIN_RESIZE_RAIL', pointerId }); e.preventDefault(); e.stopPropagation(); document.body.classList.add('resizing-rail'); try {
    document.documentElement.setPointerCapture(pointerId);
}
catch { } window.addEventListener('pointermove', move, true); window.addEventListener('pointerup', stop, true); window.addEventListener('pointercancel', stop, true); window.addEventListener('blur', stop); }; document.addEventListener('pointerdown', start, true); }
function scrollToTodayOrLatest() { scrollToToday('auto'); }
// Adjacent half-hours with the same primary, secondary and planned state read as one
// continuous block. Edges are recomputed for an edited cell and its two neighbours.
function sameRun(day, a, b) { if (b < 0 || b >= Core.SLOT_COUNT)
    return false; const va = day.slots[a], vb = day.slots[b]; if (!va || va === 'X' || va !== vb)
    return false; return (day.secondarySlots?.[a] ?? null) === (day.secondarySlots?.[b] ?? null) && Boolean(day.planned?.[a]) === Boolean(day.planned?.[b]); }
const noteEnds = (day, index) => Boolean(day.notes[index]) && !(day.notes[index + 1] === day.notes[index] && sameRun(day, index, index + 1));
function runClasses(day, index) { const value = day.slots[index]; if (!value || value === 'X')
    return noteEnds(day, index) ? ' note-end' : ''; return `${sameRun(day, index, index - 1) ? '' : ' run-start'}${sameRun(day, index, index + 1) ? '' : ' run-end'}${noteEnds(day, index) ? ' note-end' : ''}`; }
function syncRunEdges(day, index) { for (const i of [index - 1, index, index + 1]) {
    if (i < 0 || i >= Core.SLOT_COUNT)
        continue;
    const cell = cellByKey(`${day.date}|${i}`);
    if (!cell)
        continue;
    const value = day.slots[i], filled = value && value !== 'X';
    cell.classList.toggle('run-start', Boolean(filled && !sameRun(day, i, i - 1)));
    cell.classList.toggle('run-end', Boolean(filled && !sameRun(day, i, i + 1)));
    cell.classList.toggle('note-end', noteEnds(day, i));
} }
function syncCell(day, index) { syncRunEdges(day, index); const cell = cellByKey(`${day.date}|${index}`); if (!cell)
    return; if (focusedGridKey === `${day.date}|${index}`)
    cell.setAttribute('aria-label', cellSpokenName(focusedGridKey)); const value = day.slots[index], secondary = day.secondarySlots?.[index] ?? null, category = cat(value), secondaryCategory = cat(secondary), filled = value && value !== 'X', split = filled && Core.validSecondary(value, secondary), planned = Boolean(day.planned?.[index]); cell.classList.toggle('filled', Boolean(filled)); cell.classList.toggle('split', Boolean(split)); cell.classList.toggle('slot-x', value === 'X'); cell.classList.toggle('has-note', Boolean(day.notes[index])); cell.classList.toggle('preplanned', planned); if (filled) {
    cell.style.setProperty('--cell-color', uiColor(category?.color) || '#636366');
    cell.style.setProperty('--cell-text', readableText(uiColor(category?.color) || '#636366'));
}
else {
    cell.style.removeProperty('--cell-color');
    cell.style.removeProperty('--cell-text');
} if (split)
    cell.style.setProperty('--secondary-color', uiColor(secondaryCategory?.color) || '#636366');
else
    cell.style.removeProperty('--secondary-color'); cell.innerHTML = state.preferences.showCodes ? (split ? `<span class="primary-code">${esc(value)}</span><span class="secondary-code">${esc(secondary)}</span>` : esc(value ?? '')) : ''; const description = split ? `${category?.name || value} and ${secondaryCategory?.name || secondary} (simultaneous)` : category?.name || (value === 'X' ? 'Not tracked' : 'Unlogged'); cell.title = `${slotLabels[index]} · ${description}${planned ? ' · Pre-planned' : ''}${day.notes[index] ? ' · Note' : ''}`; }
function assignSelection(code, planned = false) { if (!selection.size) {
    toast('Select time first');
    return;
} const cells = selectedCells(), keys = [...selection], scroll = captureScrollPosition(); performEdit({ label: planned ? 'Schedule activity' : 'Assign activity', affectedKeys: keys, apply: items => { for (const { day, index } of items) {
        day.slots[index] = code;
        Core.ensureSecondarySlots(day)[index] = null;
        day.planned[index] = Boolean(planned);
    } } }); Core.updateRecent(state, code); assignmentMode = 'actual'; pickerPurpose = 'primary'; closeQuickEntry(); $('#floating-picker')?.classList.add('hidden'); paintSelection(); restoreScrollPosition(scroll); toast(`${cells.length} block${cells.length === 1 ? '' : 's'} ${planned ? 'pre-planned' : 'updated'}`); }
function assignSecondary(code) { if (!selection.size)
    return toast('Select time first'); const keys = [...selection], eligible = selectedCells().every(({ day, index }) => Core.validSecondary(day.slots[index], code)); if (!eligible)
    return toast('Every selected cell needs a different primary activity'); const scroll = captureScrollPosition(); performEdit({ label: 'Assign secondary activity', affectedKeys: keys, apply: items => { for (const { day, index } of items)
        Core.ensureSecondarySlots(day)[index] = code; } }); const first = selectedCells()[0]; if (first)
    Core.updateRecentCombination(state, first.day.slots[first.index], code); pickerPurpose = 'primary'; $('#floating-picker')?.classList.add('hidden'); restoreScrollPosition(scroll); paintSelection(); toast(`Secondary activity added to ${keys.length} block${keys.length === 1 ? '' : 's'}`); }
function removeSecondary() { const keys = [...selection]; const changes = performEdit({ label: 'Remove secondary activity', affectedKeys: keys, apply: items => { for (const { day, index } of items)
        Core.ensureSecondarySlots(day)[index] = null; } }); if (changes.length)
    toast('Secondary activity removed'); }
function swapActivities() { const keys = [...selection]; if (!selectedCells().every(({ day, index }) => Core.validSecondary(day.slots[index], day.secondarySlots?.[index])))
    return toast('Every selected cell must contain two activities'); performEdit({ label: 'Swap primary and secondary activities', affectedKeys: keys, apply: items => { for (const { day, index } of items) {
        const secondary = day.secondarySlots[index];
        day.secondarySlots[index] = day.slots[index];
        day.slots[index] = secondary;
    } } }); const first = selectedCells()[0]; if (first)
    Core.updateRecentCombination(state, first.day.slots[first.index], first.day.secondarySlots[first.index]); toast('Primary and secondary swapped'); }
function applyCombination(primary, secondary, planned = false) { if (!selection.size)
    return toast('Select time first'); if (!cat(primary) || !cat(secondary) || !Core.validSecondary(primary, secondary))
    return toast('That combination is no longer available'); const keys = [...selection]; performEdit({ label: planned ? 'Schedule activity combination' : 'Assign activity combination', affectedKeys: keys, apply: items => { for (const { day, index } of items) {
        day.slots[index] = primary;
        Core.ensureSecondarySlots(day)[index] = secondary;
        if (!Array.isArray(day.planned))
            day.planned = Array(Core.SLOT_COUNT).fill(false);
        day.planned[index] = Boolean(planned);
    } } }); Core.updateRecentCombination(state, primary, secondary); assignmentMode = 'actual'; $('#floating-picker')?.classList.add('hidden'); pickerPurpose = 'primary'; paintSelection(); toast(`${cat(primary).name} + ${cat(secondary).name} ${planned ? 'pre-planned' : 'assigned'}`); }
function repeatLastAssignment() { const last = state.preferences.lastAssignment; if (!last?.primary || !cat(last.primary) || last.secondary && !cat(last.secondary))
    return toast('No recent assignment to repeat'); if (last.secondary)
    applyCombination(last.primary, last.secondary);
else
    assignSelection(last.primary); }
function confirmSelection() { if (!selection.size)
    return; const keys = [...selection], changes = performEdit({ label: 'Confirm planned time', affectedKeys: keys, apply: items => { for (const { day, index } of items)
        day.planned[index] = false; } }); if (changes.length)
    toast(`${changes.length} planned block${changes.length === 1 ? '' : 's'} confirmed`); }
function clearSelected() { if (!selection.size)
    return; paintSelection(); updateSelectionUI(); const keys = [...selection], scroll = captureScrollPosition(), cells = selectedCells(); performEdit({ label: 'Clear selection', affectedKeys: keys, apply: items => { for (const { day, index } of items) {
        day.slots[index] = null;
        Core.ensureSecondarySlots(day)[index] = null;
        day.notes[index] = null;
        day.planned[index] = false;
    } } }); closeQuickEntry(); restoreScrollPosition(scroll); toast(`${cells.length} block${cells.length === 1 ? '' : 's'} cleared`); }
function groupedActivities(q = '', withCombos = false) { const query = q.toLowerCase(), items = state.categories.filter(c => c.active && c.code !== 'X' && (c.name.toLowerCase().includes(query) || c.code.toLowerCase().includes(query))), groups = [...new Set(items.map(c => c.group))], recent = withCombos && pickerPurpose === 'primary' ? (state.preferences.recentCombinations || []).filter(pair => { const first = cat(pair.primary), second = cat(pair.secondary), text = `${first?.name || ''} ${second?.name || ''} ${pair.primary} ${pair.secondary}`.toLowerCase(); return first?.active && second?.active && (!query || text.includes(query)); }).slice(0, 5) : []; return (recent.length ? `<div class="activity-group">Recent combinations</div>${recent.map(pair => { const first = cat(pair.primary), second = cat(pair.secondary); return `<button class="activity-item combination-item" data-combination-primary="${esc(pair.primary)}" data-combination-secondary="${esc(pair.secondary)}"><span class="dual-swatch" style="--first:${uiColor(first.color)};--second:${uiColor(second.color)}"></span><span class="activity-name" title="${esc(first.name)} + ${esc(second.name)}">${esc(first.name)} + ${esc(second.name)}</span><span class="activity-code">${esc(pair.primary)}+${esc(pair.secondary)}</span></button>`; }).join('')}` : '') + groups.map(g => `<div class="activity-group">${esc(g)}</div>${items.filter(c => c.group === g).map(c => `<button class="activity-item" data-assign="${esc(c.code)}"><span class="swatch" style="background:${uiColor(c.color)}"></span><span class="activity-name" title="${esc(c.name)}">${esc(c.name)}</span><span class="activity-code">${esc(c.code)}</span></button>`).join('')}`).join(''); }
function picker() { return `<div id="floating-picker" class="floating-picker hidden" role="dialog" aria-labelledby="picker-mode"><div class="picker-top"><label class="search-field large">${icon('search')}<input id="picker-search" type="search" placeholder="Search activities or enter a code…" aria-label="Search activities"></label><div class="picker-mode" id="picker-mode">Choose activity</div></div><div class="activity-list" id="picker-list">${groupedActivities('', false)}</div></div>`; }
function openPicker(cell, mode = 'actual') { assignmentMode = mode === 'planned' ? 'planned' : 'actual'; pickerPurpose = mode === 'secondary' ? 'secondary' : 'primary'; const p = $('#floating-picker'), r = cell.getBoundingClientRect(), planned = mode === 'planned', secondary = mode === 'secondary'; $('#picker-mode').textContent = secondary ? 'Add secondary activity' : planned ? 'Pre-plan an activity' : 'Choose activity'; $('#picker-search').placeholder = secondary ? 'Type to choose the simultaneous activity…' : planned ? 'Search an activity to schedule…' : 'Search activities or enter a code…'; $('#picker-list').innerHTML = groupedActivities('', false); bindAssign(p); p.classList.toggle('planned-picker', planned); p.classList.toggle('secondary-picker', secondary); p.classList.remove('hidden'); p.style.left = `${Math.min(innerWidth - 326, Math.max(12, r.left - 120))}px`; p.style.top = `${Math.min(innerHeight - 410, Math.max(72, r.bottom + 8))}px`; $('#picker-search').value = ''; $('#picker-search').focus(); }
function closeCellContextMenu() { document.querySelector('#cell-context-menu')?.remove(); dispatchEditor({ type: 'CLOSE_CONTEXT_MENU' }); }
function contextMenuButton(action, iconName, label, detail = '', shortcut = '', options = {}) { return `<button class="cell-menu-item ${options.danger ? 'danger' : ''}" type="button" role="menuitem" data-context-action="${action}" ${options.disabled ? 'disabled aria-disabled="true"' : ''}><span class="cell-menu-icon">${icon(iconName)}</span><span class="cell-menu-copy">${esc(label)}</span>${shortcut ? `<kbd>${esc(shortcutLabel(shortcut))}</kbd>` : ''}</button>`; }
function openCellContextMenu(event, cell) { event.preventDefault(); finishDrag(); closeQuickEntry(); closeCellContextMenu(); $('#floating-picker')?.classList.add('hidden'); const point = pointForCell(cell), key = cell.dataset.key; dispatchEditor({ type: 'OPEN_CONTEXT_MENU', value: { key } }); if (!selection.has(key)) {
    selection = new Set([key]);
    selectionBounds = { anchor: point, current: point };
} activePoint = point; hoveredCell = null; paintSelection(); updateSelectionUI(); const cells = selectedCells(), first = cells[0], values = [...new Set(cells.map(({ day, index }) => day.slots[index] ?? null))], category = values.length === 1 ? cat(values[0]) : null, title = selection.size === 1 ? (category?.name || (values[0] === 'X' ? 'Not tracked' : 'Unlogged')) : `${selection.size} cells selected`, time = selection.size === 1 && first ? `${dateObj(first.day.date).toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' })} · ${slotLabels[first.index]}` : `${(selection.size / 2).toFixed(1)} hours`, notes = cells.filter(({ day, index }) => day.notes[index]).length, hasPlanned = cells.some(({ day, index }) => day.planned[index]), hasSecondary = cells.some(({ day, index }) => day.secondarySlots?.[index]), allSplit = cells.every(({ day, index }) => Core.validSecondary(day.slots[index], day.secondarySlots?.[index])), allEligible = cells.every(({ day, index }) => day.slots[index] && day.slots[index] !== 'X'), bounds = Core.selectionBounds(selectionBounds?.anchor || point, selectionBounds?.current || point), canPaste = Boolean(systemClipboard() || internalClipboard); document.body.insertAdjacentHTML('beforeend', `<section class="cell-context-menu" id="cell-context-menu" role="menu" aria-label="Cell actions"><header><span class="cell-menu-swatch ${category ? '' : 'is-empty'}" style="--menu-color:${uiColor(category?.color) || 'transparent'}"></span><div><strong>${esc(title)}</strong><small>${esc(time)}</small></div></header><div class="cell-menu-section">${contextMenuButton('assign', 'plus', 'Choose activity…', '', 'Enter')}${contextMenuButton('secondary', 'layers', hasSecondary ? 'Change secondary activity…' : 'Add secondary activity…', 'Full interval; simultaneous', 'Opt+S', { disabled: !allEligible })}${hasSecondary ? contextMenuButton('remove-secondary', 'minusCircle', 'Remove secondary activity') : ''}${contextMenuButton('swap', 'swap', 'Swap primary and secondary', '', '', { disabled: !allSplit })}${contextMenuButton('repeat', 'repeat', 'Repeat last assignment', '', 'Opt+R', { disabled: !state.preferences.lastAssignment })}${hasPlanned ? contextMenuButton('confirm', 'check', 'Mark plan as done') : contextMenuButton('planned', 'clock', 'Plan an activity…')}${contextMenuButton('note', 'pencil', notes ? 'Edit note…' : 'Add note…', '', 'Opt+N')}</div><div class="cell-menu-section">${contextMenuButton('event', 'flag', (state.events || []).some(e => e.date === first?.day.date) ? 'Add another event on this day…' : 'Add upcoming event…')}</div><div class="cell-menu-section">${contextMenuButton('copy', 'copy', 'Copy', `${bounds.cols} × ${bounds.rows} cells with notes`, 'Mod+C')}${contextMenuButton('paste', 'paste', 'Paste', '', 'Mod+V', { disabled: !canPaste })}${contextMenuButton('fill-right', 'arrowRight', 'Fill right', '', 'Mod+R', { disabled: bounds.cols < 2 })}${contextMenuButton('fill-down', 'arrowDown', 'Fill down', '', 'Mod+D', { disabled: bounds.rows < 2 })}</div><div class="cell-menu-section">${contextMenuButton('clear', 'trash', 'Clear', '', 'Delete', { danger: true })}</div></section>`); const menu = $('#cell-context-menu'); menu.style.left = `${Math.max(8, Math.min(innerWidth - menu.offsetWidth - 8, event.clientX))}px`; menu.style.top = `${Math.max(8, Math.min(innerHeight - menu.offsetHeight - 8, event.clientY))}px`; menu.querySelectorAll('[data-context-action]').forEach(button => button.onclick = e => { e.stopPropagation(); if (button.disabled)
    return; const action = button.dataset.contextAction; closeCellContextMenu(); if (action === 'assign')
    openPicker(cell, 'actual');
else if (action === 'secondary')
    openPicker(cell, 'secondary');
else if (action === 'remove-secondary')
    removeSecondary();
else if (action === 'swap')
    swapActivities();
else if (action === 'repeat')
    repeatLastAssignment();
else if (action === 'planned')
    openPicker(cell, 'planned');
else if (action === 'confirm')
    confirmSelection();
else if (action === 'note')
    openNoteEditor();
else if (action === 'copy')
    copySelection();
else if (action === 'paste')
    pasteSelection();
else if (action === 'fill-right')
    fillSelection('right');
else if (action === 'fill-down')
    fillSelection('down');
else if (action === 'event')
    openEventEditor({ date: first?.day.date, time: first ? `${String(Math.floor(first.index / 2)).padStart(2, '0')}:${first.index % 2 ? '30' : '00'}` : null, fromCell: selection.size === 1 });
else if (action === 'clear')
    clearSelected(); }); menu.querySelector('button:not([disabled])')?.focus({ preventScroll: true }); }
function quickMatches(query) { const q = query.trim().toLowerCase(); if (!q)
    return []; return state.categories.filter(c => c.active && c.code !== 'X' && (c.code.toLowerCase().startsWith(q) || c.name.toLowerCase().includes(q))).sort((a, b) => { const score = c => c.code.toLowerCase() === q ? 0 : c.name.toLowerCase() === q ? 1 : c.code.toLowerCase().startsWith(q) ? 2 : 3; return score(a) - score(b) || a.name.localeCompare(b.name); }).slice(0, 6); }
function closeQuickEntry() { if (quickEntry?.timer)
    clearTimeout(quickEntry.timer); quickEntry = null; document.querySelector('#quick-entry')?.remove(); }
function renderQuickEntry() {
    if (!quickEntry)
        return;
    const query = quickEntry.buffer.trim().toLowerCase(), matches = quickMatches(quickEntry.buffer), exact = matches.find(c => c.code.toLowerCase() === query), ambiguous = exact && state.categories.some(c => c.active && c.code !== exact.code && c.code.toLowerCase().startsWith(query));
    const namePrefix = state.categories.some(c => c.active && (c.name || '').toLowerCase().startsWith(query));
    if (exact && !ambiguous && !namePrefix) {
        commitQuickEntry(exact.code);
        return;
    }
    let pop = $('#quick-entry');
    if (!pop) {
        document.body.insertAdjacentHTML('beforeend', '<section class="quick-entry" id="quick-entry" role="status"></section>');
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
    pop.innerHTML = `<div class="quick-entry-line"><span class="quick-entry-caret"><strong>${esc(quickEntry.buffer)}</strong></span><small>${quickEntry.keys.size} cell${quickEntry.keys.size === 1 ? '' : 's'}</small></div><div class="quick-entry-matches">${matches.length ? matches.map((c, i) => `<button class="quick-match ${i === 0 ? 'active' : ''}" data-quick-code="${esc(c.code)}"><span class="swatch" style="background:${uiColor(c.color)}"></span><span>${esc(c.name)}</span><kbd>${esc(c.code)}</kbd></button>`).join('') : '<div class="quick-no-match">No matching activity</div>'}</div><div class="quick-entry-help"><span><kbd>${shortcutLabel('Enter')}</kbd> apply</span><span><kbd>${shortcutLabel('Tab')}</kbd> next</span><span><kbd>esc</kbd> cancel</span></div>`;
    pop.querySelectorAll('[data-quick-code]').forEach(button => button.onmousedown = e => { e.preventDefault(); commitQuickEntry(button.dataset.quickCode); });
    if (quickEntry.timer)
        clearTimeout(quickEntry.timer);
    if (exact && !ambiguous)
        quickEntry.timer = setTimeout(() => commitQuickEntry(exact.code), 180);
}
function startQuickEntry(character) { const target = selection.size ? cellByKey([...selection][0]) : null; if (!target)
    return false; const key = target.dataset.key; if (!selection.has(key)) {
    selection = new Set([key]);
    selectionBounds = { anchor: pointForCell(target), current: pointForCell(target) };
    paintSelection();
    updateSelectionUI();
} quickEntry = { buffer: character, keys: new Set(selection), anchor: target, timer: null }; renderQuickEntry(); return true; }
function appendQuickEntry(character) { if (!quickEntry)
    return startQuickEntry(character); quickEntry.buffer += character; renderQuickEntry(); return true; }
function commitQuickEntry(code) { if (!quickEntry)
    return false; const matches = quickMatches(quickEntry.buffer), choice = code ? cat(code) : (matches.find(c => c.code.toLowerCase() === quickEntry.buffer.trim().toLowerCase() || c.name.toLowerCase() === quickEntry.buffer.trim().toLowerCase()) || matches[0]); if (!choice) {
    toast('No matching activity');
    return false;
} selection = new Set(quickEntry.keys); assignSelection(choice.code); return true; }
let commitActiveNote = null;
// Hovering a noted half-hour shows its note in a small card, after a short pause.
let noteCardTimer = null;
function hideNoteCard() { clearTimeout(noteCardTimer); document.getElementById('note-card')?.remove(); }
function showNoteCard(cell) {
    const [date, i] = cell.dataset.key.split('|'), day = dayByDate(date), index = Number(i), note = day?.notes[index];
    if (!note || document.getElementById('note-sheet'))
        return;
    let left = index, right = index;
    while (left > 0 && day.notes[left - 1] === note) left--;
    while (right < Core.SLOT_COUNT - 1 && day.notes[right + 1] === note) right++;
    const keys = Array.from({ length: right - left + 1 }, (_, n) => `${date}|${left + n}`), act = noteActivity(keys);
    hideNoteCard();
    document.body.insertAdjacentHTML('beforeend', `<div class="note-card" id="note-card" role="tooltip"><div class="note-card-head"><span class="note-swatch" style="${act.color ? `background:${act.color}` : ''}"></span><strong>${esc(act.name)}</strong><span>${esc(`${slotLabels[left]}–${slotLabels[right + 1] || '12:00 AM'}`)}</span></div><p>${esc(note)}</p></div>`);
    const card = document.getElementById('note-card'), r = cell.getBoundingClientRect();
    card.style.left = `${Math.max(8, Math.min(innerWidth - card.offsetWidth - 8, r.left + r.width / 2 - card.offsetWidth / 2))}px`;
    card.style.top = `${r.top - card.offsetHeight - 8 < 48 ? r.bottom + 8 : r.top - card.offsetHeight - 8}px`;
}
document.addEventListener('mouseover', e => { const cell = e.target.closest?.('.time-grid .slot.has-note'); if (!cell) { if (!e.target.closest?.('#note-card')) hideNoteCard(); return; } if (document.getElementById('note-card')?.dataset.key === cell.dataset.key) return; clearTimeout(noteCardTimer); noteCardTimer = setTimeout(() => { if (cell.isConnected && cell.matches(':hover') && !dragState) { showNoteCard(cell); const card = document.getElementById('note-card'); if (card) card.dataset.key = cell.dataset.key; } }, 380); }, { passive: true });
document.addEventListener('pointerdown', hideNoteCard, true);
document.addEventListener('scroll', hideNoteCard, { capture: true, passive: true });
function closeNoteEditor() { commitActiveNote = null; document.querySelector('#note-sheet')?.remove(); dispatchEditor({ type: 'CLOSE_NOTE' }); }
// Notes. A note belongs to half-hours, so it can cover a whole block of the same
// activity or just part of it. The editor asks which: one cell or its whole block, and
// for a selection across several blocks, one shared note or a separate note per block.
function noteBlocks(keys) {
    // Groups keys into runs of adjacent half-hours with the same activity on the same day.
    const groups = [];
    for (const key of [...new Set(keys)].sort(compareCellKeys)) {
        const [date, i] = key.split('|'), index = Number(i), day = dayByDate(date), prev = groups.at(-1), last = prev?.keys.at(-1);
        const [lastDate, lastIndex] = last ? last.split('|') : [];
        if (prev && lastDate === date && Number(lastIndex) === index - 1 && day && (day.slots[index] ?? null) === (day.slots[index - 1] ?? null) && (day.secondarySlots?.[index] ?? null) === (day.secondarySlots?.[index - 1] ?? null))
            prev.keys.push(key);
        else
            groups.push({ keys: [key] });
    }
    return groups;
}
function compareCellKeys(a, b) { const [da, ia] = a.split('|'), [db, ib] = b.split('|'); return da === db ? Number(ia) - Number(ib) : da < db ? -1 : 1; }
function noteSpanLabel(keys) {
    const [date, i] = keys[0].split('|'), lastIndex = Number(keys.at(-1).split('|')[1]), sameDay = keys.every(k => k.startsWith(date + '|'));
    const hours = keys.length / 2, length = hours >= 1 ? `${hours % 1 ? hours.toFixed(1) : hours} hr` : '30 min';
    return sameDay ? `${dateLabel(date)} · ${slotLabels[Number(i)]}–${slotLabels[lastIndex + 1] || '12:00 AM'} · ${length}` : `${keys.length} half-hours`;
}
function noteActivity(keys) { const [date, i] = keys[0].split('|'), day = dayByDate(date), code = day?.slots[Number(i)], c = cat(code); return { name: code === 'X' ? 'Not tracked' : c?.name || 'Unlogged', color: c && code !== 'X' ? uiColor(c.color) : null }; }
function notesIn(keys) { return keys.map(key => { const [date, i] = key.split('|'); return { key, note: dayByDate(date)?.notes[Number(i)] || '' }; }); }
let noteScope = null;
function openNoteEditor(preferredScope) { const initial = selectedCells(); if (!initial.length) {
    toast('Select time first');
    return;
}
    const selectedKeys = initial.map(({ day, index }) => `${day.date}|${index}`).sort(compareCellKeys), single = selectedKeys.length === 1;
    const block = single ? noteTargetKeys().sort(compareCellKeys) : null, groups = single ? null : noteBlocks(selectedKeys);
    // Which choices make sense for this selection.
    // Within a block that holds several notes, "This note" is the stretch sharing the clicked half-hour's note.
    const run = single && block.length > 1 ? noteRuns(block).find(r => r.keys.includes(selectedKeys[0])).keys : null, mixedBlock = Boolean(run && run.length < block.length);
    const scopes = single ? (block.length > 1 ? (mixedBlock && run.length > 1 ? ['block', 'run', 'cell'] : ['block', 'cell']) : ['cell']) : (groups.length > 1 ? ['together', 'separate'] : ['together']);
    let scope = preferredScope && scopes.includes(preferredScope) ? preferredScope : null;
    if (!scope)
        scope = !single ? scopes[0] : !mixedBlock ? scopes[0] : run.length > 1 ? 'run' : 'cell';
    noteScope = scope;
    const sections = scope === 'block' ? [{ keys: block }] : scope === 'run' ? [{ keys: run }] : scope === 'cell' ? [{ keys: selectedKeys }] : scope === 'separate' ? groups : [{ keys: selectedKeys }];
    const targetKeys = sections.flatMap(section => section.keys);
    // Paint what the note will cover.
    selection = new Set(targetKeys);
    const bounds = Core.selectionBoundsFromKeys(selection, visibleGridDays());
    if (bounds)
        selectionBounds = bounds;
    paintSelection();
    updateSelectionUI();
    closeQuickEntry(); closeNoteEditor(); $('#floating-picker')?.classList.add('hidden');
    const draftKey = `chrono-note-draft:${scope}:${targetKeys.join(',')}`;
    dispatchEditor({ type: 'OPEN_NOTE', value: { keys: targetKeys, draftKey } });
    const scopeLabels = { block: `Whole block · ${block ? (block.length / 2 >= 1 ? `${block.length / 2} hr` : '30 min') : ''}`, run: `This note · ${run ? (run.length / 2 >= 1 ? `${run.length / 2} hr` : '30 min') : ''}`, cell: single ? 'Just this half-hour' : 'Just these', together: 'One note for all', separate: `Separate per block · ${groups?.length || 0}` };
    const scopeControl = scopes.length > 1 ? `<div class="segmented note-scope" role="radiogroup" aria-label="Note covers">${scopes.map(id => `<button type="button" role="radio" data-note-scope="${id}" aria-checked="${id === scope}" class="${id === scope ? 'active' : ''}">${esc(scopeLabels[id])}</button>`).join('')}</div>` : '';
    let draftIndex = 0;
    const field = (section, primary) => {
        const values = [...new Set(notesIn(section.keys).map(n => n.note))], mixed = values.length > 1, shared = mixed ? '' : values[0], key = draftIndex ? `${draftKey}#${draftIndex}` : draftKey, _next = draftIndex++, draft = sessionStorage.getItem(key);
        const act = noteActivity(section.keys);
        const head = scope === 'separate' ? `<div class="note-block-head"><span class="note-swatch" style="${act.color ? `background:${act.color}` : ''}"></span><strong>${esc(act.name)}</strong><span>${esc(noteSpanLabel(section.keys))}</span></div>` : '';
        // Different notes already inside the target are listed, so nothing is replaced unseen.
        const others = mixed ? `<div class="note-existing"><div class="note-existing-title">${scope === 'block' ? 'This block has separate notes. Typing a note below replaces them with one note; leave it empty to keep them.' : 'These half-hours have different notes. Typing a note below replaces them with one note; leave it empty to keep them.'}</div>${noteRuns(section.keys).filter(run => run.note).map(run => `<button type="button" class="note-existing-row" data-note-edit="${esc(run.keys.join(','))}"><span class="note-existing-time">${esc(slotLabels[Number(run.keys[0].split('|')[1])])}</span><span class="note-existing-text">${esc(run.note)}</span>${icon('chevronRight', 12)}</button>`).join('')}</div>` : '';
        return `<div class="note-field" data-section="${draftIndex - 1}">${head}${others}<textarea class="note-input"${primary ? ' id="note-text"' : ''} rows="${scope === 'separate' ? 2 : 4}" data-draft-key="${esc(key)}" data-initial-value="${esc(shared)}" placeholder="${scope === 'separate' ? 'Note for this block' : 'What did you do during this time?'}">${esc(draft ?? shared)}</textarea></div>`;
    };
    const title = scope === 'separate' ? `${groups.length} blocks` : noteActivity(targetKeys).name, act = noteActivity(targetKeys);
    document.body.insertAdjacentHTML('beforeend', `<section class="note-sheet note-popover" id="note-sheet" role="dialog" aria-labelledby="note-title"><div class="note-sheet-head"><div class="note-title-wrap">${scope !== 'separate' ? `<span class="note-swatch" style="${act.color ? `background:${act.color}` : ''}"></span>` : ''}<div><h2 id="note-title">${esc(title)}</h2><div class="eyebrow">${esc(scope === 'separate' ? `${targetKeys.length / 2} hr selected` : noteSpanLabel(targetKeys))}</div></div></div><button class="note-close" id="note-close" aria-label="Close">${icon('close', 14)}</button></div>${scopeControl}<div class="note-fields">${sections.map((section, i) => field(section, i === 0)).join('')}</div><div class="note-actions"><span class="note-hint"><kbd>${shortcutLabel('Enter')}</kbd> save · <kbd>${shortcutLabel('Mod+Enter')}</kbd> new line</span><button class="button" id="note-remove">${scope === 'separate' ? 'Remove all' : 'Remove'}</button><button class="button primary" id="note-save">Save</button></div></section>`);
    const sheet = $('#note-sheet'), anchor = cellByKey(targetKeys.at(-1)) || cellByKey(targetKeys[0]);
    const place = () => { if (!anchor) return; const r = anchor.getBoundingClientRect(), w = sheet.offsetWidth, h = sheet.offsetHeight; let left = r.right + 10; if (left + w > innerWidth - 10) left = Math.max(10, cellByKey(targetKeys[0])?.getBoundingClientRect().left - w - 10 || 10); sheet.style.left = `${Math.max(10, Math.min(innerWidth - w - 10, left))}px`; sheet.style.top = `${Math.max(52, Math.min(innerHeight - h - 10, r.top - 18))}px`; };
    place();
    const inputs = [...sheet.querySelectorAll('.note-input')];
    const commit = clear => { const valueFor = new Map(); sections.forEach((section, i) => {
        // A box left as it opened keeps its half-hours as they are, so a block's separate notes are never cleared by accident.
        if (!clear && inputs[i].value === inputs[i].dataset.initialValue) return;
        const value = clear ? null : (inputs[i].value.trim() || null); for (const key of section.keys) valueFor.set(key, value); });
    if (!valueFor.size) { inputs.forEach(input => sessionStorage.removeItem(input.dataset.draftKey)); closeNoteEditor(); return; }
    const scroll = captureScrollPosition(), changes = editChanges([...valueFor.keys()], items => { for (const { day, index } of items) {
        day.notes[index] = valueFor.get(`${day.date}|${index}`) ?? null;
        syncCell(day, index);
    } }, 'Session note'); inputs.forEach(input => sessionStorage.removeItem(input.dataset.draftKey)); closeNoteEditor(); restoreScrollPosition(scroll); if (changes.length)
        save(); const kept = [...valueFor.values()].some(Boolean); toast(clear || !kept ? 'Note removed' : sections.length > 1 ? `Saved ${sections.length} notes` : 'Note saved'); };
    commitActiveNote = () => commit(false);
    $('#note-close').onclick = closeNoteEditor;
    $('#note-remove').onclick = () => commit(true);
    $('#note-save').onclick = () => commit(false);
    sheet.querySelectorAll('[data-note-scope]').forEach(button => button.onclick = () => { if (button.dataset.noteScope === scope) return; const typed = inputs[0].value, carry = inputs.length === 1 && typed !== inputs[0].dataset.initialValue ? typed : null; selection = new Set(selectedKeys); openNoteEditor(button.dataset.noteScope); if (carry !== null && $('#note-text')) { $('#note-text').value = carry; $('#note-text').dispatchEvent(new Event('input', { bubbles: true })); } });
    sheet.querySelectorAll('[data-note-edit]').forEach(button => button.onclick = () => { selection = new Set([button.dataset.noteEdit.split(',')[0]]); openNoteEditor('cell'); });
    for (const input of inputs) {
        input.oninput = e => sessionStorage.setItem(e.currentTarget.dataset.draftKey, e.currentTarget.value);
        input.onkeydown = e => { if (e.key === 'Escape') {
            e.preventDefault();
            closeNoteEditor();
        }
        else if (e.key === 'Enter') {
            e.preventDefault();
            if (e.ctrlKey || e.metaKey) {
                const start = input.selectionStart, end = input.selectionEnd;
                input.setRangeText('\n', start, end, 'end');
                input.dispatchEvent(new Event('input', { bubbles: true }));
            }
            else
                commit(false);
        } };
    }
    inputs[0].focus(); }
// Consecutive half-hours that share one note, for listing a block's notes.
function noteRuns(keys) { const runs = []; for (const { key, note } of notesIn(keys)) { const prev = runs.at(-1); if (prev && prev.note === note) prev.keys.push(key); else runs.push({ note, keys: [key] }); } return runs; }
const signalValue = v => typeof v === 'number' && Number.isFinite(v) ? Math.max(-2, Math.min(2, v)) : null;
const signalText = v => v === null ? '—' : v > 0 ? `+${v}` : String(v);
function moodGlyph(day) { const mood = signalValue(day.mood), energy = signalValue(day.energy), x = (mood ?? 0) + 2, y = 2 - (energy ?? 0), color = mood === null ? '#73737a' : ['#ef6a6a', '#d89955', '#a1a1aa', '#62a0ea', '#57c785'][x]; return `<span class="mood-mini${mood === null && energy === null ? '' : ' is-set'}" aria-hidden="true"><i style="--mood-x:${x * 25}%;--energy-y:${y * 25}%;--mood-color:${color}"></i></span>`; }
function moodTitle(day) { return `Mood ${signalText(typeof day.mood === 'number' ? day.mood : null)} · Energy ${signalText(typeof day.energy === 'number' ? day.energy : null)}`; }
let moodTrigger = null;
function closeMoodEditor() { const popover = document.querySelector('#mood-popover'); if (!popover)
    return; const hadFocus = popover.contains(document.activeElement) || document.activeElement === document.body; popover.remove(); const trigger = moodTrigger; moodTrigger = null; if (hadFocus && trigger?.isConnected)
    trigger.focus({ preventScroll: true }); }
function openMoodEditor(date, anchor) { const day = state.days.find(d => d.date === date); if (!day)
    return; closeMoodEditor(); moodTrigger = anchor?.closest?.('button, [tabindex]') || anchor || null; const levels = [-2, -1, 0, 1, 2], labels = ['Very low', 'Low', 'Steady', 'Good', 'Very high'], currentMood = signalValue(day.mood), currentEnergy = signalValue(day.energy); document.body.insertAdjacentHTML('beforeend', `<section class="mood-popover" id="mood-popover" role="dialog" aria-label="Mood and energy check-in"><div class="mood-popover-head"><div><span class="eyebrow">${esc(dateLabel(date))}</span><strong>Mood and energy</strong></div><button class="note-close" data-mood-close aria-label="Close">${icon('close', 14)}</button></div><div class="mood-map-wrap"><span class="mood-axis mood-axis-high">High energy</span><span class="mood-axis mood-axis-low">Low energy</span><div class="mood-map">${[...levels].reverse().map(energy => levels.map(mood => `<button class="mood-choice ${currentMood === mood && currentEnergy === energy ? 'active' : ''}" data-mood-value="${mood}" data-energy-value="${energy}" title="Mood ${labels[mood + 2]} · Energy ${labels[energy + 2]}"><i style="--mood-color:${['#ef6a6a', '#d89955', '#a1a1aa', '#62a0ea', '#57c785'][mood + 2]}"></i></button>`).join('')).join('')}</div><div class="mood-axis-row"><span>Low mood</span><span>High mood</span></div></div><div class="mood-readout"><span>Mood <strong>${signalText(typeof day.mood === 'number' ? day.mood : null)}</strong></span><span>Energy <strong>${signalText(typeof day.energy === 'number' ? day.energy : null)}</strong></span></div><div class="mood-popover-actions"><span>One click records both.</span><button class="button" data-mood-clear>Clear</button></div></section>`); const pop = $('#mood-popover'), r = anchor.getBoundingClientRect(); pop.style.left = `${Math.max(10, Math.min(innerWidth - 286, r.right - 270))}px`; pop.style.top = `${Math.max(64, Math.min(innerHeight - pop.offsetHeight - 10, r.top - pop.offsetHeight / 2))}px`; pop.querySelectorAll('.mood-choice').forEach(button => button.onclick = e => { e.stopPropagation(); day.mood = Number(button.dataset.moodValue); day.energy = Number(button.dataset.energyValue); anchor.innerHTML = moodGlyph(day); anchor.title = moodTitle(day); closeMoodEditor(); save(); toast('Daily state recorded'); }); pop.querySelector('[data-mood-clear]').onclick = () => { day.mood = null; day.energy = null; anchor.innerHTML = moodGlyph(day); anchor.title = moodTitle(day); closeMoodEditor(); save(); toast('Daily state cleared'); }; pop.querySelector('[data-mood-close]').onclick = closeMoodEditor; pop.querySelector('.mood-choice')?.focus(); }
function niceMax(value) { if (value <= 0)
    return 1; const exp = Math.pow(10, Math.floor(Math.log10(value))), n = value / exp; return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * exp; }
function chartBar(values) {
    const max = niceMax(Math.max(1, ...values.map(v => v.value))), w = 640, h = 220, l = 30, r = 6, b = 26, t = 18, ih = h - t - b, iw = w - l - r;
    let s = `<svg class="chart chart-bar" viewBox="0 0 ${w} ${h}" role="img" aria-label="Daily tracked hours">`;
    [0, .5, 1].forEach(p => { const y = t + ih * (1 - p); s += `<line class="chart-grid${p === 0 ? ' baseline' : ''}" x1="${l}" x2="${w - r}" y1="${y}" y2="${y}"/><text class="chart-axis" x="${l - 8}" y="${y + 3.5}" text-anchor="end">${+(max * p).toFixed(1)}</text>`; });
    const slot = iw / Math.max(1, values.length), bw = Math.max(3, Math.min(34, slot * .58)), labelEvery = values.length > 14 ? Math.ceil(values.length / 10) : 1;
    values.forEach((v, i) => {
        const x = l + i * slot + (slot - bw) / 2, bh = Math.max(v.value > 0 ? 2 : 0, ih * v.value / max), y = t + ih - bh, rad = Math.min(bw / 2, 5, bh), last = i === values.length - 1;
        const d = bh ? `M${x},${t + ih} V${y + rad} Q${x},${y} ${x + rad},${y} H${x + bw - rad} Q${x + bw},${y} ${x + bw},${y + rad} V${t + ih} Z` : '';
        s += `<g class="bar-group${last ? ' is-latest' : ''}"><title>${esc(v.label)} · ${v.value.toFixed(1)} h</title>${d ? `<path class="bar" d="${d}"/>` : ''}${values.length <= 14 && v.value > 0 ? `<text class="bar-value" x="${x + bw / 2}" y="${y - 6}" text-anchor="middle">${v.value.toFixed(1)}</text>` : ''}<text class="chart-axis" x="${x + bw / 2}" y="${h - 8}" text-anchor="middle">${i % labelEvery ? '' : esc(v.label)}</text></g>`;
    });
    return s + '</svg>';
}
function chartLine(values, { w = 640, h = 200 } = {}) {
    const l = 30, r = 10, b = 24, t = 14, ih = h - t - b, iw = w - l - r, min = -5, max = 5;
    const px = i => l + (values.length < 2 ? iw / 2 : i / (values.length - 1) * iw), py = v => t + (max - Math.max(min, Math.min(max, v))) / (max - min) * ih;
    let s = `<svg class="chart chart-line" viewBox="0 0 ${w} ${h}" role="img" aria-label="Mood trend">`;
    [5, 0, -5].forEach(v => { s += `<line class="chart-grid${v === 0 ? ' baseline' : ''}" x1="${l}" x2="${w - r}" y1="${py(v)}" y2="${py(v)}"/><text class="chart-axis" x="${l - 8}" y="${py(v) + 3.5}" text-anchor="end">${v > 0 ? '+' + v : v}</text>`; });
    const pts = values.map((v, i) => `${px(i)},${py(v.value)}`).join(' ');
    const labelEvery = values.length > Math.floor(w / 80) ? Math.ceil(values.length / Math.floor(w / 80)) : 1;
    return s + (values.length > 1 ? `<polygon class="line-area" points="${px(0)},${py(0)} ${pts} ${px(values.length - 1)},${py(0)}"/><polyline class="line" points="${pts}"/>` : '') + values.map((v, i) => `<circle class="line-dot" cx="${px(i)}" cy="${py(v.value)}" r="3.5"><title>${esc(v.label)} · ${v.value > 0 ? '+' : ''}${v.value}</title></circle><text class="chart-axis" x="${px(i)}" y="${h - 6}" text-anchor="middle">${i % labelEvery ? '' : esc(v.label)}</text>`).join('') + '</svg>';
}
const periods = ['This Week', 'Last 7 Days', 'Last 30 Days', 'This Month', 'Custom Range', 'All Time'];
function viewDays() { if (selectedPeriod === 'Custom Range') rangeBounds(); return Analysis.periodDays(Core, state, selectedPeriod); }
function periodSelect() { return `<select id="period-select">${periods.map(p => `<option ${p === selectedPeriod ? 'selected' : ''}>${p}</option>`).join('')}</select>`; }
function rankRows(values, empty = 'Nothing logged in this period.', limit = Infinity) { if (!values.length)
    return `<div class="panel-empty">${empty}</div>`; const max = Math.max(1, ...values.map(v => v.value)), total = values.reduce((n, v) => n + v.value, 0) || 1; const shown = values.slice(0, limit), more = values.length - shown.length; return `<div class="rank-list">${shown.map(v => `<div class="rank-row" title="${esc(v.label)} · ${v.value.toFixed(1)} h · ${Math.round(v.value / total * 100)}%"><span class="swatch" style="background:${uiColor(v.color)}"></span><span class="rank-label">${esc(v.label)}</span><strong>${v.value.toFixed(1)}<small>h</small></strong><i class="rank-bar"><b style="width:${Math.max(1.5, v.value / max * 100)}%;background:${uiColor(v.color)}"></b></i></div>`).join('')}${more > 0 ? `<div class="rank-more">and ${more} more</div>` : ''}</div>`; }
function groupGoalRows(counts, days) { const rows = Analysis.groupGoalProgress(state.categories, state.goals, counts, days.length); if (!rows.length)
    return `<div class="panel-empty">Set weekly targets for activity groups in Settings.</div>`; return `<div class="goal-list">${rows.map(row => { const pct = row.targetHours ? row.actualHours / row.targetHours : 0, color = uiColor(state.categories.find(c => c.group === row.group && c.code !== 'X')?.color) || hexColor(state.preferences.accent, '#0a84ff'); return `<div class="goal-row ${pct >= 1 ? 'is-met' : ''}"><div class="goal-head"><span class="goal-name">${esc(row.group)}</span><span class="goal-figures"><strong>${row.actualHours.toFixed(1)}</strong> of ${row.targetHours.toFixed(1)} h</span></div><div class="goal-track" role="meter" aria-valuemin="0" aria-valuemax="${row.targetHours.toFixed(1)}" aria-valuenow="${row.actualHours.toFixed(1)}" aria-label="${esc(row.group)} goal"><b style="width:${Math.min(100, pct * 100)}%;--goal-color:${color}"></b></div><span class="goal-pct">${Math.round(pct * 100)}%</span></div>`; }).join('')}</div>`; }
function ringGauge(fraction, label) { const r = 22, c = 2 * Math.PI * r, f = Math.max(0, Math.min(1, fraction || 0)); return `<svg class="ring" viewBox="0 0 56 56" role="img" aria-label="${esc(label)}"><circle class="ring-track" cx="28" cy="28" r="${r}"/><circle class="ring-fill" cx="28" cy="28" r="${r}" stroke-dasharray="${(c * f).toFixed(2)} ${c.toFixed(2)}" transform="rotate(-90 28 28)"/></svg>`; }
function overviewDek(report) {
    // One plain-language sentence about the period, measured against waking time
    // only: sleep is excluded from the total, the productive share and the
    // "biggest block", because it would otherwise dominate every summary.
    // Same definition as the Analysis module: exactly the "Sleep" group.
    const sleepNames = new Set(state.categories.filter(c => c.group === 'Sleep').map(c => c.name));
    const sleepHours = report.sleepHours || 0;
    const awake = Math.max(0, report.hours - sleepHours), logged = report.loggedDays.length, days = report.days.length;
    if (!logged || !awake)
        return "<p class='overview-dek'>No waking time has been tracked in this window yet. Select a cell on the Timeline and type an activity code to begin.</p>";
    const fmt = v => (Math.round(v * 10) / 10).toFixed(1).replace(/\.0$/, '');
    const perDay = awake / logged;
    const share = Math.round(Math.min(1, report.productiveHours / awake) * 100);
    const top = (report.activities || []).find(a => !sleepNames.has(a.label));
    let text = logged === 1
        ? "On your one logged day you tracked <strong>" + fmt(awake) + " waking hours</strong>"
        : "Across " + logged + " logged days you tracked <strong>" + fmt(awake) + " waking hours</strong>, about " + fmt(perDay) + " hours a day";
    text += share > 0 ? ", and <span class='dek-accent'>" + share + "%</span> of that time was productive." : ".";
    if (top)
        text += " Your biggest block was <strong>" + esc(top.label) + "</strong>, at " + fmt(top.value) + " hours.";
    if (days > logged && logged / days < 0.5)
        text += " <span class='dek-note'>" + (days - logged) + " of the " + days + " days in this period have nothing logged.</span>";
    return "<p class='overview-dek'>" + text + "</p>";
}
function renderDashboardV3() {
    const report = Analysis.dashboard(Core, viewDays(), state.categories, state.goals, state.preferences.accent);
    const { days, counts, hours, loggedDays, completeDays, coverage, productiveHours, sleepHoursPerLoggedDay, longestCompleteStreak, averageMood, averageEnergy, moodEntries, energyEntries, activities, groups, dailyPoints, moodPoints, concurrentHours } = report;
    const sleep = report.sleepHours || 0, awake = hours - sleep, productiveShare = awake > 0 ? Math.min(1, productiveHours / awake) : 0;
    const range = days.length ? `${dateLabel(days[0].date)} – ${dateLabel(days.at(-1).date)}` : '';
    // Coverage and goals are measured over the dates the tracker holds. Say so when the calendar has gaps.
    const spanDays = days.length ? Math.round((dateObj(days.at(-1).date) - dateObj(days[0].date)) / 86400000) + 1 : 0, missingDates = Math.max(0, spanDays - days.length);
    const hero = (label, value, unit, foot, extra = '') => `<div class="metric metric-featured">${extra}<div class="kpi-label">${label}</div><div class="kpi-value">${value}<span class="kpi-unit">${unit}</span></div><div class="kpi-delta">${foot}</div></div>`;
    const stat = (label, value, foot) => `<div class="metric"><div class="kpi-label">${label}</div><div class="kpi-value">${value}</div><div class="kpi-delta">${foot}</div></div>`;
    const moodValue = averageMood === null ? '—' : signalText(Number(averageMood.toFixed(1))), energyValue = averageEnergy === null ? '—' : signalText(Number(averageEnergy.toFixed(1)));
    const metricMarkup = `<div class="overview-hero">${hero('Tracked', hours.toFixed(1), 'h', `${(hours / (loggedDays.length || 1)).toFixed(1)} h per logged day`)}${hero('Coverage', coverage.toFixed(0), '%', `of the ${days.length} day${days.length === 1 ? '' : 's'} in this period${missingDates ? ` · ${missingDates} date${missingDates === 1 ? '' : 's'} missing from the tracker` : ''}`, `<div class="metric-ring">${ringGauge(coverage / 100, 'Coverage')}</div>`)}${hero('Productive', productiveHours.toFixed(1), 'h', `${Math.round(productiveShare * 100)}% of logged waking time`, `<div class="metric-ring accent">${ringGauge(productiveShare, 'Productive share')}</div>`)}</div><div class="overview-stats">${stat('Complete days', completeDays, `of ${days.length}`)}${stat('Sleep', sleepHoursPerLoggedDay.toFixed(1) + '<small>h</small>', 'per logged day')}${stat('Mood', moodValue, `${moodEntries} check-in${moodEntries === 1 ? '' : 's'}`)}${stat('Energy', energyValue, `${energyEntries} check-in${energyEntries === 1 ? '' : 's'}`)}${stat('Best streak', longestCompleteStreak, 'complete days')}${stat('Concurrent', concurrentHours.toFixed(1) + '<small>h</small>', 'with two activities')}</div>`;
    const dailyMarkup = dailyPoints.length ? chartBar(dailyPoints.map(point => ({ label: dateLabel(point.date), value: point.value }))) : `<div class="panel-empty">No activity logged in this period.</div>`;
    const moodMarkup = moodPoints.length ? chartLine(moodPoints.map(point => ({ label: dateLabel(point.date), value: point.value })), { w: 340, h: 210 }) : `<div class="panel-empty">No mood check-ins yet. Click the dot at the end of a timeline row to add one.</div>`;
    return `<div class="page"><header class="page-head"><div><h1>Overview</h1><div class="page-sub">${esc(range)}</div></div><div class="toolbar">${periodSelect()}<button class="button" id="export-btn">Export…</button></div></header>${overviewDek(report)}<div class="overview-kpis">${metricMarkup}</div><div class="grid overview-main"><section class="panel"><div class="panel-head"><h2>Daily tracked hours</h2></div><div class="chart-wrap">${dailyMarkup}</div></section><section class="panel"><div class="panel-head"><h2>Time allocation</h2><span class="panel-meta">by group</span></div>${rankRows(groups)}</section></div><div class="grid overview-lower"><section class="panel"><div class="panel-head"><h2>Top activities</h2></div>${rankRows(activities, undefined, 8)}</section><section class="panel"><div class="panel-head"><h2>Goals</h2><span class="panel-meta">scaled to ${days.length} day${days.length === 1 ? '' : 's'}</span></div>${groupGoalRows(counts, days)}</section><section class="panel"><div class="panel-head"><h2>Mood trend</h2></div><div class="chart-wrap small-chart">${moodMarkup}</div></section></div></div>`;
}
function cellV3(day, row, i) { const v = day.slots[i], secondary = day.secondarySlots?.[i] ?? null, c = cat(v), secondaryCategory = cat(secondary), filled = v && v !== 'X', split = filled && Core.validSecondary(v, secondary), note = day.notes[i], planned = Boolean(day.planned?.[i]), description = split ? `${c?.name || v} and ${secondaryCategory?.name || secondary} (simultaneous)` : c?.name || (v === 'X' ? 'Not tracked' : 'Unlogged'), codes = state.preferences.showCodes ? (split ? `<span class="primary-code">${esc(v)}</span><span class="secondary-code">${esc(secondary)}</span>` : esc(v ?? '')) : ''; return `<div role="gridcell" tabindex="-1" class="slot ${i % 2 === 0 ? 'hour-start' : ''}${i % 12 === 0 ? ' quarter-start' : ''}${runClasses(day, i)} ${v === 'X' ? 'slot-x' : ''} ${filled ? 'filled' : ''} ${split ? 'split' : ''} ${note ? 'has-note' : ''} ${planned ? 'preplanned' : ''}" data-key="${day.date}|${i}" data-slot="${i}" title="${slotLabels[i]} · ${esc(description)}${planned ? ' · Pre-planned' : ''}${note ? ' · Note' : ''}" ${filled ? `style="--cell-color:${uiColor(c?.color) || '#636366'};--secondary-color:${uiColor(secondaryCategory?.color) || '#636366'};--cell-text:${readableText(uiColor(c?.color) || '#636366')}"` : ''}>${codes}</div>`; }
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
function timeAxisLabel(i) { if (i % 4)
    return ''; const h = i / 2; return h === 0 ? '12 AM' : h === 12 ? 'Noon' : String(h % 12); }
function gridRowsHTML(days, monthDividers = true, previousMonth = null) {
    const today = localDateKey(), eventsByDate = new Map();
    for (const e of state.events || [])
        eventsByDate.set(e.date, [...(eventsByDate.get(e.date) || []), e]);
    let lastMonth = previousMonth;
    return days.map(d => {
        const dayEvents = eventsByDate.get(d.date), eventAttrs = dayEvents ? ` style="--ev-color:${EVENT_KINDS[dayEvents[0].kind].color}" data-events="${esc(dayEvents.map(e => e.title).join(' · '))}"` : '';
        const date = dateObj(d.date), monthKey = d.date.slice(0, 7);
        let divider = '';
        if (monthDividers && monthKey !== lastMonth)
            divider = `<div class="month-divider" data-month="${monthKey}" aria-hidden="true"><span>${MONTH_NAMES[date.getMonth()]} <em>${date.getFullYear()}</em></span></div>`;
        lastMonth = monthKey;
        const weekday = date.getDay(), weekend = weekday === 0 || weekday === 6;
        return `${divider}<div role="row" data-grid-date="${d.date}" class="grid-row${d.date === today ? ' today' : ''}${weekend ? ' weekend' : ''}${weekday === 1 ? ' week-start' : ''}${date.getDate() % 2 ? '' : ' alt'}${dayEvents ? ' has-event' : ''}"${eventAttrs}><div role="rowheader" class="day" aria-label="${esc(FORMAT.long.format(date))}">${FORMAT.weekday.format(date)}</div><div class="date" aria-hidden="true" title="${esc(FORMAT.long.format(date))}${dayEvents ? esc(dayEvents.map(e => `\n${EVENT_KINDS[e.kind].label}: ${e.title}`).join('')) : ''}"><span>${date.getDate()}</span></div>${d.slots.map((_, i) => cellV3(d, 0, i)).join('')}<div class="mood"><button class="mood-trigger" data-mood-date="${d.date}" title="${moodTitle(d)}" aria-label="Set mood and energy for ${d.date}">${moodGlyph(d)}</button></div></div>`;
    }).join('');
}
function gridV3(days, { leading = '', monthDividers = true, earlierDays = 0, laterDays = 0 } = {}) {
    const zoom = state.preferences.timelineZoom, today = localDateKey(), railHidden = state.preferences.showActivityRail === false;
    const rows = gridRowsHTML(days, monthDividers);
    return `<div class="tracker-layout"><section class="tracker-panel"><div class="tracker-toolbar"><div class="toolbar-leading">${leading}</div><div class="toolbar-group"><button class="button" id="jump-today" title="Scroll to today">Today</button><div class="segmented icon-segmented history-controls"><button id="undo-edit" title="Undo (${shortcutLabel('Mod+Z')})" aria-label="Undo" ${editHistory.undo.length ? '' : 'disabled'}>${icon('undo')}</button><button id="redo-edit" title="Redo (${shortcutLabel(isMac ? 'Shift+Mod+Z' : 'Mod+Y')})" aria-label="Redo" ${editHistory.redo.length ? '' : 'disabled'}>${icon('redo')}</button></div></div><div class="toolbar-spacer"></div><div id="selection-summary" class="selection-summary" aria-live="polite"></div></div><div class="tracker-scroll" id="tracker-scroll"><div class="time-grid" role="grid" aria-label="Half-hour timeline"><div class="grid-head" role="row"><div class="day-head" aria-label="Weekday"></div><div class="date-head" aria-label="Date"></div>${slotLabels.map((l, i) => `<div class="time-head${i % 4 === 0 ? ' labeled' : ''}${i % 12 === 0 ? ' quarter' : ''}" title="${l}"><span>${timeAxisLabel(i)}</span></div>`).join('')}<div class="mood-head" title="Mood and energy"><span>Mood</span></div></div><div class="grid-body">${earlierDays ? `<div class="load-earlier" id="load-earlier"><button type="button" class="load-more" id="show-earlier">${moreDaysLabel(earlierDays, 'earlier')}</button></div>` : ''}${rows}${laterDays ? `<div class="load-later" id="load-later"><button type="button" class="load-more" id="show-later">${moreDaysLabel(laterDays, 'more')}</button></div>` : ''}</div></div></div></section><div class="rail-resizer" id="rail-resizer" role="separator" aria-orientation="vertical" aria-label="Resize activities pane"></div><aside class="activity-rail" aria-label="Activities"><div class="rail-head"><div class="rail-title">Activities</div><label class="search-field">${icon('search', 14)}<input class="activity-search" id="rail-search" type="search" placeholder="Search" aria-label="Search activities"></label></div><div class="activity-list" id="rail-list">${groupedActivities()}</div><div class="rail-foot">Select time, then click an activity or type its code. Right-click for more.</div></aside></div>${picker()}`;
}
function trackerDays() { const latest = Core.latestDate(state), today = localDateKey(), last = today > latest && state.days.some(d => d.date === today) ? today : latest; return state.days.filter(d => d.date <= last); }
function renderTrackerV3() { const days = trackerDays(), hours = Core.realizedHours(days); const shown = days.slice(-timelineWindow), earlierDays = days.length - shown.length; return gridV3(shown, { earlierDays, leading: `<div class="toolbar-title"><h1>Timeline</h1><span class="toolbar-meta">${Math.round(hours).toLocaleString()} hours logged</span></div>` }); }
// "Oct 1 – 20", "Sep 28 – Oct 20", with the year only when it isn't this year.
function rangePillLabel(start, end) { if (!start || !end) return 'Choose dates'; const a = new Date(`${start}T12:00:00`), b = new Date(`${end}T12:00:00`), thisYear = new Date().getFullYear(); const fmt = (d, opts) => d.toLocaleDateString(undefined, opts); const yearA = a.getFullYear() !== thisYear || a.getFullYear() !== b.getFullYear(), yearB = b.getFullYear() !== thisYear; if (start === end) return fmt(a, { month: 'short', day: 'numeric', ...(yearA ? { year: 'numeric' } : {}) }); const left = fmt(a, { month: 'short', day: 'numeric', ...(yearA ? { year: 'numeric' } : {}) }); const right = a.getMonth() === b.getMonth() && a.getFullYear() === b.getFullYear() ? fmt(b, { day: 'numeric', ...(yearB ? { year: 'numeric' } : {}) }) : fmt(b, { month: 'short', day: 'numeric', ...(yearB ? { year: 'numeric' } : {}) }); return `${left} – ${right}`; }
const RANGE_PRESETS = [['next-2m', 'Next 2 months'], ['next-3m', 'Next 3 months'], ['next-6m', 'Next 6 months'], ['last-2m', 'Last 2 months'], ['last-6m', 'Last 6 months']];
// The dates Range shows. Presets are relative to today, so "Next 2 months" always starts
// today. They are copied into the custom range too, which Overview's Custom Range reads.
function rangeBounds() {
    const p = state.preferences, today = localDateKey(), match = /^(next|last)-(\d+)m$/.exec(p.rangePreset || '');
    if (!match)
        return { start: p.customRangeStart, end: p.customRangeEnd };
    const months = Number(match[2]), bounds = match[1] === 'next' ? { start: today, end: addDaysKey(addMonthsKey(today, months), -1) } : { start: addDaysKey(addMonthsKey(today, -months), 1), end: today };
    p.customRangeStart = bounds.start;
    p.customRangeEnd = bounds.end;
    return bounds;
}
function moreDaysLabel(count, direction) { return direction === 'earlier' ? `Show ${count} earlier day${count === 1 ? '' : 's'}` : `Show ${count} more day${count === 1 ? '' : 's'}`; }
// Range opens at today (or the start of the range) and paints a few weeks; the rest of
// the range loads as you scroll down, and anything before today loads as you scroll up.
const RANGE_AHEAD = 28, RANGE_BEHIND = 7;
let rangeWindowState = null;
function rangeSlice(all, key) {
    if (rangeWindowState?.key !== key) {
        const today = localDateKey(), at = all.findIndex(d => d.date >= today), anchor = at < 0 ? Math.max(0, all.length - RANGE_AHEAD) : at;
        const to = Math.min(all.length, anchor + RANGE_AHEAD);
        // Near the end of a range (Last 2 months), fill the screen with the days before today.
        const from = Math.max(0, Math.min(all[anchor]?.date === today ? anchor - RANGE_BEHIND : anchor, to - RANGE_AHEAD - RANGE_BEHIND));
        rangeWindowState = { key, from: all[from]?.date, to: all[to - 1]?.date };
    }
    let from = all.findIndex(d => d.date >= rangeWindowState.from), to = all.findIndex(d => d.date > rangeWindowState.to);
    if (from < 0) from = 0;
    if (to < 0) to = all.length;
    return { from, to };
}
function rangeAllDays() { const { start, end } = rangeBounds(); ensureDaysThrough(end); return Core.rangeDays(state, start, end); }
function rangePresetLabel() { return RANGE_PRESETS.find(([id]) => id === state.preferences.rangePreset)?.[1] || null; }
function renderRangeV3() {
    const { start, end } = rangeBounds(), days = rangeAllDays(), preset = state.preferences.rangePreset, today = localDateKey(), maxDate = addMonthsKey(today, 12);
    const label = rangePresetLabel() || rangePillLabel(start, end), hours = Core.realizedHours(days);
    const controls = `<div class="toolbar-title"><h1>Range</h1></div><div class="range-controls"><button type="button" class="range-pill" id="range-pill" aria-haspopup="dialog" aria-expanded="false" title="Change the dates">${esc(label)}<svg viewBox="0 0 12 12" aria-hidden="true"><path d="m3 4.5 3 3 3-3"/></svg></button><span class="toolbar-meta">${rangePresetLabel() ? `${rangePillLabel(start, end)} · ` : ''}${Math.round(hours).toLocaleString()} h logged</span><div class="range-pop" id="range-pop" role="dialog" aria-label="Range dates" hidden><div class="range-presets">${RANGE_PRESETS.map(([id, text]) => `<button type="button" data-range-preset="${id}" aria-pressed="${preset === id}">${text}</button>`).join('')}</div><div class="range-custom-label">Custom</div><label class="range-field"><span>From</span><input id="range-start" type="date" value="${esc(start)}" min="${state.days[0]?.date || ''}" max="${maxDate}" aria-label="Start date"></label><label class="range-field"><span>To</span><input id="range-end" type="date" value="${esc(end)}" min="${state.days[0]?.date || ''}" max="${maxDate}" aria-label="End date"></label></div></div>`;
    if (!days.length)
        return `<div class="tracker-layout"><section class="tracker-panel"><div class="tracker-toolbar"><div class="toolbar-leading">${controls}</div></div><div class="empty-state"><div class="empty-glyph">${icon('clock', 28)}</div><strong>No days in this range</strong><span>Choose a start date on or before the end date, up to a year from today.</span></div></section></div>`;
    const { from, to } = rangeSlice(days, `${start}:${end}`);
    return gridV3(days.slice(from, to), { leading: controls, earlierDays: from, laterDays: days.length - to });
}
function monthKeyOf(year, month) { return `${year}-${String(month + 1).padStart(2, '0')}`; }
function stepMonth(delta) { let y = selectedYear, m = selectedMonth + delta; if (m < 0) {
    m = 11;
    y--;
}
else if (m > 11) {
    m = 0;
    y++;
} return state.days.some(d => d.date.startsWith(monthKeyOf(y, m))) ? { y, m } : null; }
function renderMonthlyV3() { const key = monthKeyOf(selectedYear, selectedMonth), days = state.days.filter(d => d.date.startsWith(key)), hours = Core.realizedHours(days); return gridV3(days, { monthDividers: false, leading: `<div class="toolbar-title"><h1>${MONTH_NAMES[selectedMonth]} <span class="title-year">${selectedYear}</span></h1></div><div class="segmented icon-segmented month-stepper"><button data-month-step="-1" aria-label="Previous month" ${stepMonth(-1) ? '' : 'disabled'}>${icon('chevronLeft')}</button><button data-month-step="1" aria-label="Next month" ${stepMonth(1) ? '' : 'disabled'}>${icon('chevronRight')}</button></div><span class="toolbar-meta">${hours.toFixed(hours % 1 ? 1 : 0)} hours logged</span>` }); }
function insightRow(row) {
    const cells = Analysis.insightCells(row, analysisMode).map((cell, index) => { const has = row.values[index] > 0; return `<div class="heat-cell heat-value${has ? ' has-value' : ''}${index % 2 === 0 ? ' hour-start' : ''}${cell.strength >= 55 ? ' strong' : ''}" title="${slotLabels[index]} · ${(row.values[index] / 2).toFixed(1)} h${has ? ` · ${cell.label}` : ''}" style="--heat-color:${uiColor(row.category.color)};--heat-strength:${has ? Math.max(14, cell.strength) : 0}%">${has ? `<span>${cell.label}</span>` : ''}</div>`; }).join('');
    return `<div class="heat-cell heat-label" title="${esc(row.category.name)} · Primary ${(row.primaryTotal / 2).toFixed(1)} h · Secondary ${(row.secondaryTotal / 2).toFixed(1)} h"><span class="swatch" style="background:${uiColor(row.category.color)}"></span><span class="heat-activity"><span>${esc(row.category.name)}</span><small>${(row.total / 2).toFixed(1)} h${row.secondaryTotal ? ` · ${(row.secondaryTotal / 2).toFixed(1)} h secondary` : ''}</small></span></div>${cells}`;
}
function renderAnalysisV3() {
    const period = viewDays(), report = Analysis.insights(Core, period, state.categories), { days, rows, hours, combinations, concurrentHours } = report;
    const range = period.length ? `${dateLabel(period[0].date)} – ${dateLabel(period.at(-1).date)}` : 'No dates';
    const modeButtons = `<div class="segmented"><button data-mode="PERCENT" class="${analysisMode === 'PERCENT' ? 'active' : ''}">Percent</button><button data-mode="HOURS" class="${analysisMode === 'HOURS' ? 'active' : ''}">Hours</button></div>`;
    const heatHeader = slotLabels.map((label, index) => `<div class="heat-cell heat-time${index % 2 === 0 ? ' hour-start' : ''}" title="${label}">${index % 4 ? '' : timeAxisLabel(index)}</div>`).join('');
    const heatmap = rows.length ? `<div class="heat-scroll" tabindex="0" role="region" aria-label="Activity timing heatmap; scroll horizontally for the full day"><div class="heatmap"><div class="heat-cell heat-label heat-corner">Activity</div>${heatHeader}${rows.map(insightRow).join('')}</div></div>` : `<div class="empty-state"><div class="empty-glyph">${icon('clock', 28)}</div><strong>No tracked activity in this period</strong><span>Choose another period, or log time on the Timeline.</span></div>`;
    const pairRows = combinations.slice(0, 8).map(pair => { const a = cat(pair.first), b = cat(pair.second); return `<div class="combination-row"><span class="dual-swatch" style="--first:${uiColor(a?.color) || '#888'};--second:${uiColor(b?.color) || '#888'}"></span><span>${esc(a?.name || pair.first)} <em>with</em> ${esc(b?.name || pair.second)}</span><strong>${pair.hours.toFixed(1)}<small>h</small></strong></div>`; }).join('') || `<div class="panel-empty">No simultaneous activities in this period.</div>`;
    const summary = (value, label) => `<div class="summary-item"><strong>${value}</strong><span>${label}</span></div>`;
    return `<div class="page page-wide"><header class="page-head"><div><h1>Insights</h1><div class="page-sub">${esc(range)}</div></div><div class="toolbar">${periodSelect()}${modeButtons}</div></header><div class="insights-summary">${summary(days.length, `logged day${days.length === 1 ? '' : 's'}`)}${summary(hours.toFixed(1) + '<small>h</small>', 'elapsed')}${summary(concurrentHours.toFixed(1) + '<small>h</small>', 'concurrent')}</div><section class="panel insights-surface"><div class="panel-head"><h2>When activities happen</h2><span class="panel-meta">${analysisMode === 'PERCENT' ? 'Share of each activity’s time falling in each half-hour' : 'Hours at each half-hour across the period'} · color is relative within each row</span></div>${heatmap}</section><section class="panel combinations-panel"><div class="panel-head"><h2>Activity combinations</h2><span class="panel-meta">overlapping time is counted once</span></div>${pairRows}</section></div>`;
}
const ACCENT_PRESETS = [['#0a84ff', 'Blue'], ['#5e5ce6', 'Indigo'], ['#ff375f', 'Pink'], ['#ff453a', 'Red'], ['#ff9f0a', 'Orange'], ['#ffd60a', 'Yellow'], ['#30d158', 'Green'], ['#8e8e93', 'Graphite']];
function settingsRow(label, detail, control, extra = '') { return `<div class="form-row ${extra}"><div class="form-label"><div>${label}</div>${detail ? `<div class="form-detail">${detail}</div>` : ''}</div><div class="form-control">${control}</div></div>`; }
function segmentedChoice(name, value, options) { return `<div class="segmented choice-segmented" role="radiogroup" data-choice="${name}">${options.map(([v, label]) => `<button type="button" role="radio" aria-checked="${v === value}" class="${v === value ? 'active' : ''}" data-choice-value="${esc(v)}">${esc(label)}</button>`).join('')}</div>`; }
function renderSettingsV3() {
    const p = state.preferences, accent = String(p.accent).toLowerCase(), groups = [...new Set(state.categories.filter(c => c.code !== 'X').map(c => c.group))], allGroups = [...new Set(state.categories.map(c => c.group))];
    const swatches = ACCENT_PRESETS.map(([hex, name]) => `<button type="button" class="accent-swatch ${accent === hex ? 'active' : ''}" data-accent="${hex}" style="--swatch:${hex}" title="${name}" aria-label="${name}" aria-pressed="${accent === hex}"></button>`).join('') + `<label class="accent-swatch custom ${ACCENT_PRESETS.some(([hex]) => hex === accent) ? '' : 'active'}" title="Custom color" style="--swatch:${hexColor(p.accent, '#0a84ff')}"><input type="color" id="accent" value="${hexColor(p.accent, '#0a84ff')}" aria-label="Custom accent color"></label>`;
    const appearance = [
        settingsRow('Appearance', '', segmentedChoice('appearance', p.appearance || 'system', [['system', 'Automatic'], ['light', 'Light'], ['dark', 'Dark']])),
        settingsRow('Accent color', '', `<div class="accent-row">${swatches}</div>`),
        settingsRow('Text size', 'Scales labels, controls and charts independently of the timeline.', `<div class="range-setting"><span class="range-cap small">A</span><input id="text-scale" type="range" min="80" max="140" step="5" value="${p.textScale}" aria-label="Text size"><span class="range-cap large">A</span><output class="text-scale-value">${p.textScale}%</output></div>`),
        settingsRow('Open Chrono to', '', `<select id="start-view"><option value="tracker">Timeline</option><option value="monthly">Month</option><option value="range">Range</option><option value="events">Upcoming</option><option value="dashboard">Overview</option><option value="analysis">Insights</option></select>`),
        settingsRow('Compact sidebar', 'Show only icons in the sidebar. Ctrl+\\ switches between the two.', `<input class="switch" type="checkbox" id="compact-nav" ${p.compactNav ? 'checked' : ''}>`),
    ].join('');
    const timeline = [
        settingsRow('Row height', 'Cells always stretch to fill the width of the window.', `<div class="range-setting"><span class="range-cap">${icon('zoomOut', 12)}</span><input id="settings-zoom" type="range" min="20" max="150" step="1" value="${p.timelineZoom}" aria-label="Timeline row height"><span class="range-cap">${icon('zoomIn', 12)}</span><output class="zoom-value">${p.timelineZoom}%</output></div>`),
        settingsRow('Density', 'Compact fits more days; At a glance enlarges cells and codes.', `${segmentedChoice('layout-profile', p.layoutProfile, [['compact', 'Compact'], ['balanced', 'Balanced'], ['glance', 'At a glance']])}<input type="hidden" id="layout-profile" value="${esc(p.layoutProfile)}">`),
        settingsRow('Show activity codes', 'Print each activity’s code inside its cells.', `<input class="switch" type="checkbox" id="show-codes" ${p.showCodes ? 'checked' : ''}>`),
        settingsRow('Shade today’s row', 'A light grey band behind today. The weekday and date stay in the accent color either way.', `<input class="switch" type="checkbox" id="shade-today" ${p.shadeToday !== false ? 'checked' : ''}>`),
    ].join('');
    const goals = groups.map(group => { const target = state.goals.groupTargets.find(g => g.group === group)?.weeklyHours || 0; return settingsRow(esc(group), '', `<label class="number-field"><input type="number" min="0" max="168" step="0.5" data-group-goal="${esc(group)}" value="${target}" aria-label="${esc(group)} weekly hours"><span>h / week</span></label>`, target ? '' : 'is-muted'); }).join('');
    const activities = state.categories.map((c, i) => { const reserved = c.code === 'X'; return `<div class="category-editor ${c.active ? '' : 'is-inactive'}" data-category="${i}"><label class="color-well" style="--swatch:${hexColor(c.color, '#636366')}" title="Color"><input class="color-field" type="color" data-field="color" value="${hexColor(c.color, '#636366')}" aria-label="${esc(c.name)} color"></label><input class="code-field" type="text" data-field="code" value="${esc(c.code)}" aria-label="Code" ${reserved ? 'disabled title="Reserved not-tracked marker"' : ''}><input class="name-field" type="text" data-field="name" value="${esc(c.name)}" aria-label="Name"><input class="group-field" type="text" data-field="group" list="group-list" value="${esc(c.group)}" aria-label="Group"><input class="switch small" type="checkbox" data-field="active" ${c.active ? 'checked' : ''} aria-label="Show in pickers" title="Show in pickers"><button class="icon-button danger" data-remove="${i}" ${reserved ? 'disabled title="Reserved not-tracked marker"' : 'title="Remove activity"'} aria-label="Remove ${esc(c.name)}">${icon('trash')}</button></div>`; }).join('');
    return `<div class="settings-page"><header class="settings-head"><h1>Settings</h1></header>
<section class="setting-section"><h2>General</h2><div class="form-group">${appearance}</div></section>
<section class="setting-section"><h2>Timeline</h2><div class="form-group">${timeline}</div></section>
<section class="setting-section"><h2>Weekly goals</h2><div class="form-group">${goals || settingsRow('No activity groups', '', '')}</div><p class="section-foot">Targets are weekly hours across every activity in a group. Use 0 to hide a goal from Overview.</p></section>
<section class="setting-section"><div class="section-title-row"><h2>Activities</h2><button class="button small" id="add-category">${icon('plus', 14)} Add activity</button></div><div class="form-group category-list"><div class="category-columns" aria-hidden="true"><span></span><span>Code</span><span>Name</span><span>Group</span><span>Shown</span><span></span></div><div id="category-editors">${activities}</div></div><p class="section-foot">Renaming a code updates every cell that uses it.</p><datalist id="group-list">${allGroups.map(g => `<option value="${esc(g)}">`).join('')}</datalist></section>
<section class="setting-section"><h2>Data</h2><div class="form-group">${settingsRow('Backup', 'Export a copy of your tracker or restore one.', `<div class="inline"><button class="button" id="settings-export">Export…</button><button class="button" id="settings-import">Restore…</button></div>`)}</div><div id="recovery-panel" class="recovery-panel"></div></section>
${driveSectionMarkup()}
<section class="setting-section"><h2>About</h2><div class="form-group">${settingsRow('Chrono', `Version ${esc(document.querySelector('.brand-version')?.textContent || '1.4.2')} · ${driveStatus?.connected ? 'Synced through your Google Drive.' : 'Your data stays on this device.'}`, '<button class="button" id="show-shortcuts">Keyboard Shortcuts</button>')}</div></section>
<div class="save-bar" id="settings-save-bar" hidden><span>Unsaved changes to goals or activities</span><button class="button" id="revert-settings">Revert</button><button class="button primary" id="save-settings">Save</button></div></div>`;
}
function render() {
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
    const views = { tracker: renderTrackerV3, range: renderRangeV3, events: renderEventsV3, dashboard: renderDashboardV3, monthly: renderMonthlyV3, analysis: renderAnalysisV3, settings: renderSettingsV3 };
    $('#app').innerHTML = (views[currentView] || renderTrackerV3)();
    slotElementIndex = new Map($$('.slot').map(cell => [cell.dataset.key, cell]));
    applyPreferences();
    $$('.nav-button').forEach(b => { const on = b.dataset.view === currentView; b.classList.toggle('active', on); if (on)
        b.setAttribute('aria-current', 'page');
    else
        b.removeAttribute('aria-current'); });
    bindV3();
    restoreViewScroll();
    paintSelection();
    updateSelectionUI();
}
function bindAssign(container = document) {
    const restoreFocus = () => { if ($('#floating-picker')?.classList.contains('hidden'))
        cellByKey([...selection][0])?.focus({ preventScroll: true }); };
    container.querySelectorAll('[data-assign]').forEach(button => button.onclick = event => {
        event.stopPropagation();
        const fromPicker = Boolean(button.closest('#floating-picker'));
        if (fromPicker && pickerPurpose === 'secondary')
            assignSecondary(button.dataset.assign);
        else
            assignSelection(button.dataset.assign, fromPicker && assignmentMode === 'planned');
        if (fromPicker)
            restoreFocus();
    });
    container.querySelectorAll('[data-combination-primary]').forEach(button => button.onclick = event => {
        event.stopPropagation();
        applyCombination(button.dataset.combinationPrimary, button.dataset.combinationSecondary, assignmentMode === 'planned');
        restoreFocus();
    });
}
function bindV3() {
    bindRailResize();
    if (currentView === 'settings')
        loadRecoveryPanel();
    if (currentView === 'events')
        bindEvents();
    $$('.nav-button').forEach(b => b.onclick = () => { if (b.dataset.view === currentView)
        return; switchView(b.dataset.view); });
    $('#period-select')?.addEventListener('change', e => { selectedPeriod = e.target.value; state.preferences.overviewPeriod = selectedPeriod; resetSelection(); save(); render(); });
    $('#month-select')?.addEventListener('change', e => { selectedMonth = Number(e.target.value); resetSelection(); render(); });
    $$('[data-month-step]').forEach(b => b.onclick = () => { const next = stepMonth(Number(b.dataset.monthStep)); if (!next)
        return; selectedYear = next.y; selectedMonth = next.m; resetSelection(); render(); });
    const scrollKey = scrollMemoryKey(), scrollView = $('#tracker-scroll');
    scrollView?.addEventListener('scroll', () => { viewScroll.set(scrollKey, { top: scrollView.scrollTop, left: scrollView.scrollLeft }); renderFillHandle(); }, { passive: true });
    $('#selection-summary')?.addEventListener('click', e => { if (e.target.closest('#clear-selection'))
        clearSelection(); });
    bindSettingsControls();
    $('#show-earlier')?.addEventListener('click', showEarlierDays);
    $('#show-later')?.addEventListener('click', showLaterDays);
    armEarlierObserver();
    armLaterObserver();
    $$('[data-mode]').forEach(b => b.onclick = () => { analysisMode = b.dataset.mode; resetSelection(); render(); });
    const visibleDays = visibleGridDays(), grid = $('.time-grid');
    if (grid) {
        grid.ondblclick = e => { const cell = e.target.closest('.slot') || document.elementFromPoint(e.clientX, e.clientY)?.closest('.slot'); if (!cell)
            return; e.preventDefault(); finishDrag(); selection = new Set([cell.dataset.key]); activePoint = pointForCell(cell); selectionBounds = { anchor: activePoint, current: activePoint }; paintSelection(); updateSelectionUI(); openNoteEditor(); };
        grid.oncontextmenu = e => { const cell = e.target.closest('.slot'); if (cell)
            openCellContextMenu(e, cell); };
        grid.onpointerdown = e => { const cell = e.target.closest('.slot'); if (!cell || e.button !== 0)
            return; e.preventDefault(); cell.focus({ preventScroll: true }); closeQuickEntry(); closeCellContextMenu(); closeNoteEditor(); closeMoodEditor(); const point = pointForCell(cell); activePoint = point; dragState = { anchor: point, current: null, moved: false, days: visibleGridDays(), base: new Set(), pointerId: e.pointerId }; try {
            grid.setPointerCapture(e.pointerId);
        }
        catch { } updateRectangle(cell); };
    }
    if (!window.__chronoEditorPointerBound) {
        window.__chronoEditorPointerBound = true;
        let pointerFrame = 0, lastPointerX = 0, lastPointerY = 0;
        const applyPointerTarget = () => { pointerFrame = 0; if (editorState.mode === 'resizing-rail' || (!dragState && !fillState))
            return; const cell = document.elementFromPoint(lastPointerX, lastPointerY)?.closest('.slot') || null; if (fillState) {
            if (cell)
                beginFillAt(cell);
            return;
        } if (dragState && cell)
            updateRectangle(cell); };
        const cancelPointerFrame = () => { if (pointerFrame) {
            cancelAnimationFrame(pointerFrame);
            pointerFrame = 0;
        } };
        const flushPointerFrame = e => { if (!pointerFrame)
            return; if (e) {
            lastPointerX = e.clientX;
            lastPointerY = e.clientY;
        } cancelPointerFrame(); applyPointerTarget(); };
        document.addEventListener('pointermove', e => { if (editorState.mode === 'resizing-rail' || editorState.pointerId !== null && e.pointerId !== editorState.pointerId || (!dragState && !fillState))
            return; lastPointerX = e.clientX; lastPointerY = e.clientY; if (!pointerFrame)
            pointerFrame = requestAnimationFrame(applyPointerTarget); }, true);
        document.addEventListener('pointerup', e => { if (editorState.mode === 'resizing-rail' || editorState.pointerId !== null && e.pointerId !== editorState.pointerId)
            return; flushPointerFrame(e); if (finishFill())
            return; finishDrag(); }, true);
        document.addEventListener('pointercancel', e => { if (editorState.mode === 'resizing-rail' || editorState.pointerId !== null && e.pointerId !== editorState.pointerId)
            return; cancelPointerFrame(); if (fillState) {
            const source = fillState.source;
            fillState = null;
            delete document.body.dataset.filling;
            selectionBounds = { anchor: source.anchor, current: source.current };
            selection = new Set(Core.rectangleKeys(visibleGridDays(), source.anchor, source.current));
            paintSelection();
            updateSelectionUI();
        } finishDrag(); }, true);
        window.addEventListener('blur', () => { if (editorState.mode === 'resizing-rail')
            return; cancelPointerFrame(); if (fillState)
            finishFill(); finishDrag(); });
    }
    bindAssign();
    $('#undo-edit')?.addEventListener('click', undoEdit);
    $('#redo-edit')?.addEventListener('click', redoEdit);
    $('#tray-clear')?.addEventListener('click', clearSelected);
    $('#tray-note')?.addEventListener('click', openNoteEditor);
    $('#clear-selection')?.addEventListener('click', clearSelection);
    $('#tray-more')?.addEventListener('click', () => { const cell = $('.slot.selected'); if (cell)
        openPicker(cell); });
    const filter = (input, list) => input?.addEventListener('input', () => { list.innerHTML = groupedActivities(input.value, false); bindAssign(list); });
    filter($('#rail-search'), $('#rail-list'));
    filter($('#picker-search'), $('#picker-list'));
    bindMoodButtons();
    $('#tracker-scroll')?.addEventListener('scroll', closeMoodEditor, { passive: true });
    $('#jump-latest')?.addEventListener('click', () => { $('#tracker-scroll').scrollTop = $('#tracker-scroll').scrollHeight; });
    $('#jump-today')?.addEventListener('click', () => scrollToToday('smooth'));
    const applyRange = () => { const start = $('#range-start')?.value, end = $('#range-end')?.value; if (!start || !end || document.querySelector('#chrono-dialog'))
        return; if (start > end)
        return alertDialog('Check the dates', 'Choose a start date on or before the end date.'); if (state.preferences.rangePreset === 'custom' && start === state.preferences.customRangeStart && end === state.preferences.customRangeEnd)
        return; state.preferences.rangePreset = 'custom'; state.preferences.customRangeStart = start; state.preferences.customRangeEnd = end; state.preferences.overviewPeriod = 'Custom Range'; selectedPeriod = 'Custom Range'; rangeWindowState = null; save(); resetSelection(); render(); };
    $('#range-start')?.addEventListener('change', applyRange);
    $('#range-end')?.addEventListener('change', applyRange);
    const rangePop = $('#range-pop'), rangePill = $('#range-pill');
    if (rangePop && rangePill) {
        const setPop = open => { rangePop.hidden = !open; rangePill.setAttribute('aria-expanded', String(open)); rangePill.classList.toggle('open', open); if (open) ($('#range-pop [aria-pressed="true"]') || $('#range-start'))?.focus(); };
        rangePill.addEventListener('click', () => setPop(rangePop.hidden));
        rangePop.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); setPop(false); rangePill.focus(); } });
        // One document listener for the life of the page; renders replace the popover.
        if (!window.__rangePopOutside) { window.__rangePopOutside = true; document.addEventListener('pointerdown', e => { const pop = $('#range-pop'); if (pop && !pop.hidden && !e.target.closest('.range-controls')) { pop.hidden = true; $('#range-pill')?.setAttribute('aria-expanded', 'false'); $('#range-pill')?.classList.remove('open'); } }, { capture: true }); }
        $$('[data-range-preset]').forEach(b => b.onclick = () => { if (state.preferences.rangePreset !== b.dataset.rangePreset) { state.preferences.rangePreset = b.dataset.rangePreset; rangeWindowState = null; save(); } resetSelection(); render(); });
    }
    $('#range-home')?.addEventListener('change', e => { state.preferences.startView = e.target.checked ? 'range' : 'tracker'; save(); if (e.target.checked)
        requestAnimationFrame(scrollToTodayOrLatest); toast(e.target.checked ? 'Custom range set as home' : 'Timeline set as home'); });
    $('#export-btn')?.addEventListener('click', exportBackup);
    $('#settings-export')?.addEventListener('click', exportBackup);
    $('#settings-import')?.addEventListener('click', restoreBackup);
    if ($('#start-view'))
        $('#start-view').value = state.preferences.startView;
    $('#settings-zoom')?.addEventListener('input', e => { state.preferences.timelineZoom = Number(e.target.value); applyPreferences(); $('.zoom-value').textContent = `${e.target.value}%`; });
    $('#settings-zoom')?.addEventListener('change', () => save());
    $('#text-scale')?.addEventListener('input', e => { state.preferences.textScale = Number(e.target.value); applyPreferences(); $('.text-scale-value').textContent = `${e.target.value}%`; });
    $('#text-scale')?.addEventListener('change', () => save());
    $('#add-category')?.addEventListener('click', () => { const editors = $('#category-editors'), taken = new Set($$('.category-editor .code-field').map(input => input.value.trim().toLowerCase())); let n = 1, code = 'custom1'; while (cat(code) || taken.has(code))
        code = `custom${++n}`; editors.insertAdjacentHTML('beforeend', newCategoryRow($$('.category-editor').length, code)); markSettingsDirty(); const row = editors.lastElementChild, field = row.querySelector('.name-field'); row.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); field.focus(); field.select(); });
    $('#category-editors')?.addEventListener('click', e => { const button = e.target.closest('[data-remove]'); if (!button || button.disabled)
        return; const row = button.closest('.category-editor'); if (row?.dataset.new !== undefined) {
        row.remove();
        markSettingsDirty();
    }
    else
        removeCategory(Number(button.dataset.remove)); });
    $('#save-settings')?.addEventListener('click', saveSettingsV3);
    $('#show-shortcuts')?.addEventListener('click', showShortcuts);
    $('#revert-settings')?.addEventListener('click', () => { settingsDirty = false; render(); toast('Changes reverted'); });
}
let settingsDirty = false, settingsFormBound = false;
function markSettingsDirty() { settingsDirty = true; const bar = $('#settings-save-bar'); if (bar && bar.hidden) {
    bar.hidden = false;
    bar.classList.add('enter');
} }
function newCategoryRow(index, code) { return `<div class="category-editor is-new" data-category="${index}" data-new><label class="color-well" style="--swatch:#8e8e93" title="Color"><input class="color-field" type="color" data-field="color" value="#8e8e93" aria-label="Color"></label><input class="code-field" type="text" data-field="code" value="${esc(code)}" aria-label="Code"><input class="name-field" type="text" data-field="name" value="New activity" aria-label="Name"><input class="group-field" type="text" data-field="group" list="group-list" value="Other" aria-label="Group"><input class="switch small" type="checkbox" data-field="active" checked aria-label="Show in pickers" title="Show in pickers"><button class="icon-button danger" data-remove="${index}" title="Remove activity" aria-label="Remove new activity">${icon('trash')}</button></div>`; }
function setPreference(key, value, { rerender = false } = {}) { state.preferences[key] = value; applyPreferences(); save(); if (rerender)
    renderKeepingSettingsDraft(); }
// Unsaved goal/activity edits live only in the form. Re-rendering Settings (an
// appearance change, removing an activity) carries them across instead of discarding them.
function captureSettingsDraft() {
    if (currentView !== 'settings' || !settingsDirty)
        return null;
    const fieldsOf = row => ({ ...Object.fromEntries([...row.querySelectorAll('[data-field]')].map(input => [input.dataset.field, input.type === 'checkbox' ? input.checked : input.value])), isNew: row.dataset.new !== undefined });
    return { goals: Object.fromEntries($$('[data-group-goal]').map(input => [input.dataset.groupGoal, input.value])), rows: $$('.category-editor').map(fieldsOf) };
}
function restoreSettingsDraft(draft, removedIndex = -1) {
    if (!draft || currentView !== 'settings')
        return;
    const rows = removedIndex >= 0 ? draft.rows.filter((_, index) => index !== removedIndex) : draft.rows;
    $$('[data-group-goal]').forEach(input => { if (input.dataset.groupGoal in draft.goals)
        input.value = draft.goals[input.dataset.groupGoal]; });
    // Rows added but not yet saved exist only in the form; rebuild them first.
    const editors = $('#category-editors');
    for (let index = $$('.category-editor').length; index < rows.length && editors; index++)
        if (rows[index].isNew)
            editors.insertAdjacentHTML('beforeend', newCategoryRow(index, rows[index].code || ''));
    $$('.category-editor').forEach((row, index) => { const fields = rows[index]; if (!fields)
        return; row.querySelectorAll('[data-field]').forEach(input => { const value = fields[input.dataset.field]; if (value === undefined || input.disabled)
        return; if (input.type === 'checkbox')
        input.checked = value;
    else
        input.value = value; }); row.querySelector('.color-well')?.style.setProperty('--swatch', row.querySelector('.color-field')?.value || ''); row.classList.toggle('is-inactive', row.querySelector('[data-field="active"]')?.checked === false); });
    markSettingsDirty();
}
function renderKeepingSettingsDraft(removedIndex = -1) { const draft = captureSettingsDraft(); render(); restoreSettingsDraft(draft, removedIndex); }
function bindSettingsControls() {
    if (currentView !== 'settings')
        return;
    settingsDirty = false;
    $$('[data-choice]').forEach(group => group.addEventListener('click', e => { const button = e.target.closest('[data-choice-value]'); if (!button)
        return; group.querySelectorAll('[data-choice-value]').forEach(b => { const on = b === button; b.classList.toggle('active', on); b.setAttribute('aria-checked', String(on)); }); const value = button.dataset.choiceValue; if (group.dataset.choice === 'appearance')
        setPreference('appearance', value, { rerender: true });
    else if (group.dataset.choice === 'layout-profile') {
        $('#layout-profile').value = value;
        setPreference('layoutProfile', value);
    } }));
    const markAccent = hex => $$('.accent-swatch').forEach(s => { const on = s.dataset.accent ? s.dataset.accent === hex : !ACCENT_PRESETS.some(([preset]) => preset === hex); s.classList.toggle('active', on); s.setAttribute?.('aria-pressed', String(on)); });
    $$('[data-accent]').forEach(button => button.onclick = () => { const hex = button.dataset.accent; $('#accent').value = hex; markAccent(hex); setPreference('accent', hex); });
    $('#accent')?.addEventListener('input', e => { const hex = e.target.value.toLowerCase(); e.target.closest('.accent-swatch')?.style.setProperty('--swatch', hex); markAccent(hex); state.preferences.accent = hex; applyPreferences(); });
    $('#accent')?.addEventListener('change', () => save());
    $('#start-view')?.addEventListener('change', e => setPreference('startView', e.target.value));
    $('#compact-nav')?.addEventListener('change', e => setPreference('compactNav', e.target.checked));
    $('#show-codes')?.addEventListener('change', e => setPreference('showCodes', e.target.checked));
    $('#shade-today')?.addEventListener('change', e => setPreference('shadeToday', e.target.checked));
    const dirtyScope = '[data-group-goal], .category-editor input';
    if (settingsFormBound)
        return;
    settingsFormBound = true;
    $('#app').addEventListener('input', e => { if (e.target.matches(dirtyScope))
        markSettingsDirty(); if (e.target.matches('.color-field'))
        e.target.closest('.color-well')?.style.setProperty('--swatch', e.target.value); });
    $('#app').addEventListener('change', e => { if (e.target.matches(dirtyScope))
        markSettingsDirty(); if (e.target.matches('[data-field="active"]'))
        e.target.closest('.category-editor')?.classList.toggle('is-inactive', !e.target.checked); });
}
function saveSettingsV3() {
    const old = state.categories.map(c => c.code), draft = [];
    $$('.category-editor').forEach((row, i) => { const get = f => row.querySelector(`[data-field="${f}"]`), code = old[i] === 'X' ? 'X' : Core.normalizeCode(get('code').value.trim()); draft.push({ textColor: '#ffffff', notes: '', ...state.categories[i], code, name: get('name').value.trim() || code, group: get('group').value.trim() || 'Other', color: get('color').value, active: get('active').checked }); });
    if (draft.some(c => !c.code))
        return alertDialog('Every activity needs a code', 'Give each activity a short code, such as 4 or 7b. Nothing was saved.');
    if (new Set(draft.map(c => c.code.toLowerCase())).size !== draft.length)
        return alertDialog('Activity codes must be unique', 'Two activities share a code. Change one of them, then save again.');
    state.preferences.accent = $('#accent').value;
    state.preferences.timelineZoom = Number($('#settings-zoom').value);
    state.preferences.textScale = Number($('#text-scale').value);
    state.preferences.layoutProfile = $('#layout-profile')?.value || state.preferences.layoutProfile;
    state.preferences.startView = $('#start-view').value;
    state.preferences.showCodes = $('#show-codes').checked;
    state.preferences.compactNav = $('#compact-nav').checked;
    state.goals.groupTargets = $$('[data-group-goal]').map(i => ({ group: i.dataset.groupGoal, weeklyHours: Math.max(0, Math.min(168, Number(i.value) || 0)) })).filter(g => g.weeklyHours > 0);
    // Renames apply as one simultaneous mapping, so swapping two codes (4 ↔ 4b) swaps
    // their history instead of merging it.
    const renames = new Map(draft.flatMap((c, i) => old[i] !== undefined && old[i] !== c.code ? [[old[i], c.code]] : []));
    if (renames.size) {
        const renameCode = code => code == null ? code : (renames.has(code) ? renames.get(code) : code);
        state.days.forEach(d => {
            d.slots = d.slots.map(renameCode);
            d.secondarySlots = Array.from({ length: Core.SLOT_COUNT }, (_, index) => renameCode(d.secondarySlots?.[index] ?? null));
        });
        state.preferences.recentCombinations = (state.preferences.recentCombinations || []).map(pair => ({ primary: renameCode(pair.primary), secondary: renameCode(pair.secondary) }));
        state.preferences.recentActivities = (state.preferences.recentActivities || []).map(renameCode);
        if (state.preferences.lastActivity)
            state.preferences.lastActivity = renameCode(state.preferences.lastActivity);
        if (state.preferences.lastAssignment)
            state.preferences.lastAssignment = { primary: renameCode(state.preferences.lastAssignment.primary), secondary: renameCode(state.preferences.lastAssignment.secondary) };
        // Undo entries refer to the old codes; replaying them would reintroduce codes that no longer exist.
        editHistory = Core.createEditHistory(100);
    }
    state.categories = draft;
    save();
    render();
    toast('Settings saved');
}
async function removeCategory(i) { const c = state.categories[i]; if (c.code === 'X')
    return; const primaryUsed = state.days.some(d => d.slots.includes(c.code)), secondaryUsed = state.days.some(d => d.secondarySlots?.includes(c.code)); if (!await confirmDialog(`Remove “${c.name}”?`, primaryUsed ? 'It is logged as a primary activity. Those cells and their notes will be cleared. You can undo this from a recovery point.' : secondaryUsed ? 'Its secondary assignments will be removed.' : 'It isn’t used anywhere yet.', 'Remove', true))
    return; state.days.forEach(d => { d.slots = d.slots.map((v, index) => { if (v !== c.code)
    return v; Core.ensureSecondarySlots(d)[index] = null; d.notes[index] = null; d.planned[index] = false; return null; }); d.secondarySlots = Array.from({ length: Core.SLOT_COUNT }, (_, index) => d.secondarySlots?.[index] === c.code ? null : (d.secondarySlots?.[index] ?? null)); }); state.preferences.recentCombinations = (state.preferences.recentCombinations || []).filter(pair => pair.primary !== c.code && pair.secondary !== c.code); if (state.preferences.lastAssignment?.primary === c.code || state.preferences.lastAssignment?.secondary === c.code)
    state.preferences.lastAssignment = null; state.preferences.recentActivities = (state.preferences.recentActivities || []).filter(code => code !== c.code); state.categories.splice(i, 1); editHistory = Core.createEditHistory(100); save(); renderKeepingSettingsDraft(i); }
async function exportBackup() {
    try {
        const r = await Storage.export(state);
        if (!r.canceled) toast('Backup exported');
    } catch (error) {
        await alertDialog('The backup couldn’t be exported', 'Your tracker was left in place. Try another folder or check available disk space.', error.message);
    }
}
async function reloadSavedTrackerAfterImportFailure() {
    clearTimeout(saveTimer);
    saveTimer = null;
    savePending = false;
    const stored = await Storage.load().catch(() => null);
    if (!stored) return false;
    state = Core.normalize(stored);
    ensureDaysThroughToday();
    currentView = state.preferences.startView;
    selectedPeriod = state.preferences.overviewPeriod;
    editHistory = Core.createEditHistory(100);
    resetSelection();
    render();
    return true;
}
async function restoreBackup() { if (!await confirmDialog('Restore from a backup?', 'The backup will replace your current tracker. Chrono saves a protected recovery point first, so you can undo this from Settings.', 'Choose Backup…'))
    return; try {
    if (!await saveNow('Saving current tracker…'))
        return;
    const r = await Storage.import();
    if (r.canceled)
        return;
    if (r.error || r.validation?.valid === false || !r.payload?.days || !r.payload?.categories) {
        await alertDialog('That file isn’t a Chrono backup', 'Nothing was changed. Choose a file exported from Chrono.', r.validation?.errors?.join('\n') || '');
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
        await alertDialog('The backup couldn’t be restored', reloaded ? 'Chrono reloaded the tracker currently saved on disk.' : 'Chrono could not reload the saved tracker. Keep this window open and export a copy if needed.', 'The restore did not complete.');
        return;
    }
    editHistory = Core.createEditHistory(100);
    resetSelection();
    selectedPeriod = state.preferences.overviewPeriod;
    render();
    toast('Backup restored');
}
catch (error) {
    const reloaded = await reloadSavedTrackerAfterImportFailure();
    await alertDialog('The backup couldn’t be restored', reloaded ? 'Chrono reloaded the tracker currently saved on disk.' : 'Chrono could not reload the saved tracker. Keep this window open and export a copy if needed.', error.message);
} }
// Saves made while Settings is open refresh the recovery list at most every few
// seconds, never once per save.
let recoveryRefreshTimer = null;
function scheduleRecoveryPanelRefresh() { if (recoveryRefreshTimer)
    return; recoveryRefreshTimer = setTimeout(() => { recoveryRefreshTimer = null; if (currentView === 'settings')
    loadRecoveryPanel(); }, 4000); }
let recoveryPanelLoading = null;
async function loadRecoveryPanel() { if (recoveryPanelLoading)
    return recoveryPanelLoading; recoveryPanelLoading = loadRecoveryPanelNow().finally(() => { recoveryPanelLoading = null; }); return recoveryPanelLoading; }
async function loadRecoveryPanelNow() { const panel = $('#recovery-panel'); if (!panel)
    return; if (Storage.mode !== 'desktop') {
    panel.innerHTML = '<p class="section-foot">Recovery points are available in the installed desktop app.</p>';
    return;
} panel.innerHTML = '<p class="section-foot">Loading recovery points…</p>'; try {
    const [revisions, dataPath] = await Promise.all([Storage.listRevisions(), Storage.dataPath()]);
    const rows = revisions.slice(0, 25).map(revision => { const summary = revision.summary || {}, when = new Date(revision.timestamp).toLocaleString(), status = revision.valid ? `${summary.assignedBlocks || 0} blocks · ${summary.noteCount || 0} notes · ${summary.plannedCount || 0} planned` : (revision.error || 'This file could not be validated'); return `<div class="recovery-row ${revision.protected ? 'is-protected' : ''} ${revision.valid ? '' : 'is-invalid'}"><div class="recovery-copy"><strong>${esc(when)}${revision.protected ? '<span class="tag">Protected</span>' : ''}${revision.valid && !revision.checksumVerified ? '<span class="tag" title="This file has no checksum recorded by Chrono, so its contents can’t be verified.">Unverified</span>' : ''}</strong><span>${esc(revision.reason || 'Recovery point')} · ${esc(status)}</span></div>${revision.valid ? `<div class="recovery-actions"><button class="button small" data-recovery-action="restore" data-revision-id="${esc(revision.revisionId)}">Restore…</button><button class="button small" data-recovery-action="export" data-revision-id="${esc(revision.revisionId)}">Export…</button><button class="button small" data-recovery-action="protect" data-protected="${revision.protected ? 'false' : 'true'}" data-revision-id="${esc(revision.revisionId)}">${revision.protected ? 'Unprotect' : 'Protect'}</button></div>` : ''}</div>`; }).join('');
    panel.innerHTML = `<div class="section-title-row"><h3>Recovery points</h3><div class="inline"><button class="button small" id="open-recovery-folder">Show in Folder</button><button class="button small" id="create-recovery-point">Create Recovery Point</button></div></div><div class="form-group recovery-list">${rows || '<div class="panel-empty">No recovery points yet. Chrono creates one before replacing saved data.</div>'}</div><p class="section-foot recovery-path">Tracker file <code title="${esc(dataPath)}">${esc(dataPath)}</code>${revisions.length > 25 ? ` · Showing 25 of ${revisions.length}` : ''}</p>`;
    $('#create-recovery-point')?.addEventListener('click', async () => { await Storage.createRecoveryPoint(); await loadRecoveryPanel(); toast('Protected recovery point created'); });
    $('#open-recovery-folder')?.addEventListener('click', () => Storage.openRecoveryFolder());
    panel.querySelectorAll('[data-recovery-action]').forEach(button => button.addEventListener('click', async () => { const id = button.dataset.revisionId, action = button.dataset.recoveryAction; if (action === 'restore') {
        const revision = revisions.find(item => item.revisionId === id);
        if (!await confirmDialog(`Restore the version from ${new Date(revision.timestamp).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}?`, revision.checksumVerified ? 'Your current tracker is protected as a recovery point before it is replaced.' : 'This recovery point has no checksum recorded by Chrono, so Chrono can’t confirm it is undamaged. Your current tracker is protected as a recovery point before it is replaced.', 'Restore'))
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
                await alertDialog('Recovery point restored', 'Your tracker now shows the restored version.', restored.warning);
            else
                toast('Recovery point restored');
        }
        catch (error) {
            // Report what is actually on disk, not what we hoped happened.
            let reloaded = null;
            try { reloaded = await Storage.load(); } catch { }
            if (reloaded) {
                state = Core.normalize(reloaded);
                ensureDaysThroughToday();
                editHistory = Core.createEditHistory(100);
                render();
            }
            await alertDialog('That version couldn’t be restored', reloaded ? 'Chrono reloaded the tracker that is currently saved on disk.' : 'Your current tracker was left in place.', error.message);
        }
    }
    else if (action === 'export') {
        const result = await Storage.exportRevision(id);
        if (!result.canceled)
            toast('Recovery point exported');
    }
    else if (action === 'protect') {
        await Storage.protectRevision(id, button.dataset.protected === 'true');
        await loadRecoveryPanel();
        toast('Recovery point protection updated');
    } }));
}
catch (error) {
    panel.innerHTML = `<p class="form-detail">Recovery points could not be loaded: ${esc(error.message)}</p>`;
} }
function moveActive(direction, expand) {
    let days = visibleGridDays();
    if (!days.length) return;
    let current = activePoint || selectionBounds?.current || selectionBounds?.anchor || Core.selectionBoundsFromKeys(selection, days)?.current || (document.activeElement?.matches?.('.slot[data-key]') ? pointForCell(document.activeElement) : null) || { row: 0, slot: 0 };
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
    const anchor = expand ? (selectionBounds?.anchor || current) : next;
    activePoint = next;
    selectionBounds = { anchor, current: next };
    selection = new Set(Core.rectangleKeys(days, anchor, next));
    paintSelection();
    updateSelectionUI();
    cellByKey(`${days[next.row].date}|${next.slot}`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}
const SHORTCUTS = [
    ['Views', [['Mod+1 … Mod+5', 'Timeline, Month, Range, Overview, Insights'], ['Mod+,', 'Settings'], ['?', 'This list']]],
    ['Selecting', [['Click · drag', 'Select time'], ['Arrow keys', 'Move the selection'], ['Shift+Arrow keys', 'Extend the selection'], ['Tab · Shift+Tab', 'Next · previous half-hour'], ['Esc', 'Deselect or close']]],
    ['Logging', [['Type a code', 'Assign that activity'], ['Enter', 'Choose an activity…'], ['Delete', 'Clear the selection'], ['Opt+R', 'Repeat last assignment'], ['Opt+S', 'Add a secondary activity'], ['Opt+N · double-click', 'Add a note'], ['Opt+M', 'Mood and energy for the day']]],
    ['Editing', [['Mod+Z', 'Undo'], [isMac ? 'Shift+Mod+Z' : 'Mod+Y', 'Redo'], ['Mod+C · Mod+V', 'Copy · paste cells'], ['Mod+D · Mod+R', 'Fill down · fill right'], ['Right-click', 'More actions']]],
];
function showShortcuts() {
    if (document.querySelector('#chrono-dialog'))
        return;
    closeActiveDialog?.();
    const keys = spec => spec.split(' ').map(part => /^(·|…)$/.test(part) ? `<span class="kbd-sep">${part}</span>` : part.includes('+') || part.length <= 6 && !/^(Click|Type|Arrow|keys|drag|a|code|double-click|Right-click)$/.test(part) ? `<kbd>${esc(shortcutLabel(part))}</kbd>` : `<span>${esc(part)}</span>`).join(' ');
    const body = SHORTCUTS.map(([group, rows]) => `<section><h3>${group}</h3>${rows.map(([k, label]) => `<div class="shortcut-row"><span>${esc(label)}</span><span class="shortcut-keys">${keys(k)}</span></div>`).join('')}</section>`).join('');
    document.body.insertAdjacentHTML('beforeend', `<div class="dialog-scrim" id="chrono-dialog"><section class="dialog shortcuts-sheet" role="dialog" aria-modal="true" aria-labelledby="shortcuts-title"><header><h2 id="shortcuts-title">Keyboard Shortcuts</h2><button class="note-close" data-close aria-label="Close">${icon('close', 14)}</button></header><div class="shortcuts-grid">${body}</div></section></div>`);
    const scrim = document.querySelector('#chrono-dialog'), close = () => { if (!scrim.id)
        return; scrim.id = ''; closeActiveDialog = null; scrim.classList.add('closing'); document.removeEventListener('keydown', onKey, true); setTimeout(() => scrim.remove(), 140); };
    const onKey = e => { if (e.key === 'Escape' || e.key === '?') {
        e.preventDefault();
        e.stopPropagation();
        close();
    } };
    document.addEventListener('keydown', onKey, true);
    closeActiveDialog = close;
    scrim.addEventListener('click', e => { if (e.target === scrim || e.target.closest('[data-close]'))
        close(); });
    scrim.querySelector('[data-close]').focus({ preventScroll: true });
}
const VIEW_ORDER = ['tracker', 'monthly', 'range', 'dashboard', 'analysis', 'events'];
// Timeline and Range render recent days first; earlier days load as you scroll toward them,
// with the scroll position anchored so nothing jumps.
// About one screen of days paints first; earlier weeks are added just after, in place.
const TIMELINE_INITIAL = 30, TIMELINE_STEP = 30;
let timelineWindow = TIMELINE_INITIAL;
function showEarlierDays() {
    const view = $('#tracker-scroll'), loadRow = $('#load-earlier');
    if (!view || !loadRow || !['tracker', 'range'].includes(currentView))
        return;
    if (dragState || fillState) {
        setTimeout(showEarlierDays, 250);
        return;
    }
    const all = currentView === 'range' ? rangeAllDays() : trackerDays(), shown = visibleGridDays(), firstShown = shown[0]?.date, start = all.findIndex(d => d.date === firstShown);
    if (start <= 0)
        return loadRow.remove();
    const chunk = all.slice(Math.max(0, start - TIMELINE_STEP), start), shift = chunk.length;
    const bounds = selectionBounds, active = activePoint, oldDivider = view.querySelector(`.month-divider[data-month="${firstShown.slice(0, 7)}"]`);
    const before = view.scrollHeight, top = view.scrollTop;
    loadRow.insertAdjacentHTML('afterend', gridRowsHTML(chunk, true));
    if (oldDivider && chunk.at(-1).date.slice(0, 7) === firstShown.slice(0, 7))
        oldDivider.remove();
    if (currentView === 'range') { if (rangeWindowState) rangeWindowState.from = chunk[0].date; }
    else timelineWindow += shift;
    const remaining = start - shift;
    if (remaining <= 0)
        loadRow.remove();
    else
        loadRow.querySelector('button').textContent = moreDaysLabel(remaining, 'earlier');
    // Index the new cells and move row-based selection state down by the rows added above it.
    visibleGridDaysCache = null;
    selectionCache = null;
    for (const cell of view.querySelectorAll('.grid-body .slot'))
        if (!slotElementIndex.has(cell.dataset.key))
            slotElementIndex.set(cell.dataset.key, cell);
    const move = point => point ? { row: point.row + shift, slot: point.slot } : point;
    if (bounds?.anchor && selection.size)
        selectionBounds = { anchor: move(bounds.anchor), current: move(bounds.current || bounds.anchor) };
    if (active && selection.size)
        activePoint = move(active);
    bindMoodButtons(view);
    view.scrollTop = top + (view.scrollHeight - before);
    viewScroll.set(scrollMemoryKey(), { top: view.scrollTop, left: view.scrollLeft });
    paintSelection();
    if (remaining > 0)
        armEarlierObserver();
}
function armEarlierObserver() {
    const earlier = $('#load-earlier'), scrollView = $('#tracker-scroll');
    if (!earlier || !scrollView || !('IntersectionObserver' in window))
        return;
    // Earlier weeks load when the main thread is idle, so they never delay the
    // first paint or a click that is already waiting.
    const later = () => ('requestIdleCallback' in window ? requestIdleCallback(showEarlierDays, { timeout: 700 }) : setTimeout(showEarlierDays, 120));
    const observer = new IntersectionObserver(entries => { if (entries.some(entry => entry.isIntersecting)) {
        observer.disconnect();
        later();
    } }, { root: scrollView });
    // Loading waits for an idle moment, so even a short first page that leaves the
    // button in view keeps its fast first paint and then fills in on its own.
    requestAnimationFrame(() => { if (earlier.isConnected) observer.observe(earlier); });
}
// Range: later days are added below as you scroll toward the end of what is painted.
// Rows are appended, so row-based selection state does not move.
function showLaterDays() {
    const view = $('#tracker-scroll'), loadRow = $('#load-later');
    if (!view || !loadRow || currentView !== 'range')
        return;
    if (dragState || fillState) {
        setTimeout(showLaterDays, 250);
        return;
    }
    const all = rangeAllDays(), shown = visibleGridDays(), lastShown = shown.at(-1)?.date, end = all.findIndex(d => d.date === lastShown);
    if (end < 0 || end >= all.length - 1)
        return loadRow.remove();
    const chunk = all.slice(end + 1, end + 1 + TIMELINE_STEP);
    loadRow.insertAdjacentHTML('beforebegin', gridRowsHTML(chunk, true, lastShown.slice(0, 7)));
    if (rangeWindowState)
        rangeWindowState.to = chunk.at(-1).date;
    const remaining = all.length - (end + 1 + chunk.length);
    if (remaining <= 0)
        loadRow.remove();
    else
        loadRow.querySelector('button').textContent = moreDaysLabel(remaining, 'more');
    visibleGridDaysCache = null;
    selectionCache = null;
    for (const cell of view.querySelectorAll('.grid-body .slot'))
        if (!slotElementIndex.has(cell.dataset.key))
            slotElementIndex.set(cell.dataset.key, cell);
    bindMoodButtons(view);
    paintSelection();
    if (remaining > 0)
        armLaterObserver();
}
function armLaterObserver() {
    const later = $('#load-later'), scrollView = $('#tracker-scroll');
    if (!later || !scrollView || !('IntersectionObserver' in window))
        return;
    const load = () => ('requestIdleCallback' in window ? requestIdleCallback(showLaterDays, { timeout: 500 }) : setTimeout(showLaterDays, 80));
    // Start loading a screen before the bottom, so scrolling never meets an empty edge.
    const observer = new IntersectionObserver(entries => { if (entries.some(entry => entry.isIntersecting)) {
        observer.disconnect();
        load();
    } }, { root: scrollView, rootMargin: '0px 0px 600px 0px' });
    requestAnimationFrame(() => { if (later.isConnected) observer.observe(later); });
}
function bindMoodButtons(root = document) { root.querySelectorAll('[data-mood-date]').forEach(button => button.onclick = e => { e.stopPropagation(); openMoodEditor(button.dataset.moodDate, button); }); }
async function confirmLeaveSettings() {
    if (currentView !== 'settings' || !settingsDirty)
        return true;
    const choice = await showDialog({ title: 'Save changes to goals and activities?', message: 'You have edits that haven’t been saved yet.', actions: [{ label: 'Don’t Save', value: 'discard' }, { label: 'Cancel', value: 'cancel', role: 'cancel' }, { label: 'Save', value: 'save', role: 'default' }] });
    if (choice === 'cancel')
        return false;
    if (choice === 'save') {
        await saveSettingsV3();
        // A successful save re-renders Settings and clears the flag; a validation
        // problem leaves it set, so stay on the page to fix it.
        if (settingsDirty)
            return false;
    }
    settingsDirty = false;
    return true;
}
async function switchView(view) { if (!view || view === currentView)
    return; if (!await confirmLeaveSettings())
    return; currentView = view; resetSelection(); render(); playViewEnter(); }
// A short fade when changing views. The class comes off again right away, so ordinary
// redraws after an edit never flash.
let viewEnterTimer = null;
function playViewEnter() { const app = $('#app'); if (!app) return; clearTimeout(viewEnterTimer); app.classList.remove('view-enter'); void app.offsetWidth; app.classList.add('view-enter'); viewEnterTimer = setTimeout(() => app.classList.remove('view-enter'), 220); }
function handleKeyboardEvent(event) {
    if (closingInProgress) {
        event.preventDefault();
        return;
    }
    if (document.querySelector('#chrono-dialog'))
        return;
    const mod = isMac ? event.metaKey : event.ctrlKey;
    if (mod && !event.altKey && !event.shiftKey && /^[1-6]$/.test(event.key)) {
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
    const pickerOpen = !$('#floating-picker')?.classList.contains('hidden') && $('#floating-picker');
    if (pickerOpen && (event.key === 'ArrowDown' || event.key === 'ArrowUp') && (typing || document.activeElement?.closest('#picker-list'))) {
        const items = $$('#picker-list button'), index = items.indexOf(document.activeElement);
        event.preventDefault();
        if (event.key === 'ArrowUp' && index <= 0)
            $('#picker-search')?.focus();
        else
            items[Math.max(0, Math.min(items.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1)))]?.focus();
        return;
    }
    if (pickerOpen && event.key === 'Escape' && !typing) {
        event.preventDefault();
        pickerOpen.classList.add('hidden');
        pickerPurpose = 'primary';
        cellByKey([...selection][0])?.focus({ preventScroll: true });
        return;
    }
    if (!typing && event.key === 'Enter' && selection.size && editorState.mode !== 'quick-entry' && !document.activeElement?.closest('button,.cell-context-menu') && !$('#note-sheet')) {
        const point = selectedPoint(), day = point && visibleGridDays()[point.row], cell = day && cellByKey(`${day.date}|${point.slot}`);
        if (cell) {
            event.preventDefault();
            openPicker(cell, 'actual');
            return;
        }
    }
    if (typing) {
        if (event.key === 'Enter' && !$('#floating-picker')?.classList.contains('hidden'))
            $('#picker-list button')?.click();
        if (event.key === 'Escape' && !$('#floating-picker')?.classList.contains('hidden')) {
            $('#floating-picker').classList.add('hidden');
            pickerPurpose = 'primary';
            cellByKey([...selection][0])?.focus({ preventScroll: true });
        }
        return;
    }
    // Navigation keys belong to whatever control has focus (a toolbar button, a
    // popover, a menu); the grid only takes them when focus is in the grid or nowhere.
    const focused = document.activeElement, inOtherControl = focused && focused !== document.body && !focused.closest('.time-grid');
    if (inOtherControl && editorState.mode !== 'quick-entry' && /^(Tab|Arrow(Up|Down|Left|Right)|Home|End|PageUp|PageDown| |Enter)$/.test(event.key))
        return;
    const command = EditorState.resolveKey(event, { mode: editorState.mode, hasSelection: selection.size > 0, textEditing: false });
    if (!command)
        return;
    event.preventDefault();
    switch (command.type) {
        case 'CANCEL_QUICK_ENTRY':
            closeQuickEntry();
            break;
        case 'COMMIT_QUICK_ENTRY':
            if (commitQuickEntry() && command.move)
                moveActive(command.move === 'left' ? 'ArrowLeft' : 'ArrowRight', false);
            break;
        case 'QUICK_ENTRY_BACKSPACE':
            quickEntry.buffer = quickEntry.buffer.slice(0, -1);
            if (quickEntry.buffer)
                renderQuickEntry();
            else
                closeQuickEntry();
            break;
        case 'APPEND_QUICK_ENTRY':
            appendQuickEntry(command.value);
            break;
        case 'ESCAPE':
            if ($('#cell-context-menu'))
                closeCellContextMenu();
            else if ($('#mood-popover'))
                closeMoodEditor();
            else if ($('#note-sheet'))
                closeNoteEditor();
            else
                clearSelection();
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
            pasteSelection();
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
        case 'OPEN_MOOD': {
            const key = [...selection][0], date = key?.split('|')[0] || new Date().toISOString().slice(0, 10), button = $(`[data-mood-date="${date}"]`);
            if (button)
                openMoodEditor(date, button);
            break;
        }
        case 'OPEN_SECONDARY': {
            const cell = cellByKey([...selection][0]);
            if (cell)
                openPicker(cell, 'secondary');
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
document.addEventListener('focusin', e => { const cell = e.target.closest?.('.slot[data-key]'); if (!cell || selection.size || dragState || fillState)
    return; const point = pointForCell(cell); if (!point || !Number.isInteger(point.row) || point.row < 0)
    return; activePoint = point; selectionBounds = { anchor: point, current: point }; selection = new Set([cell.dataset.key]); paintSelection(); updateSelectionUI(); });
document.addEventListener('click', e => { if (e.target.closest('.dialog-scrim')) return; if (!e.target.closest('.cell-context-menu'))
    closeCellContextMenu(); if (!e.target.closest('.floating-picker') && !e.target.closest('.slot') && !e.target.closest('#tray-more'))
    $('#floating-picker')?.classList.add('hidden'); if (!e.target.closest('.mood-popover') && !e.target.closest('[data-mood-date]'))
    closeMoodEditor(); if (!e.target.closest('.quick-entry') && !e.target.closest('.slot'))
    closeQuickEntry(); if ($('#note-sheet') && !e.target.closest('#note-sheet') && !e.target.closest('.slot') && !e.target.closest('#tray-note'))
    closeNoteEditor(); });
// From the moment a close begins, the page takes no more input, so nothing can
// change between the final save and the window closing. If the close is
// abandoned (a failed save the user chose to keep open), input comes back.
Storage.onPrepareClose(async () => {
    if (preparingToClose) return;
    preparingToClose = true;
    let saved = false;
    try {
        const note = $('#note-text');
        if (note && [...document.querySelectorAll('#note-sheet .note-input')].some(input => input.value !== input.dataset.initialValue)) {
            const choice = await showDialog({ title: 'Save this session note?', message: 'You have a note that hasn’t been saved yet.', actions: [{ label: 'Don’t Save', value: 'discard' }, { label: 'Cancel', value: 'cancel', role: 'cancel' }, { label: 'Save', value: 'save', role: 'default' }] });
            if (choice === 'cancel') { await Storage.completeClose({ cancelled: true }); return; }
            if (choice === 'save') commitActiveNote?.();
            else if (editorState.noteSession?.draftKey) sessionStorage.removeItem(editorState.noteSession.draftKey);
        }
        if (!await confirmLeaveSettings()) { await Storage.completeClose({ cancelled: true }); return; }
        // Freeze input only after draft decisions, then drain all pending edits.
        closingInProgress = true;
        document.body.inert = true;
        saved = await saveNow('Saving before close…');
        if (saved)
            await flushDriveBeforeClose();
        await Storage.completeClose({ saved });
    }
    catch (error) {
        saved = false;
        await Storage.completeClose({ saved: false }).catch(() => {});
        setSaveState('Save failed');
    }
    finally {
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
let driveStatus = null, driveSyncTimer = null, driveLastRun = 0, driveSetupOpen = false;
const DRIVE_LOGO = `<svg class="drive-logo" viewBox="0 0 87.3 78" aria-hidden="true"><path d="m6.6 66.85 3.85 6.65c.8 1.4 1.95 2.5 3.3 3.3l13.75-23.8h-27.5c0 1.55.4 3.1 1.2 4.5z" fill="#0066da"/><path d="m43.65 25-13.75-23.8c-1.35.8-2.5 1.9-3.3 3.3l-25.4 44a9.06 9.06 0 0 0 -1.2 4.5h27.5z" fill="#00ac47"/><path d="m73.55 76.8c1.35-.8 2.5-1.9 3.3-3.3l1.6-2.75 7.65-13.25c.8-1.4 1.2-2.95 1.2-4.5h-27.502l5.852 11.5z" fill="#ea4335"/><path d="m43.65 25 13.75-23.8c-1.35-.8-2.9-1.2-4.5-1.2h-18.5c-1.6 0-3.15.45-4.5 1.2z" fill="#00832d"/><path d="m59.8 53h-32.3l-13.75 23.8c1.35.8 2.9 1.2 4.5 1.2h50.8c1.6 0 3.15-.45 4.5-1.2z" fill="#2684fc"/><path d="m73.4 26.5-12.7-22c-.8-1.4-1.95-2.5-3.3-3.3l-13.75 23.8 16.15 28h27.45c0-1.55-.4-3.1-1.2-4.5z" fill="#ffba00"/></svg>`;
const driveErrorText = error => String(error?.message || error || 'Google Drive sync failed.').replace(/^Error invoking remote method '[^']+': (?:\w*Error: )?/, '');
function driveWhen(iso) {
    if (!iso)
        return '';
    const then = new Date(iso), minutes = Math.round((Date.now() - then) / 60000);
    if (minutes < 1)
        return 'just now';
    if (minutes < 60)
        return `${minutes} min ago`;
    return then.toDateString() === new Date().toDateString() ? `at ${then.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : `on ${then.toLocaleDateString([], { month: 'short', day: 'numeric' })}`;
}
function driveStatusLine(s = driveStatus) {
    if (!s?.connected)
        return { tone: 'off', text: 'Not connected' };
    if (s.busy)
        return { tone: 'busy', text: 'Syncing…' };
    if (s.conflict)
        return { tone: 'error', text: 'Paused — this computer and Google Drive both changed' };
    if (s.lastError)
        return { tone: 'error', text: s.lastError };
    if (s.lastSyncAt)
        return { tone: 'ok', text: `Synced ${driveWhen(s.lastSyncAt)}` };
    return { tone: 'off', text: 'Not synced yet' };
}
function driveSectionMarkup() {
    if (!Drive)
        return '';
    const s = driveStatus || {}, line = driveStatusLine(s);
    const status = `<span class="drive-status" data-tone="${line.tone}">${esc(line.text)}</span>`;
    let rows;
    if (s.connected) {
        rows = settingsRow(`<span class="drive-account">${DRIVE_LOGO}<strong>${esc(s.email || 'Google Drive')}</strong></span>`, status, `<div class="inline"><button class="button" data-drive="sync" ${s.busy ? 'disabled' : ''}>${s.conflict ? 'Resolve…' : 'Sync Now'}</button><button class="button" data-drive="disconnect">Disconnect</button></div>`)
            + settingsRow('Sync automatically', 'After edits, every few minutes, and before Chrono closes.', `<input class="switch" type="checkbox" data-drive="auto" ${s.autoSync ? 'checked' : ''}>`);
    }
    else if (s.configured && !driveSetupOpen) {
        rows = settingsRow(`<span class="drive-account">${DRIVE_LOGO}<strong>Google Drive</strong></span>`, 'Keep this tracker in sync on every computer you use, through your Google account.', `<div class="inline">${s.bundledCredentials ? '' : '<button class="button" data-drive="setup">Change Client…</button>'}<button class="button primary" data-drive="connect" ${s.busy ? 'disabled' : ''}>${s.busy ? 'Waiting for Google…' : 'Connect…'}</button></div>`)
            + (s.lastError ? settingsRow('Last attempt', '', `<span class="drive-status" data-tone="error">${esc(s.lastError)}</span>`) : '');
    }
    else if (!driveSetupOpen) {
        rows = settingsRow(`<span class="drive-account">${DRIVE_LOGO}<strong>Google Drive</strong></span>`, 'Keep this tracker in sync on every computer you use, through your Google account.', '<button class="button primary" data-drive="setup">Set Up…</button>');
    }
    else {
        rows = settingsRow('Google OAuth client', `<div class="drive-help">Chrono signs in with your own Google Cloud client, so no one else is involved.<ol><li>In <a href="https://console.cloud.google.com/apis/library/drive.googleapis.com" target="_blank" rel="noreferrer">Google Cloud</a>, enable the Google Drive API.</li><li>Under <a href="https://console.cloud.google.com/auth/clients" target="_blank" rel="noreferrer">Clients</a>, create a <b>Desktop app</b> client.</li><li>Paste its client ID and secret here. Use the same client on each computer.</li></ol></div>`, `<div class="drive-fields"><input type="text" id="drive-client-id" placeholder="Client ID (….apps.googleusercontent.com)" value="${esc(s.clientId || '')}" spellcheck="false" autocomplete="off"><input type="password" id="drive-client-secret" placeholder="Client secret" spellcheck="false" autocomplete="off"><div class="inline"><button class="button" data-drive="cancel-setup">Cancel</button><button class="button primary" data-drive="save-client">Save</button></div></div>`);
    }
    return `<section class="setting-section" id="drive-section"><h2>Sync</h2><div class="form-group" id="drive-panel">${rows}</div><p class="section-foot">Chrono keeps one file in a private app folder in your Google Drive that only Chrono can open. Your Google sign-in is encrypted on this computer. Before Chrono replaces your tracker with a synced copy, it saves a recovery point.</p></section>`;
}
function refreshDriveIndicator() {
    const indicator = $('#save-state');
    if (indicator) {
        const line = driveStatusLine();
        if (driveStatus?.connected)
            indicator.dataset.sync = line.tone === 'off' ? 'ok' : line.tone;
        else
            delete indicator.dataset.sync;
        indicator.title = driveStatus?.connected ? `${indicator.textContent} · Google Drive: ${line.text}` : indicator.textContent;
    }
}
function refreshDriveUI() {
    refreshDriveIndicator();
    const section = $('#drive-section');
    if (section && currentView === 'settings') {
        const focused = document.activeElement?.id;
        if (focused === 'drive-client-id' || focused === 'drive-client-secret')
            return;
        section.outerHTML = driveSectionMarkup();
    }
}
function setDriveStatus(next) {
    if (!next)
        return;
    const wasConnected = driveStatus?.connected;
    driveStatus = next;
    refreshDriveUI();
    if (next.connected && !wasConnected)
        scheduleDriveSync(1500);
}
function driveIdle() {
    return !savePending && !saveTimer && !closingInProgress && !preparingToClose && !dragState && !fillState && !settingsDirty
        && !document.querySelector('#note-sheet, #mood-popover, #chrono-dialog, #cell-context-menu, #quick-entry');
}
function scheduleDriveSync(delay = DRIVE_AUTO_DELAY_MS) {
    if (!Drive || !driveStatus?.connected || driveStatus.autoSync === false || driveStatus.conflict)
        return;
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
    if (!Drive)
        return null;
    driveLastRun = Date.now();
    try {
        const result = await Drive.sync({ interactive });
        setDriveStatus(result.status);
        if (interactive) {
            const messages = { pushed: 'Uploaded to Google Drive', pulled: 'Updated from Google Drive', 'in-sync': 'Already up to date', none: 'Nothing to sync yet', conflict: 'Sync paused until you choose a version' };
            toast(result.action === 'error' ? result.error : messages[result.action] || 'Synced');
        }
        return result;
    }
    catch (error) {
        if (interactive)
            toast(driveErrorText(error));
        return null;
    }
}
async function flushDriveBeforeClose() {
    if (!Drive || !driveStatus?.connected || driveStatus.autoSync === false || driveStatus.conflict)
        return;
    setSaveState('Syncing to Google Drive…');
    await Promise.race([Drive.sync({ pushOnly: true }).catch(() => null), new Promise(resolve => setTimeout(resolve, 8000))]);
}
async function reloadAfterDrivePull() {
    // Edits made while the pull was in flight (still waiting to save) are copied
    // first: the reload below would otherwise replace them.
    const unsavedVersion = saveVersion;
    const unsaved = savePending || saveTimer ? JSON.parse(JSON.stringify(state)) : null;
    clearTimeout(saveTimer);
    saveTimer = null;
    await saveQueue.catch(() => { });
    const stored = await Storage.load();
    if (!stored)
        return;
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
        kept = await keepUnsavedCopy(later, saveVersion) || kept;
    }
    const lostEdit = unsaved || later;
    clearTimeout(saveTimer);
    saveTimer = null;
    savePending = false;
    state = Core.normalize(stored);
    ensureDaysThroughToday();
    editHistory = Core.createEditHistory(100);
    resetSelection();
    render();
    setSaveState('Updated from Google Drive');
    toast(!lostEdit ? 'Updated from Google Drive'
        : kept ? 'Updated from Google Drive. An edit you made during the sync was kept as a recovery point (Settings → Recovery).'
            : 'Updated from Google Drive. An edit you made during the sync could not be kept.');
}
async function driveAction(action, control) {
    try {
        if (action === 'setup') {
            driveSetupOpen = true;
            refreshDriveUI();
            $('#drive-client-id')?.focus();
        }
        else if (action === 'cancel-setup') {
            driveSetupOpen = false;
            document.activeElement?.blur();
            refreshDriveUI();
        }
        else if (action === 'save-client') {
            const clientId = $('#drive-client-id')?.value.trim(), clientSecret = $('#drive-client-secret')?.value.trim();
            if (!clientId || !clientSecret) {
                toast('Enter both the client ID and the client secret');
                return;
            }
            const next = await Drive.setCredentials({ clientId, clientSecret });
            driveSetupOpen = false;
            document.activeElement?.blur();
            setDriveStatus(next);
            toast('Google client saved');
        }
        else if (action === 'connect') {
            toast('Finish signing in to Google in your browser');
            const result = await Drive.connect();
            setDriveStatus(result?.status || await Drive.status());
            toast(result?.action === 'error' ? result.error : 'Google Drive connected');
        }
        else if (action === 'disconnect') {
            const choice = await showDialog({ title: 'Disconnect Google Drive?', message: 'Chrono stops syncing on this computer. Your tracker stays here, and the copy in Google Drive stays there.', actions: [{ label: 'Cancel', value: 'cancel', role: 'cancel' }, { label: 'Disconnect', value: 'disconnect', role: 'destructive' }] });
            if (choice !== 'disconnect')
                return;
            clearTimeout(driveSyncTimer);
            setDriveStatus(await Drive.disconnect());
            toast('Google Drive disconnected');
        }
        else if (action === 'sync') {
            if (settingsDirty) {
                toast('Save or revert your settings changes first');
                return;
            }
            // Never sync over edits that didn't reach disk.
            if (!await saveNow()) {
                toast('Your latest edit isn’t saved yet, so sync was skipped. Try again in a moment.');
                return;
            }
            await runDriveSync({ interactive: true });
        }
        else if (action === 'auto') {
            setDriveStatus(await Drive.setAutoSync(control.checked));
            if (control.checked)
                scheduleDriveSync(1000);
        }
    }
    catch (error) {
        setDriveStatus(await Drive.status().catch(() => driveStatus));
        toast(driveErrorText(error));
    }
}
async function initDrive() {
    if (!Drive)
        return;
    document.addEventListener('click', e => { const button = e.target.closest('button[data-drive]'); if (button && !button.disabled)
        driveAction(button.dataset.drive, button); });
    document.addEventListener('change', e => { if (e.target.matches?.('input[data-drive="auto"]'))
        driveAction('auto', e.target); });
    document.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches?.('#drive-client-id, #drive-client-secret')) {
        e.preventDefault();
        e.stopPropagation();
        driveAction('save-client');
    } }, true);
    Drive.onStatus(setDriveStatus);
    Drive.onApplied(() => reloadAfterDrivePull());
    window.addEventListener('focus', () => { if (Date.now() - driveLastRun > 60000)
        scheduleDriveSync(1000); });
    setInterval(() => { if (Date.now() - driveLastRun >= DRIVE_POLL_MS - 1000)
        scheduleDriveSync(0); }, DRIVE_POLL_MS);
    setDriveStatus(await Drive.status());
    scheduleDriveSync(2500);
}
async function boot() { const version = await Storage.version(); if (version)
    document.querySelector('.brand-version').textContent = version; let payload = await Storage.load(); if (!payload)
    payload = await Storage.loadInitial(); state = Core.normalize(payload); ensureDaysThroughToday(); currentView = state.preferences.startView; selectedPeriod = state.preferences.overviewPeriod; { const anchor = state.days.some(d => d.date === localDateKey()) ? new Date() : dateObj(Core.latestDate(state)); selectedYear = anchor.getFullYear(); selectedMonth = anchor.getMonth(); } $$('.nav-button[data-view]').forEach(button => { const index = VIEW_ORDER.indexOf(button.dataset.view), name = button.dataset.view === 'settings' ? 'Settings' : button.textContent.trim(); button.title = `${name} (${shortcutLabel(index >= 0 ? `Mod+${index + 1}` : 'Mod+,')})`; }); render(); requestAnimationFrame(() => document.body.classList.add('ready')); initDrive().catch(() => { }); }
boot();
