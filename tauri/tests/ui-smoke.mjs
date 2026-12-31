// UI smoke test: serves ui/ on a local port, opens it in headless Edge (or
// Chrome), visits every page, every Settings tab, both side panels, Quick Find
// and the Weekly Review, and fails if the page throws or logs an error.
// Uses sample data only; it never touches %APPDATA%\Chrono.
//   node tests/ui-smoke.mjs            (exit code 0 = pass)
//   node tests/ui-smoke.mjs --shots    (also saves screenshots to tests/results/smoke)
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanUpOnExit } from './browser-cleanup.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', 'ui');
const shots = process.argv.includes('--shots') ? join(here, 'results', 'smoke') : null;
const types = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
};
const server = createServer((req, res) => {
  const path = normalize(
    join(
      root,
      decodeURIComponent(
        new URL(req.url, 'http://x').pathname === '/' ? '/index.html' : new URL(req.url, 'http://x').pathname,
      ),
    ),
  );
  if (!path.startsWith(root) || !existsSync(path)) {
    res.writeHead(404);
    res.end();
    return;
  }
  res.writeHead(200, { 'content-type': types[extname(path)] || 'application/octet-stream' });
  res.end(readFileSync(path));
}).listen(0);
const port = server.address().port;

const browsers = [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
];
const exe = browsers.find(existsSync);
if (!exe) {
  console.error('No Edge or Chrome found.');
  process.exit(2);
}
const debugPort = 9800 + Math.floor(Math.random() * 150);
const profile = mkdtempSync(join(tmpdir(), 'chrono-smoke-'));
const browser = spawn(
  exe,
  [
    '--headless=new',
    `--remote-debugging-port=${debugPort}`,
    `--user-data-dir=${profile}`,
    '--window-size=1440,900',
    'about:blank',
  ],
  { stdio: 'ignore' },
);
cleanUpOnExit(browser, profile);
const sleep = ms => new Promise(r => setTimeout(r, ms));
let target;
for (let i = 0; i < 60 && !target; i++) {
  try {
    target = (await (await fetch(`http://127.0.0.1:${debugPort}/json`)).json()).find(t => t.type === 'page');
  } catch {}
  if (!target) await sleep(200);
}
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise(r => ws.addEventListener('open', r));
let id = 0;
const waits = new Map(),
  problems = [];
ws.addEventListener('message', m => {
  const d = JSON.parse(m.data);
  if (d.id && waits.has(d.id)) {
    waits.get(d.id)(d);
    waits.delete(d.id);
  }
  if (d.method === 'Runtime.exceptionThrown')
    problems.push(
      'exception: ' +
        (d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text).split('\n')[0],
    );
  if (d.method === 'Runtime.consoleAPICalled' && d.params.type === 'error')
    problems.push(
      'console.error: ' +
        d.params.args
          .map(a => a.value ?? a.description)
          .join(' ')
          .slice(0, 200),
    );
});
const send = (method, params = {}) =>
  new Promise(r => {
    const i = ++id;
    waits.set(i, r);
    ws.send(JSON.stringify({ id: i, method, params }));
  });
const run = async (label, expr) => {
  const r = await send('Runtime.evaluate', {
    expression: `(async () => { ${expr} })()`,
    awaitPromise: true,
    returnByValue: true,
  });
  if (r.result?.exceptionDetails)
    problems.push(
      `${label}: ` +
        (r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text).split('\n')[0],
    );
  return r.result?.result?.value;
};
const shot = async name => {
  if (!shots) return;
  mkdirSync(shots, { recursive: true });
  const r = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(join(shots, name + '.png'), Buffer.from(r.result.data, 'base64'));
};

