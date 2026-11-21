// Computed-style comparison for CSS changes. Renders 82 UI states (every page, Settings tab,
// menus, pickers, dialogs, the note editor; dark and light; 28 of them with :hover forced) from two copies of tauri/ui and
// reports every element whose computed style differs, with the properties that changed.
//
//   node tauri/tests/style-diff.mjs                  this tree against HEAD (git archive)
//   node tauri/tests/style-diff.mjs --before <ui>     this tree against another tauri/ui
//   ... --explain                                      also list the rules behind each change
//   ... --out report.json                              write the full report
//
// The clock is stopped and storage reseeded before every load, so two identical trees give
// zero differences. Synthetic data only; it never touches %APPDATA%\Chrono.
// Known timing noise, not CSS: elements listed as only "before" / only "after" when two
// siblings swap places (the calendar block and the now line), and an extra Range row that
// the lazy loader sometimes adds.
import { createServer } from 'node:http';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanUpOnExit } from './browser-cleanup.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const after = join(here, '..', 'ui');
const args = process.argv.slice(2);
const opt = name => (args.includes(name) ? args[args.indexOf(name) + 1] : null);
let before = opt('--before');
let scratch = null;
if (!before) {
  scratch = mkdtempSync(join(tmpdir(), 'chronus-head-'));
  const repo = join(here, '..', '..');
  const tar = execFileSync('git', ['-C', repo, 'archive', 'HEAD', 'tauri/ui'], { maxBuffer: 1 << 30 });
  execFileSync('tar', ['-x', '-C', scratch], { input: tar, maxBuffer: 1 << 30 });
  before = join(scratch, 'tauri', 'ui');
}

const starter = JSON.parse(readFileSync(join(after, 'data', 'initial-data.json'), 'utf8'));
const codes = starter.categories.map(c => c.code).filter(c => c !== 'X');
const days = [];
for (let d = 1; d <= 14; d++) {
  const day = {
    date: `2026-11-${String(d).padStart(2, '0')}`,
    slots: Array(48).fill(null),
    secondarySlots: Array(48).fill(null),
    notes: Array(48).fill(null),
    planned: Array(48).fill(false),
    mood: (d % 5) - 2,
    energy: (d % 3) - 1,
  };
  for (let i = 12; i < 46; i++) day.slots[i] = codes[Math.floor((i + d) / 3) % codes.length];
  const second = codes[(d + 3) % codes.length];
  if (second !== day.slots[20]) day.secondarySlots[20] = second;
  day.notes[24] = 'A note';
  days.push(day);
}
const tracker = {
  ...starter,
  days,
  events: [{ id: 'e1', date: '2026-11-20', title: 'Review', kind: 'deadline' }],
  preferences: { ...starter.preferences, welcomeDismissed: true, showCodes: true },
};