await send('Page.enable');
await send('Runtime.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url: `http://localhost:${port}/` });
// Wait for the app to load its data, not a fixed time: on a slow CI runner 2.5 s wasn't enough,
// and the first steps (dark appearance and views) found no state yet (2026-12-04).
let loaded = false;
for (let i = 0; i < 150 && !loaded; i++) {
  await sleep(200);
  loaded = await run(
    'load',
    `try { return typeof state !== 'undefined' && !!state?.days && document.querySelector('#app')?.children.length > 0; } catch { return false; }`,
  );
}
if (!loaded) problems.push('the app did not load within 30 s');
await sleep(500); // let the first render settle
console.log(`Browser: ${await run('browser', 'return navigator.userAgent')}`);
const checks = [];
const step = async (label, expr, expect) => {
  const before = problems.length;
  const value = await run(label, expr);
  await sleep(350);
  const ok = problems.length === before && (expect ? expect(value) : true);
  checks.push([ok, label, ok ? '' : JSON.stringify(value)]);
  await shot(label.replace(/[^a-z0-9]+/gi, '-'));
};

for (const theme of ['dark', 'light']) {
  await step(
    `${theme} appearance`,
    `state.preferences.appearance = '${theme}'; applyTheme(); render(); return document.documentElement.dataset.theme`,
    v => v === theme,
  );
  for (const view of ['tracker', 'monthly', 'range', 'events', 'dashboard', 'analysis', 'notes', 'review'])
    await step(
      `${theme} ${view}`,
      `await switchView('${view}'); return document.querySelector('#app').children.length`,
      n => n > 0,
    );
  for (const tab of [
    'general',
    'timeline',
    'goals',
    'activities',
    'sidebar',
    'accounts',
    'data',
    'recurring',
    'beta',
    'about',
  ])
    await step(
      `${theme} settings ${tab}`,
      `await openSettings('${tab}'); return !!document.querySelector('[data-pane="${tab}"]:not([hidden])')`,
      v => v === true,
    );
}
await step(
  'calendar panel',
  `await switchView('tracker'); document.getElementById('toggle-calendar').click(); await new Promise(r => setTimeout(r, 900)); return !!document.querySelector('.cal-panel')`,
  v => v,
);
// F-14: a new tracker shows neither optional panel; Settings switches them on.
await step(
  'new tracker hides things and macrotrack',
  `await switchView('tracker'); const hidden = id => getComputedStyle(document.getElementById(id)).display === 'none'; return hidden('toggle-things') && hidden('toggle-macro') && state.preferences.optionalPanels?.things === false`,
  v => v === true,
);
await step(
  'settings switches panels on',
  `await openSettings('general'); for (const name of ['things', 'macrotrack']) { const sw = document.querySelector('[data-panel-switch="' + name + '"]'); sw.checked = true; sw.dispatchEvent(new Event('change', { bubbles: true })); } await switchView('tracker'); const shown = id => getComputedStyle(document.getElementById(id)).display !== 'none'; return shown('toggle-things') && shown('toggle-macro')`,
  v => v === true,
);
await step(
  'things panel',
  `document.getElementById('toggle-things').click(); await new Promise(r => setTimeout(r, 900)); return !!document.querySelector('.th-panel') && !document.querySelector('.cal-panel')`,
  v => v,
);
await step(
  'things open a to-do',
  `document.querySelector('[data-expand]')?.click(); await new Promise(r => setTimeout(r, 300)); return !!document.querySelector('.th-item.open')`,
  v => v,
);
await step(
  'macrotrack panel',
  `document.getElementById('toggle-macro').click(); await new Promise(r => setTimeout(r, 900)); return !!document.querySelector('.mt-panel') && !document.querySelector('.th-panel:not(.mt-panel)') && !!document.querySelector('.mt-summary')`,
  v => v,
);
await step(
  'macrotrack search shows matches',
  `document.querySelector('[data-act=add]').click(); await new Promise(r => setTimeout(r, 300)); const q = document.getElementById('mt-q'); q.value = 'pb & j'; q.dispatchEvent(new Event('input', { bubbles: true })); await new Promise(r => setTimeout(r, 400)); const first = document.querySelector('[data-food] .th-title')?.textContent || ''; await new Promise(r => setTimeout(r, 50)); globalThis.__mtFirst = first; return [first, [...document.querySelectorAll('.mt-results .th-sub')].map(h => h.textContent).join('|')]`,
  ([t, heads]) => /peanut butter/i.test(t) && heads.includes('Common foods'),
);
await step(
  'macrotrack search and log',
  `const before = document.querySelectorAll('.mt-entry').length; if (!document.getElementById('mt-q')) document.querySelector('[data-act=add]').click(); await new Promise(r => setTimeout(r, 300)); const q = document.getElementById('mt-q'); q.value = 'cup of coffee'; q.dispatchEvent(new Event('input', { bubbles: true })); await new Promise(r => setTimeout(r, 300)); document.querySelector('[data-food]').click(); await new Promise(r => setTimeout(r, 300)); document.querySelector('[data-act=log]').click(); await new Promise(r => setTimeout(r, 500)); return document.querySelectorAll('.mt-entry').length - before`,
  n => n === 1,
);
await step(
  'macrotrack quick add',
  `document.querySelector('[data-tab=quick]').click(); await new Promise(r => setTimeout(r, 300)); const k = document.getElementById('mt-q-kcal'); k.value = '450'; k.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('[data-act=log-quick]').click(); await new Promise(r => setTimeout(r, 500)); return [...document.querySelectorAll('.mt-entry .th-title')].some(e => e.textContent === 'Quick add')`,
  v => v,
);
await step(
  'macrotrack edit and delete',
  `const n = document.querySelectorAll('.mt-entry').length; document.querySelector('.mt-entry [data-expand]').click(); await new Promise(r => setTimeout(r, 300)); document.querySelector('[data-del]').click(); await new Promise(r => setTimeout(r, 500)); return n - document.querySelectorAll('.mt-entry').length`,
  n => n === 1,
);
await step(
  'macrotrack closes when things opens',
  `document.getElementById('toggle-things').click(); await new Promise(r => setTimeout(r, 600)); const ok = !document.querySelector('.mt-panel'); document.getElementById('toggle-things').click(); await new Promise(r => setTimeout(r, 300)); return ok`,
  v => v,
);
await step(
  'quick find',
  `window.ChronoQuickFind.open(); const i = document.getElementById('qf-input'); i.value = 'time'; i.dispatchEvent(new Event('input')); await new Promise(r => setTimeout(r, 200)); const n = document.querySelectorAll('.qf-item').length; window.ChronoQuickFind.close(); return n`,
  n => n > 0,
);
await step(
  'edit a cell and save',
  `await switchView('tracker'); const before = localStorage.getItem('time-tracker-state'); const code = state.categories.find(c => c.code !== 'X' && c.active).code; await selectSlots(localDateKey(), 2, 3); assignSelection(code); for (let i = 0; i < 20 && localStorage.getItem('time-tracker-state') === before; i++) await new Promise(r => setTimeout(r, 250)); const saved = JSON.parse(localStorage.getItem('time-tracker-state') || 'null'); return !!saved && saved.days.find(d => d.date === localDateKey())?.slots[2] === code`,
  v => v === true,
);
// 1.2: day tags, Ctrl+K actions and the 24-hour clock.
await step(
  'a day tagged from the cell menu shows a dot and is left out of the Overview',
  `await switchView('tracker'); const today = localDateKey(); await selectSlots(today, 4, 4); const cell = document.querySelector('[data-key="' + today + '|4"]'); cell.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 200, clientY: 200 })); await new Promise(r => setTimeout(r, 200)); const item = document.querySelector('#cell-context-menu [data-day-tag="sick"]'); if (!item) return 'no menu item'; item.click(); await new Promise(r => setTimeout(r, 300)); const dot = !!document.querySelector('[data-grid-date="' + today + '"] .day-tags i'); const tagged = !!dayByDate(today)?.tags?.includes('sick'); await switchView('dashboard'); await new Promise(r => setTimeout(r, 300)); const note = /tagged day left out/.test(document.querySelector('.page-overview .page-sub')?.textContent || ''); delete dayByDate(today).tags; save(); await switchView('tracker'); return [dot, tagged, note].join('|')`,
  v => v === 'true|true|true',
);
await step(
  'quick find offers actions: go to a date, appearance, log an activity now',
  `window.ChronoQuickFind.open(); const input = document.getElementById('qf-input'); const titles = async q => { input.value = q; input.dispatchEvent(new Event('input')); await new Promise(r => setTimeout(r, 120)); return [...document.querySelectorAll('.qf-item .qf-title')].map(e => e.textContent); }; const date = await titles('tomorrow'); const theme = await titles('dark'); const name = state.categories.find(x => x.active && x.code !== 'X').name; const log = await titles(name); window.ChronoQuickFind.close(); return [date.some(t => t.startsWith('Go to ')), theme.some(t => t.startsWith('Appearance: ')), log.includes('Log ' + name + ' now')].join('|')`,
  v => v === 'true|true|true',
);
await step(
  'the 24-hour clock reaches the timeline and goes back',
  `await switchView('tracker'); setPreference('timeFormat', '24', { rerender: true }); Core.setTimeFormat('24'); render(); await new Promise(r => setTimeout(r, 200)); const head = document.querySelector('.time-head[title]')?.getAttribute('title'); const label = slotLabels[29]; Core.setTimeFormat('12'); setPreference('timeFormat', '12', { rerender: true }); render(); const twelve = slotLabels[29]; Core.setTimeFormat('system'); setPreference('timeFormat', 'system', { rerender: true }); return [head, label, twelve].join('|')`,
  v => v === '00:00|14:30|2:30 PM',
);
// 1.2.1: the Beta switches, goal history and Overview's tag filter.
await step(
  'Settings › Beta lists the new features, and switching one off hides it',
  `await openSettings('beta'); await new Promise(r => setTimeout(r, 200)); const boxes = document.querySelectorAll('#features-card [data-feature]').length; const box = document.querySelector('#features-card [data-feature="dayTags"]'); box.checked = false; box.dispatchEvent(new Event('change', { bubbles: true })); await new Promise(r => setTimeout(r, 100)); const today = localDateKey(); dayByDate(today).tags = ['sick']; const off = Core.excludedDates(state).size === 0 && !window.ChronoFeatures.on('dayTags'); const again = document.querySelector('#features-card [data-feature="dayTags"]'); again.checked = true; again.dispatchEvent(new Event('change', { bubbles: true })); const on = Core.excludedDates(state).has(today); delete dayByDate(today).tags; save(); return [boxes, off, on].join('|')`,
  v => v === '13|true|true',
);
await step(
  'Weekly Review shows goal history for each goal',
  `const code = state.categories.find(x => x.active && x.code !== 'X').code; const before = state.goals.activityTargets; state.goals.activityTargets = [Core.activityGoal(code, 1, 'day')]; await switchView('review'); await new Promise(r => setTimeout(r, 200)); const rows = document.querySelectorAll('.rv-goal-history .gh-row').length; const marks = document.querySelectorAll('.rv-goal-history .gh-row:last-child .gh-marks i').length; state.goals.activityTargets = before; return [rows > 0, marks].join('|')`,
  v => v === 'true|12',
);
await step(
  'Overview can show only the days with one tag, and go back',
  `const today = localDateKey(); dayByDate(today).tags = ['travel']; await switchView('dashboard'); await new Promise(r => setTimeout(r, 200)); const select = document.getElementById('overview-tag'); if (!select) return 'no filter'; select.value = 'travel'; select.dispatchEvent(new Event('change', { bubbles: true })); await new Promise(r => setTimeout(r, 200)); const chosen = document.getElementById('overview-tag')?.value; const back = document.getElementById('overview-tag'); back.value = ''; back.dispatchEvent(new Event('change', { bubbles: true })); await new Promise(r => setTimeout(r, 100)); delete dayByDate(today).tags; save(); return [chosen, document.getElementById('overview-tag')?.value].join('|')`,
  v => v === 'travel|',
);
// E-09 (2026-12-04): a tagged day keeps its date number visible: the tag dots sit beside it, not
// over it, on today (accent pill) and on a two-digit date (the widest number).
await step(
  'day-tag dots sit beside the date number',
  `await switchView('tracker'); const today = localDateKey(); const wide = [...document.querySelectorAll('[data-grid-date]')].map(r => r.dataset.gridDate).find(d => d !== today && Number(d.slice(8)) >= 20); const dates = [today, wide].filter(Boolean); for (const d of dates) dayByDate(d).tags = ['sick', 'travel']; render(); await new Promise(r => setTimeout(r, 300)); const out = dates.map(d => { const row = document.querySelector('[data-grid-date="' + d + '"]'); const dots = row?.querySelector('.date > .day-tags'), num = row?.querySelector('.date > span'); if (!dots || !num) return 'missing'; const a = dots.getBoundingClientRect(), b = num.getBoundingClientRect(), c = row.querySelector('.date').getBoundingClientRect(); const clear = a.right <= b.left + 0.5 && a.left >= c.left - 0.5 && a.top >= c.top - 0.5 && a.bottom <= c.bottom + 0.5; return clear && dots.children.length === 2 && num.textContent.trim() === String(Number(d.slice(8))); }); for (const d of dates) delete dayByDate(d).tags; save(); render(); return out.join('|') + '|' + dates.length`,
  v => v === 'true|true|2',
);
// 1.2.1: day tags are set up in Settings › Activities: a tag repeats on weekdays (and a day can
// be untagged from it), says how its days count, moves, and more can be added.
await step(
  'Settings › Activities edits day tags: weekdays, how they count, order, add',
  `const before = JSON.stringify(state.dayTags); const today = localDateKey(); const wd = new Date().getDay(); delete dayByDate(today).tags; state.dayTags = state.dayTags.map((t, k) => { if (k) return t; const { weekdays, ...rest } = t; return rest; }); save(); await openSettings('activities'); await new Promise(r => setTimeout(r, 300)); const card = document.querySelector('.settings-v2 [data-pane="activities"] #day-tags-card'); if (!card) return 'no card'; const inGoals = !!document.querySelector('.settings-v2 [data-pane="goals"] #day-tags-card'); const id = state.dayTags[0].id; card.querySelector('[data-day-tag-row="0"] [data-day-tag-weekday="' + wd + '"]').click(); await new Promise(r => setTimeout(r, 100)); const repeats = state.dayTags[0].weekdays?.includes(wd) && Core.dayTagIds(state, dayByDate(today)).includes(id); const focus = document.activeElement?.dataset?.dayTagWeekday === String(wd); const counts = document.querySelector('#day-tags-card [data-day-tag-row="0"] [data-day-tag-field="counts"]'); counts.value = 'goals'; counts.dispatchEvent(new Event('change', { bubbles: true })); const goalsOff = state.dayTags[0].skipGoals === true && !state.dayTags[0].exclude && Core.excludedDates(state, 'goals').has(today) && !Core.excludedDates(state).has(today); await switchView('tracker'); await selectSlots(today, 4, 4); const cell = document.querySelector('[data-key="' + today + '|4"]'); cell.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 200, clientY: 200 })); await new Promise(r => setTimeout(r, 200)); const item = document.querySelector('#cell-context-menu [data-day-tag="' + id + '"]'); const checked = item?.getAttribute('aria-checked') === 'true'; item?.click(); await new Promise(r => setTimeout(r, 200)); const untagged = !!dayByDate(today).tags?.includes('-' + id) && !Core.dayTagIds(state, dayByDate(today)).includes(id); await openSettings('activities'); await new Promise(r => setTimeout(r, 300)); document.querySelector('#day-tags-card [data-day-tag-row="0"] [data-day-tag-move="1"]').click(); const moved = state.dayTags[1].id === id; const n = state.dayTags.length; document.getElementById('day-tag-add').click(); await new Promise(r => setTimeout(r, 100)); const added = state.dayTags.length === n + 1 && state.dayTags.at(-1).name === 'New tag' && state.dayTags.at(-1).exclude === false && document.querySelectorAll('#day-tags-card [data-day-tag-row]').length === n + 1; state.dayTags = JSON.parse(before); delete dayByDate(today).tags; save(); render(); return [!inGoals, repeats, focus, goalsOff, checked, untagged, moved, added].join('|')`,
  v => v === 'true|true|true|true|true|true|true|true',
);
// E-01 (2026-12-03): a tracker saved without its empty future days still shows every date.
await step(
  'the timeline shows every date when the saved tracker has gaps',
  `await switchView('tracker'); const today = localDateKey(); const ahead = n => { const d = new Date(today + 'T12:00:00'); d.setDate(d.getDate() + n); return localDateKey(d); }; const copy = JSON.parse(JSON.stringify(state)); copy.days = copy.days.filter(d => !(d.date > ahead(0) && d.date < ahead(4))); const plan = copy.days.find(d => d.date === ahead(4)); if (plan) { plan.slots[20] = state.categories.find(c => c.active && c.code !== 'X').code; plan.planned[20] = true; } state = Core.normalize(copy); render(); await new Promise(r => setTimeout(r, 300)); const rows = [1, 2, 3].map(n => !!document.querySelector('[data-grid-date="' + ahead(n) + '"]')); if (plan) { const p = dayByDate(ahead(4)); p.slots[20] = null; p.planned[20] = false; } return rows.join('|')`,
  v => v === 'true|true|true',
);
await step(
  'recurring block shows',
  `await switchView('tracker'); const c = state.categories.find(x => x.active && x.code !== 'X').code; state.recurring.push({ id: 'rtest', code: c, days: [0,1,2,3,4,5,6], from: 46, to: 47, start: null, end: null, paused: false, skip: [] }); window.ChronoRecurring.refresh(); await new Promise(r => setTimeout(r, 300)); const n = document.querySelectorAll('.rec-pill').length; state.recurring = state.recurring.filter(r => r.id !== 'rtest'); return n`,
  n => n > 0,
);
await step(
  'project picker',
  `await selectSlots(localDateKey(), 4, 5); window.ChronoBeta.openProjectPicker(); const ok = !!document.querySelector('.project-picker'); document.querySelector('.project-picker')?.remove(); return ok`,
  v => v,
);
await step(
  'csv round trip',
  `const rows = window.ChronoExtras.parseCSV(window.ChronoExtras.toCSV().slice(1)); return rows.length > 1 && rows[0][0] === 'date'`,
  v => v,
);
await step('phone summary', `return window.ChronoExtras.phoneHTML().length`, n => n > 500);
await step(
  'mood panel',
  `await switchView('analysis'); await new Promise(r => setTimeout(r, 300)); return !!document.querySelector('.mood-panel')`,
  v => v,
);
await step(
  'month review',
  `reviewMode = 'month'; await switchView('review'); const ok = !!document.querySelector('.rv-mode'); reviewMode = 'year'; render(); await new Promise(r => setTimeout(r, 200)); const y = !!document.querySelector('.rv-mode'); reviewMode = 'week'; return ok && y`,
  v => v,
);
await step(
  'app icon picker',
  `await openSettings('general'); await new Promise(r => setTimeout(r, 300)); const n = document.querySelectorAll('[data-app-icon]').length; document.querySelector('[data-app-icon="ring-hands"]').click(); await new Promise(r => setTimeout(r, 300)); const ok = state.preferences.appIcon === 'ring-hands'; document.querySelector('[data-app-icon="dial"]').click(); document.querySelector('#app-icon-group').scrollIntoView(); return ok && n`,
  n => n >= 20,
);
// E-07, E-08 (2026-12-04): grids draw 48 half-hours, every Insights row starts in the label
// column, and the date column sits between the weekday and 12 AM, not over 12:30.
await step(
  'grid headers have 48 half-hours and rows line up with them',
  `await switchView('tracker'); await new Promise(r => setTimeout(r, 200)); document.querySelector('#tracker-scroll').scrollLeft = 0; const heads = document.querySelectorAll('.grid-head .time-head').length; const row = document.querySelector('.grid-row'); const box = sel => row.querySelector(sel).getBoundingClientRect(); const day = box(':scope > .day'), date = box(':scope > .date'), first = box(':scope > .slot'); const placed = Math.abs(date.left - day.right) < 1 && date.right <= first.left + 1; selectedPeriod = 'Last 90 Days'; await switchView('analysis'); await new Promise(r => setTimeout(r, 300)); const g = document.querySelector('.heatmap'); const columns = g ? getComputedStyle(g).gridTemplateColumns.split(' ').length : 0; const times = g ? g.querySelectorAll('.heat-time').length : 0; const label = g?.querySelectorAll('.heat-label')[1]; const aligned = !!label && label.offsetLeft === g.querySelector('.heat-corner').offsetLeft; return [heads, placed, times, columns, aligned].join('|')`,
  v => v === '48|true|48|49|true',
);
await step(
  'insights heatmap fits',
  `selectedPeriod = 'Last 90 Days'; await switchView('analysis'); await new Promise(r => setTimeout(r, 400)); const s = document.querySelector('.heat-scroll'); const ok = !!s && s.scrollWidth <= s.clientWidth + 1; return ok`,
  v => v === true,
);
await step(
  'sleep panel',
  `selectedPeriod = 'Last 90 Days'; await switchView('analysis'); await new Promise(r => setTimeout(r, 300)); return !!document.querySelector('.sleep-panel')`,
  v => v,
);
await step(
  'year wrapped',
  `reviewMode = 'year'; await switchView('review'); await new Promise(r => setTimeout(r, 300)); document.getElementById('open-wrapped')?.click(); await new Promise(r => setTimeout(r, 300)); const ok = !!document.querySelector('.page-wrapped'); reviewMode = 'week'; return ok`,
  v => v,
);
// F-07: the Every-day chart must fit for any length of history. Synthetic ranges of fixed
// dates are drawn into the real Overview card, so the result no longer depends on today's date.
await step(
  'overview all time fits',
  `selectedPeriod = 'All Time'; await switchView('dashboard'); await new Promise(r => setTimeout(r, 400)); const host = document.querySelector('.ovd')?.parentElement; if (!host) return 'no chart'; const original = host.innerHTML; const bad = []; for (const n of [7, 14, 30, 70, 71, 120, 200, 314, 365, 400, 401, 730, 1826]) { const start = new Date('2020-01-06T12:00:00'); const days = Array.from({ length: n }, (_, i) => { const d = new Date(start); d.setDate(d.getDate() + i); return { date: localDateKey(d), total: 9, by: new Map([[state.categories[0].group, 9]]) }; }); host.innerHTML = stackedDays(days, [state.categories[0].group]); const b = host.querySelector('.ovd-bars'); if (!b || b.scrollWidth > b.clientWidth + 1) bad.push(n + ' days: ' + (b ? b.scrollWidth + '>' + b.clientWidth : 'none')); } host.innerHTML = original; selectedPeriod = 'Last 7 Days'; return bad.length ? bad.join('; ') : true`,
  v => v === true,
);
await step(
  'hide notes page',
  `await openSettings('sidebar'); const sw = document.querySelector('[data-sidebar-page="notes"]'); sw.checked = false; sw.dispatchEvent(new Event('change', { bubbles: true })); const hid = document.querySelector('.side-nav [data-view="notes"]').hidden; sw.checked = true; sw.dispatchEvent(new Event('change', { bubbles: true })); return hid && !document.querySelector('.side-nav [data-view="notes"]').hidden`,
  v => v === true,
);
await step(
  'autofit off shows zoom',
  `await switchView('tracker'); document.getElementById('toggle-autofit').click(); await new Promise(r => setTimeout(r, 400)); const ok = !!document.getElementById('grid-zoom'); document.getElementById('toggle-autofit').click(); await new Promise(r => setTimeout(r, 300)); return ok && !document.getElementById('grid-zoom')`,
  v => v === true,
);
await step(
  'zoom slider look',
  `setAutoFit(false); await new Promise(r => setTimeout(r, 400)); return !!document.getElementById('grid-zoom')`,
  v => v,
);
await step(
  'autofit back on',
  `setAutoFit(true); await new Promise(r => setTimeout(r, 300)); return !document.getElementById('grid-zoom')`,
  v => v,
);
await step(
  'range picker',
  `await switchView('range'); await new Promise(r => setTimeout(r, 300)); document.getElementById('range-pill').click(); await new Promise(r => setTimeout(r, 200)); const ok = document.querySelectorAll('.rp-day').length === 42 && window.ChronoRangePicker.parse('10/5/2026') === '2026-10-05' && window.ChronoRangePicker.parse('Oct 5 2026') === '2026-10-05'; return ok`,
  v => v === true,
);
await step(
  'insights top',
  `selectedPeriod = 'Last 90 Days'; await switchView('analysis'); await new Promise(r => setTimeout(r, 300)); document.getElementById('app').scrollTop = 0; document.querySelector('#app > .page').scrollTop = 0; const c = document.querySelector('.combinations-panel'); return c ? [...c.querySelectorAll('*')].filter(e => { const s = getComputedStyle(e); return (parseFloat(s.borderTopWidth) > 0 || parseFloat(s.borderBottomWidth) > 0) && e.offsetHeight < 4; }).map(e => e.className).join('|') + ' :: ' + c.nextElementSibling?.className : 'none'`,
  v => true,
);
await step(
  'every sidebar tile',
  `state.preferences.sidebarTiles = ['today','week','upcoming','now','month','sleep','streak','goals','things','macro']; window.ChronoGlance.refresh(); await new Promise(r => setTimeout(r, 300)); return document.querySelectorAll('#side-glance .sg-tile').length`,
  n => n >= 9,
);
// Audit 2026-11-14, #3: Windows caption buttons, 46 px wide and as tall as the title bar,
// flush with the window's right edge, with Maximize / Restore Down following the window.
await step(
  'windows caption buttons',
  `const bar = document.querySelector('.app-titlebar').getBoundingClientRect(); const r = [...document.querySelectorAll('.wc')].map(b => b.getBoundingClientRect()); const sized = r.length === 3 && r.every(x => Math.round(x.width) === 46 && Math.abs(x.height - bar.height) < 1); const flush = Math.abs(r[2].right - innerWidth) < 1; document.body.classList.add('is-maximized'); const restore = getComputedStyle(document.querySelector('.wc-glyph-restore')).display !== 'none' && getComputedStyle(document.querySelector('.wc-glyph-max')).display === 'none'; document.body.classList.remove('is-maximized'); return sized && flush && restore ? 'ok' : JSON.stringify({ bar: bar.height, r: r.map(x => [x.width, x.height, x.right]), innerWidth, restore })`,
  v => v === 'ok',
);
// 1.2.2: File › Hide to Tray, Ctrl+M (Chronus keeps running, for a ChatGPT dot's --log). The
// key itself needs the desktop app: e2e.js tray presses it and checks the window hides.
await step(
  'File has Hide to Tray, Ctrl+M',
  `document.querySelector('#menubar [data-menu="File"]')?.click(); await new Promise(r => setTimeout(r, 200)); const item = [...document.querySelectorAll('.menu-item')].find(b => /Hide to Tray/.test(b.textContent)); const kbd = item?.querySelector('kbd')?.textContent || ''; document.body.click(); await new Promise(r => setTimeout(r, 100)); return Boolean(item) + '|' + /M$/.test(kbd.trim()) + '|' + !document.querySelector('.menu-item')`,
  v => v === 'true|true|true',
);
// Audit 2026-11-14, #7: the Today tile and the unlogged-time note measure the same span,
// so logged + unlogged adds up to the tile's "of the N h since …".
await step(
  'today tile and unlogged note agree',
  `state.preferences.gapNudge = true; try { sessionStorage.removeItem('chrono.nudge'); } catch {} window.ChronoGlance.refresh(); await new Promise(r => setTimeout(r, 300)); const t = document.querySelector('[data-tile="today"]'); const span = t?.querySelector('.sg-sub')?.textContent.match(/of the ([0-9.]+) h since/); const sub = t?.querySelector('.sg-sub')?.textContent || ''; if (!span) return /day starts at/.test(sub) ? 'before the day starts' : 'no span: ' + sub; const logged = parseFloat(t.querySelector('.sg-big').textContent), n = document.querySelector('.sg-nudge b'), unlogged = n ? parseFloat(n.textContent) : 0, total = parseFloat(span[1]); return (n ? logged + unlogged === total : total - logged < 1.5) ? 'ok' : logged + ' + ' + unlogged + ' vs ' + total`,
  v => v === 'ok' || v === 'before the day starts',
);

// Audit 2026-11-14, #16: every control in Settings has an accessible name (its own label,
// or the row label that form-labels.js links), and the Timeline's focusable cell is named.
await step(
  'settings controls are named',
  `const name = el => { const by = el.getAttribute('aria-labelledby'); if (by) return by.split(' ').map(id => document.getElementById(id)?.textContent || '').join(' ').trim(); return (el.getAttribute('aria-label') || el.closest('label')?.textContent || (el.id && document.querySelector('label[for="' + el.id + '"]')?.textContent) || '').trim(); }; const missing = []; for (const tab of ['general', 'timeline', 'goals', 'activities', 'sidebar', 'accounts', 'data', 'recurring', 'beta', 'about']) { await openSettings(tab); await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))); for (const el of document.querySelectorAll('[data-pane="' + tab + '"]:not([hidden]) .form-control :is(input:not([type="hidden"]), select, textarea)')) if (!name(el)) missing.push(tab + ':' + (el.id || el.className)); } return missing.length ? missing.join(', ') : 'ok'`,
  v => v === 'ok',
);
await step(
  'focused timeline cell is named',
  `await switchView('tracker'); await new Promise(r => setTimeout(r, 200)); const cell = document.querySelector('.time-grid .slot[tabindex="0"]'); return cell?.getAttribute('aria-label') || 'none'`,
  v => /\d{1,2}:\d{2}\s?(AM|PM)/i.test(v),
);
// Audit 2026-11-14, #17: if older days can't be loaded (and the retry fails), pages that add
// them up say so; Try again clears the notice once the load works.
await step(
  'history load failure is shown',
  `const real = { from: Storage.historyFrom, load: Storage.loadHistory, mark: Storage.markFullHistory }; let from = '2026-10-01'; Storage.historyFrom = () => from; Storage.markFullHistory = () => { from = null; }; Storage.loadHistory = async () => { throw new Error('disk unavailable'); }; await switchView('dashboard'); await loadOlderHistory(); await new Promise(r => setTimeout(r, HistoryNotice.RETRY_MS + 400)); const shown = !!document.querySelector('.history-notice'); const onTimeline = (await switchView('tracker'), !!document.querySelector('.history-notice')); await switchView('dashboard'); Storage.loadHistory = async () => ({ days: [] }); document.querySelector('.history-notice button').click(); await new Promise(r => setTimeout(r, 400)); const cleared = !document.querySelector('.history-notice'); Storage.historyFrom = real.from; Storage.loadHistory = real.load; Storage.markFullHistory = real.mark; return JSON.stringify({ shown, onTimeline, cleared })`,
  v => v === JSON.stringify({ shown: true, onTimeline: false, cleared: true }),
);
// A chip under the note's With field redraws itself when clicked. The page-wide click handler
// read that as a click outside the note and closed it (2026-11-21), so this clicks a chip with
// real mouse events, the only way to catch it.
await run(
  'note with chip: open',
  `document.querySelector('.first-run-dismiss')?.click(); await switchView('tracker'); const cell = document.querySelector('.time-grid .slot.filled'); const [day, i] = cell.dataset.key.split('|'); await selectSlots(day, +i, +i); openNoteEditor(); return 1`,
);
await sleep(400);
const chipAt = await run(
  'note with chip: find',
  `const c = document.querySelector('.note-with-chip'); if (!c) return null; const r = c.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, name: c.textContent }`,
);
if (chipAt) {
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased'])
    await send('Input.dispatchMouseEvent', { type, x: chipAt.x, y: chipAt.y, button: 'left', clickCount: 1 });
}
await step(
  'clicking a "with" chip in a note keeps the note open and fills the field',
  `return JSON.stringify({ open: !!document.querySelector('#note-sheet'), value: document.querySelector('#note-with')?.value || '' })`,
  v => Boolean(chipAt) && v === JSON.stringify({ open: true, value: chipAt.name }),
);
await step(
  'the note editor opens in the Activities pane, and floats beside the selection when the pane is hidden',
  `const rail = document.querySelector('.activity-rail').getBoundingClientRect(), s = document.querySelector('#note-sheet').getBoundingClientRect(); const docked = document.querySelector('#note-sheet').classList.contains('note-docked') && Math.abs(s.left - rail.left) < 1 && Math.abs(s.width - rail.width) < 1; closeNoteEditor(); const was = document.body.dataset.activityRail; document.body.dataset.activityRail = 'hidden'; await new Promise(r => setTimeout(r, 100)); const cell = document.querySelector('.time-grid .slot.filled'); const [day, i] = cell.dataset.key.split('|'); await selectSlots(day, +i, +i); openNoteEditor(); const floats = document.querySelector('#note-sheet')?.classList.contains('note-popover'); closeNoteEditor(); document.body.dataset.activityRail = was; return JSON.stringify({ docked, floats })`,
  v => v === JSON.stringify({ docked: true, floats: true }),
);
await run('note with chip: close', `closeNoteEditor(); return 1`);
// Choosing what a note covers rebuilds the editor; it replayed its fade-in each time, so the
// Activities pane flashed through behind it (2026-11-21). Only keyframe animations count:
// with reduced motion on (as on CI's runner), base.css turns every style change into a
// 0.01 ms transition, which shows up in getAnimations() but can't be seen.
await step(
  'switching what a note covers does not replay the note editor’s entrance (no Activities flash)',
  `await switchView('tracker'); let at = null; for (const d of state.days) { for (let i = 0; i < 47 && !at; i++) if (d.slots[i] && d.slots[i] !== 'X' && d.slots[i] === d.slots[i + 1]) at = [d.date, i]; if (at) break; } await selectSlots(at[0], at[1], at[1]); openNoteEditor(); let sheet = document.querySelector('#note-sheet'); const docked = sheet.classList.contains('note-docked'), firstAnimates = sheet.getAnimations().some(x => x instanceof CSSAnimation); const other = sheet.querySelector('[data-note-scope][aria-checked="false"]'); other.click(); sheet = document.querySelector('#note-sheet'); const switched = sheet.querySelector('[data-note-scope][aria-checked="true"]')?.dataset.noteScope === other.dataset.noteScope; const replay = sheet.getAnimations().filter(x => x instanceof CSSAnimation).map(x => x.animationName), why = { cls: sheet.className, animation: getComputedStyle(sheet).animationName }; closeNoteEditor(); return JSON.stringify({ docked, firstAnimates, switched, replay, why })`,
  v => {
    const r = JSON.parse(v);
    return r.docked && r.firstAnimates && r.switched && !r.replay.length;
  },
);
// The cell menu grows after it is placed (Beta and Recurring add items), so a right-click
// near the bottom pushed its last items below the window (2026-11-21).
await step(
  'the cell menu stays inside the window when opened near the bottom',
  `await switchView('tracker'); const cell = document.querySelector('.time-grid .slot.filled'); const [day, i] = cell.dataset.key.split('|'); await selectSlots(day, +i, +i); cell.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: innerWidth - 300, clientY: innerHeight - 20, button: 2 })); await new Promise(r => setTimeout(r, 300)); const m = document.querySelector('#cell-context-menu'); const r = m?.getBoundingClientRect(); const ok = !!r && r.top >= 0 && r.bottom <= innerHeight && r.right <= innerWidth; closeCellContextMenu(); return ok`,
  v => v === true,
);
await step(
  'the Timeline runs 40 days past today',
  `await switchView('tracker'); const rows = [...document.querySelectorAll('[data-grid-date]')]; return rows.some(r => r.dataset.gridDate === localDateKey()) && rows.at(-1).dataset.gridDate === addDaysKey(localDateKey(), 40)`,
  v => v === true,
);
// The section labels move with the navigation. Exercise the collapsed sidebar in
// Signature Desk even when this suite starts in Open Desk, then restore the layout.
const startingDesk = await run('current layout', 'return window.ChronoDesk.layout');
if (startingDesk === '31') {
  await step(
    'Open Desk moves navigation to the title bar without showing sidebar labels',
    `const nav = document.querySelector('.tb-center .side-nav');
     const labels = [...nav.querySelectorAll('.side-label')];
     const hidden = !document.querySelector('#sidebar').getClientRects().length;
     return hidden && labels.length > 0 && labels.every(el => !el.getClientRects().length)
       && !!nav.querySelector('.nav-button[data-view="range"]').getClientRects().length;`,
    value => value === true,
  );
  await run('show sidebar for collapse check', "window.ChronoDesk.set('23')");
}
// Collapsed through the preference, as Ctrl+\ does. Setting data-compact-nav by hand only
// lasted until the app re-applied the preference; the check read it in that instant, which
// with reduced motion (CI) fell inside a 0.01 ms transition and gave the old 11px.
await step(
  'the collapsed sidebar hides its section labels (Track no longer overlaps)',
  `const was = Boolean(state.preferences.compactNav); setPreference('compactNav', true); await new Promise(r => setTimeout(r, 400)); const labels = [...document.querySelectorAll('#sidebar .side-label')]; const sizes = [...new Set(labels.map(l => getComputedStyle(l).fontSize))], attr = document.body.dataset.compactNav; setPreference('compactNav', was); await new Promise(r => setTimeout(r, 400)); return JSON.stringify({ labels: labels.length, sizes, attr, width: innerWidth })`,
  v => JSON.parse(v).labels > 0 && JSON.parse(v).sizes.join() === '0px',
);
// Open Desk has no sidebar: the save state, warnings and every page must still be reachable
// (audit 2026-12-27, I-09 and I-11).
await step(
  'Open Desk shows a failed save, warnings and every page in a narrow window',
  `window.ChronoDesk.set('31'); const wait = ms => new Promise(r => setTimeout(r, ms));
   const bar = document.querySelector('.tb-center'), center = bar.style.cssText; bar.style.maxWidth = '420px'; await wait(200);
   const seen = el => !!el && el.getClientRects().length > 0 && el.getBoundingClientRect().right <= bar.getBoundingClientRect().right + 1;
   const more = document.querySelector('#nav-more'), nav = bar.querySelector('.side-nav');
   const hidden = nav.querySelectorAll('.nav-button.in-more').length;
   more.click(); const listed = document.querySelectorAll('.menu-pop[aria-label="More pages"] .menu-item').length; more.click();
   const before = document.querySelector('#save-state').textContent;
   setSaveState('Save failed — retrying'); window.dispatchEvent(new CustomEvent('chrono:save-trouble', { detail: { save: 'The disk is full.', recovery: '' } })); await wait(200);
   const out = { more: seen(more), settings: seen(bar.querySelector('.settings-button')), hidden, listed, cut: nav.scrollWidth > nav.clientWidth + 1, state: seen(document.querySelector('#save-state')), notice: seen(bar.querySelector('[data-notice="save"]')) };
   setSaveState(before); window.dispatchEvent(new CustomEvent('chrono:save-trouble', { detail: { save: '', recovery: '' } })); bar.style.cssText = center;
   window.ChronoDesk.set('23'); await wait(200);
   out.back = !!document.querySelector('.side-foot #save-state') && !document.querySelector('.nav-button.in-more') && !document.querySelector('#nav-more');
   return JSON.stringify(out)`,
  v => {
    const o = JSON.parse(v);
    return o.more && o.settings && o.hidden > 0 && o.listed === o.hidden && !o.cut && o.state && o.notice && o.back;
  },
);
await step(
  'the Today tile says how many hours are logged, and hiding it hides the dial',
  `const was = state.preferences.sidebarTiles; const big = document.querySelector('[data-tile="today"] .sg-big'); const shown = big.getBoundingClientRect().height > 10; setPreference('sidebarTiles', ['week'], { rerender: true }); await new Promise(r => setTimeout(r, 300)); const dial = !!document.querySelector('.desk-dial'); setPreference('sidebarTiles', was, { rerender: true }); await new Promise(r => setTimeout(r, 300)); return JSON.stringify({ shown, dial, back: !!document.querySelector('.desk-dial') })`,
  v => v === JSON.stringify({ shown: true, dial: false, back: true }),
);
if (startingDesk === '31') await run('restore Open Desk', "window.ChronoDesk.set('31')");
// Google stopped accepting the Drive sign-in: sync was off for 17 days with only "Not
// connected" deep in Settings (audit 2026-11-24, A-01). It now shows in the sidebar's sync
// icon and its tooltip, and a dialog says so once.
await step(
  'lost Google Drive access is shown outside Settings, once',
  `await switchView('tracker'); const before = driveStatus; setDriveStatus({ connected: false, needsReconnect: true, lastSyncAt: '2026-11-07T14:13:10.192Z', lastError: 'Google access was removed or expired.' }); await new Promise(r => setTimeout(r, 300)); const indicator = document.querySelector('#save-state'); const dialog = document.querySelector('#chrono-dialog'); const out = { sync: indicator?.dataset.sync, tip: /needs to be connected again/.test(indicator?.title || ''), title: dialog?.querySelector('h2')?.textContent }; dialog?.querySelector('[data-dialog-index="0"]')?.click(); await new Promise(r => setTimeout(r, 300)); setDriveStatus({ connected: false, needsReconnect: true }); await new Promise(r => setTimeout(r, 300)); out.again = !!document.querySelector('#chrono-dialog'); driveStatus = before; refreshDriveIndicator(); return JSON.stringify(out)`,
  v => v === JSON.stringify({ sync: 'error', tip: true, title: 'Google Drive sync is off', again: false }),
);
// Windows High Contrast: activity colours stay, and the selection gets a Highlight outline
// (it was a box-shadow, which forced colours removes).
await send('Emulation.setEmulatedMedia', { features: [{ name: 'forced-colors', value: 'active' }] });
await step(
  'high contrast keeps activity colours and shows the selection',
  `await switchView('tracker'); const filled = document.querySelector('.time-grid .slot.filled'); const day = filled.dataset.key.split('|')[0]; await selectSlots(day, 0, 3); await new Promise(r => setTimeout(r, 200)); const cs = getComputedStyle(filled); const shape = document.querySelector('.sel-shape'); const out = shape && getComputedStyle(shape); return JSON.stringify({ adjust: cs.forcedColorAdjust, shape: out ? out.outlineStyle + ' ' + out.outlineWidth : 'none' })`,
  v => v === JSON.stringify({ adjust: 'none', shape: 'solid 3px' }),
);
await send('Emulation.setEmulatedMedia', { features: [] });

ws.close();
browser.kill();
server.close();
for (const [ok, label, extra] of checks) console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${extra ? '  ' + extra : ''}`);
if (problems.length) {
  console.log('\nErrors seen:');
  for (const p of [...new Set(problems)]) console.log('  ' + p);
}
const failed = checks.filter(c => !c[0]).length + (problems.length ? 1 : 0);
console.log(
  `\n${checks.length - checks.filter(c => !c[0]).length}/${checks.length} checks passed${problems.length ? `, ${new Set(problems).size} error(s)` : ''}.`,
);
process.exit(failed ? 1 : 0);