const types = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
};
let root = before;
const server = createServer((req, res) => {
  const p = new URL(req.url, 'http://x').pathname;
  const file = normalize(join(root, decodeURIComponent(p === '/' ? '/index.html' : p)));
  if (!file.startsWith(root) || !existsSync(file)) return res.writeHead(404).end();
  res
    .writeHead(200, { 'content-type': types[extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' })
    .end(readFileSync(file));
}).listen(0);
const exe = [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
].find(existsSync);
const debugPort = 9600 + Math.floor(Math.random() * 90);
const profile = mkdtempSync(join(tmpdir(), 'chronus-style-'));
const browser = spawn(
  exe,
  ['--headless=new', `--remote-debugging-port=${debugPort}`, `--user-data-dir=${profile}`, 'about:blank'],
  { stdio: 'ignore' },
);
cleanUpOnExit(browser, profile, scratch);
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
const waits = new Map();
ws.addEventListener('message', m => {
  const d = JSON.parse(m.data);
  if (waits.has(d.id)) {
    waits.get(d.id)(d);
    waits.delete(d.id);
  }
});
const send = (method, params = {}) =>
  new Promise(r => {
    const i = ++id;
    waits.set(i, r);
    ws.send(JSON.stringify({ id: i, method, params }));
  });
const run = async expression => {
  const r = await send('Runtime.evaluate', {
    expression: `(async () => { ${expression} })()`,
    awaitPromise: true,
    returnByValue: true,
  });
  if (r.result?.exceptionDetails) return { __error: r.result.exceptionDetails.exception?.description };
  return r.result?.result?.value;
};
await send('Page.enable');
await send('Runtime.enable');
await send('DOM.enable');
await send('CSS.enable');
await send('Network.enable');
await send('Network.setCacheDisabled', { cacheDisabled: true });
await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
// Stopped clock, fresh storage and no animation, before any app script runs.
await send('Page.addScriptToEvaluateOnNewDocument', {
  source: `(() => {
    const Real = Date, fixed = new Real(2026, 10, 14, 16, 10).getTime();
    class Fixed extends Real { constructor(...a) { if (a.length) super(...a); else super(fixed); } static now() { return fixed; } }
    window.Date = Fixed;
    try { localStorage.clear(); sessionStorage.clear(); localStorage.setItem('time-tracker-state', ${JSON.stringify(JSON.stringify(tracker))}); } catch {}
    const s = document.createElement('style');
    s.textContent = '*, *::before, *::after { animation: none !important; transition: none !important; }';
    document.addEventListener('DOMContentLoaded', () => document.head.appendChild(s));
  })();`,
});

// Every element's computed style (custom properties left out), keyed by its tree position.
// Timeline cells after the first 300 repeat the same rules and are skipped.
const COLLECT = `
  const out = {};
  const path = el => { const parts = []; for (let e = el; e && e !== document.documentElement; e = e.parentElement) { let i = 0, s = e; while ((s = s.previousElementSibling)) i++; parts.unshift(e.tagName.toLowerCase() + (e.id ? '#' + e.id : '') + ':' + i); } return parts.join('>'); };
  let slots = 0;
  for (const el of document.querySelectorAll('body *')) {
    if (el.classList.contains('slot') && ++slots > 300) continue;
    if (el.closest('svg') && el.tagName.toLowerCase() !== 'svg') continue;
    const cs = getComputedStyle(el), o = {};
    for (let i = 0; i < cs.length; i++) { const p = cs[i]; if (!p.startsWith('--')) o[p] = cs.getPropertyValue(p); }
    for (const pseudo of ['::before', '::after']) {
      const ps = getComputedStyle(el, pseudo);
      if (ps.content && ps.content !== 'none') for (let i = 0; i < ps.length; i++) { const p = ps[i]; if (!p.startsWith('--')) o[pseudo + p] = ps.getPropertyValue(p); }
    }
    const cls = typeof el.className === 'string' ? el.className.trim().split(/\\s+/).slice(0, 4).join('.') : '';
    out[path(el) + ' [' + cls + ']'] = o;
  }
  return out;`;

const states = [];
for (const theme of ['dark', 'light']) {
  const t = `state.preferences.appearance = '${theme}'; applyTheme(); render();`;
  for (const v of ['tracker', 'monthly', 'range', 'events', 'dashboard', 'analysis', 'notes', 'review'])
    states.push([`${theme} ${v}`, `${t} await switchView('${v}');`]);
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
    states.push([`${theme} settings ${tab}`, `${t} await openSettings('${tab}');`]);
  const cell = `document.querySelector('.slot[data-key="2026-11-10|16"]')`;
  states.push(
    [`${theme} shortcuts`, `${t} await switchView('tracker'); showShortcuts();`],
    [`${theme} selection`, `${t} await switchView('tracker'); await selectSlots('2026-11-10', 16, 21);`],
    [
      `${theme} picker`,
      `${t} await switchView('tracker'); await selectSlots('2026-11-10', 16, 17); openPicker(${cell});`,
    ],
    [
      `${theme} context menu`,
      `${t} await switchView('tracker'); await selectSlots('2026-11-10', 16, 16); const r = ${cell}.getBoundingClientRect(); openCellContextMenu({ clientX: r.x + 4, clientY: r.y + 4, preventDefault() {} }, ${cell});`,
    ],
    [
      `${theme} note editor`,
      `${t} await switchView('tracker'); await selectSlots('2026-11-10', 24, 24); openNoteEditor();`,
    ],
    [
      `${theme} quick entry`,
      `${t} await switchView('tracker'); await selectSlots('2026-11-10', 30, 31); startQuickEntry('w');`,
    ],
    [
      `${theme} dialog`,
      `${t} await switchView('tracker'); showDialog({ title: 'Title', message: 'Message', buttons: ['OK', 'Cancel'] });`,
    ],
    [`${theme} event editor`, `${t} await switchView('events'); openEventEditor({ date: '2026-11-20' });`],
    [
      `${theme} compact sidebar`,
      `${t} state.preferences.compactNav = true; applyPreferences(); render(); await switchView('tracker');`,
    ],
  );
}
// The same screens with :hover forced on every interactive element (CSS.forcePseudoState),
// so a hover rule that changed which rule wins shows up too.
const HOVERED = [
  'tracker',
  'events',
  'dashboard',
  'analysis',
  'review',
  'settings general',
  'settings activities',
  'settings sidebar',
  'shortcuts',
  'picker',
  'context menu',
  'note editor',
  'dialog',
  'event editor',
];
for (const [name, setup] of [...states])
  if (HOVERED.includes(name.replace(/^(dark|light) /, ''))) states.push([`${name} :hover`, setup, true]);
const HOVER_TARGETS =
  'button, a, input, select, textarea, label, summary, [role="tab"], [role="radio"], [role="button"], [role="menuitem"], [tabindex], .nav-button, .cell-menu-item, .slot.filled, .sg-tile, .rank-row, .goal-row, .tag, .ev-chip, .activity-row, .picker-option';
async function forceHover() {
  const { result } = await send('DOM.getDocument', { depth: -1 });
  const found = await send('DOM.querySelectorAll', { nodeId: result.root.nodeId, selector: HOVER_TARGETS });
  for (const nodeId of found.result?.nodeIds || [])
    await send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: ['hover'] });
}

const load = async setup => {
  await send('Page.navigate', { url: `http://localhost:${server.address().port}/` });
  await sleep(1300);
  return run(
    `document.querySelector('#first-run-dismiss')?.click(); ${setup} await new Promise(r => setTimeout(r, 250)); return true;`,
  );
};
// One state at a time, before then after, compared at once (holding every state's styles
// for both trees runs out of memory).
async function capture(dir, setup, hover) {
  root = dir;
  const ready = await load(setup);
  if (ready?.__error) return { __error: ready.__error };
  if (hover) await forceHover();
  return run(COLLECT);
}

const report = [];
for (const [name, setup, hover] of states) {
  const a = await capture(before, setup, hover),
    b = await capture(after, setup, hover);
  if (a?.__error || b?.__error) {
    report.push({ state: name, error: a?.__error || b?.__error });
    continue;
  }
  for (const el of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (!a[el] || !b[el]) report.push({ state: name, el, only: a[el] ? 'before' : 'after' });
    else {
      const props = Object.keys(a[el])
        .filter(p => a[el][p] !== b[el][p])
        .map(p => `${p}: ${a[el][p]} -> ${b[el][p]}`);
      if (props.length) report.push({ state: name, el, props });
    }
  }
}

// --explain: for each changed property, the rules in the "after" tree that match the element
// and declare that property (or its shorthand family).
if (args.includes('--explain') && report.length) {
  root = after;
  const rules = {};
  for (const [name, setup, hover] of states) {
    const items = report
      .filter(r => r.state === name && r.props)
      .map(r => ({ el: r.el.replace(/ \[[^\]]*\]$/, ''), props: r.props.map(p => p.split(': ')[0]) }));
    if (!items.length) continue;
    await load(setup);
    if (hover) await forceHover();
    const found = await run(`
      const items = ${JSON.stringify(items)};
      const resolve = path => { let e = document.documentElement; for (const part of path.split('>')) e = e?.children[+part.split(':').pop()]; return e; };
      const rules = [];
      const walk = (list, sheet) => { for (const r of list) { if (r.selectorText) rules.push([r, sheet]); else if (r.styleSheet) walk(r.styleSheet.cssRules, sheet); else if (r.cssRules) walk(r.cssRules, sheet); } };
      for (const s of document.styleSheets) if (s.href?.includes('/styles/')) walk(s.cssRules, s.href.split('/styles/')[1]);
      const out = {};
      for (const it of items) {
        const el = resolve(it.el);
        if (!el) continue;
        for (const prop of it.props) {
          const p = prop.replace(/^::(before|after)/, ''), family = p.split('-')[0];
          for (const [r, sheet] of rules) {
            let match = false;
            try { match = el.matches(r.selectorText.replace(/::?(before|after|placeholder|-webkit-[a-z-]+)/g, '')); } catch {}
            const declared = r.style.cssText.split(';').map(d => d.split(':')[0].trim()).filter(Boolean);
            if (match && declared.some(d => d === p || p.startsWith(d + '-') || d.startsWith(p + '-') || d.split('-')[0] === family)) {
              const key = sheet + ' :: ' + r.selectorText;
              out[key] = (out[key] || 0) + 1;
            }
          }
        }
      }
      return out;`);
    for (const [k, v] of Object.entries(found || {})) rules[k] = (rules[k] || 0) + v;
  }
  console.log('Rules behind the changes:\n  ' + Object.keys(rules).join('\n  '));
}

const byState = {};
for (const r of report) byState[r.state] = (byState[r.state] || 0) + 1;
console.log(`${states.length} states, ${report.length} elements differ`);
if (report.length) console.log(JSON.stringify(byState, null, 1));
if (opt('--out')) writeFileSync(opt('--out'), JSON.stringify(report, null, 1));
ws.close();
browser.kill();
server.close();
for (const dir of [profile, scratch])
  if (dir)
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {}
process.exit(report.length ? 1 : 0);
