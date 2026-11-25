// README screenshots: serves ui/ on a local port, loads about two months of made-up
// tracking into the page's browser storage, fixes the clock and time zone so every run
// draws the same picture, and saves the shots to docs/images.
// Synthetic data only; it never touches %APPDATA%\Chrono.
//   node tauri/tests/readme-shots.mjs        (or: npm run shots)
//   node tauri/tests/readme-shots.mjs --all --out <dir>
//     every page, Settings tab and panel in both themes, with the clock stopped and
//     animations off, so two runs give byte-identical PNGs. Used to prove a CSS change
//     draws nothing differently: run before and after, then compare the folders.
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanUpOnExit } from './browser-cleanup.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', 'ui');
const args = process.argv.slice(2);
const all = args.includes('--all');
const out = args.includes('--out') ? args[args.indexOf('--out') + 1] : join(here, '..', '..', 'docs', 'images');
const starter = JSON.parse(readFileSync(join(root, 'data', 'initial-data.json'), 'utf8'));

// "Now" in the pictures: Thursday 12 November 2026, 4:10 PM in New York.
const TODAY = '2026-11-12';
const NOW = [2026, 10, 12, 16, 10];
const FIRST_DAY = '2026-09-14';
const TIME_ZONE = 'America/New_York';

// ---------------------------------------------------------------------------
// A believable two months: work days, a gym routine, study evenings, weekends.
// ---------------------------------------------------------------------------
function mulberry32(seed) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const random = mulberry32(20261112);
const jitter = () => [-1, 0, 0, 0, 1][Math.floor(random() * 5)];
const pick = list => list[Math.floor(random() * list.length)];

function* dates(from, to) {
  for (let t = Date.UTC(...from.split('-').map((v, i) => (i === 1 ? v - 1 : +v))); ; t += 86_400_000) {
    const key = new Date(t).toISOString().slice(0, 10);
    yield { key, weekday: new Date(t).getUTCDay() };
    if (key === to) return;
  }
}

function plan(weekday) {
  // [hour, code] pairs: each activity runs until the next one starts.
  const wake = 7 + jitter() / 2;
  if (weekday >= 1 && weekday <= 5) {
    const evening =
      weekday === 1 || weekday === 3 || weekday === 5
        ? [
            [18.5, 'E'],
            [19.5, 'M'],
            [20, pick(['T', 'F', 'H'])],
            [21.5, 'R'],
          ]
        : [
            [18.5, 'L'],
            [20, 'M'],
            [20.5, pick(['T', 'R'])],
            [21.5, 'R'],
          ];
    return [
      [0, 'S'],
      [wake, 'M'],
      [7.5, 'C'],
      [8.5 + jitter() / 2, 'W'],
      [12, 'M'],
      [12.5, 'W'],
      [17.5 + jitter() / 2, 'C'],
      ...evening,
      [23 + (random() < 0.4 ? 0.5 : 0), 'S'],
    ];
  }
  if (weekday === 6)
    return [
      [0, 'S'],
      [8.5 + jitter() / 2, 'M'],
      [9.5, 'E'],
      [11, 'H'],
      [14, 'F'],
      [18, 'M'],
      [19, 'F'],
      [22, 'T'],
      [23.5, 'S'],
    ];
  return [
    [0, 'S'],
    [9 + jitter() / 2, 'M'],
    [10, 'R'],
    [12, 'H'],
    [15, 'F'],
    [17, 'M'],
    [18, 'L'],
    [20, 'T'],
    [22, 'R'],
    [23, 'S'],
  ];
}

const NOTES = {
  W: ['Design review', 'Sprint planning', 'Shipped the export fix', 'Interviews'],
  E: ['5 km run', 'Strength day', 'Swim, 1,500 m'],
  L: ['Statistics problem set', 'Spanish, unit 6'],
  F: ['Dinner with Sam', 'Call with Mom', 'Board games'],
  R: ['Finished the novel', 'Started a new book'],
  H: ['Guitar practice', 'Fixed the bike'],
};

function buildDay({ key, weekday }) {
  const slots = Array(48).fill(null);
  const runs = plan(weekday);
  runs.forEach(([hour, code], i) => {
    const from = Math.round(hour * 2);
    const to = i + 1 < runs.length ? Math.round(runs[i + 1][0] * 2) : 48;
    for (let s = from; s < to; s++) slots[s] = code;
  });
  // Now and then a half hour goes unlogged.
  if (random() < 0.35) slots[14 + Math.floor(random() * 30)] = null;
  const notes = Array(48).fill('');
  for (let s = 16; s < 44; s++)
    if (slots[s] && NOTES[slots[s]] && slots[s - 1] !== slots[s] && random() < 0.18) notes[s] = pick(NOTES[slots[s]]);
  const slept = slots.filter(v => v === 'S').length / 2;
  const moved = slots.includes('E');
  const signal = base => Math.max(-2, Math.min(2, Math.round(base + (random() - 0.5) * 1.6)));
  const logged = random() < 0.85;
  return {
    date: key,
    slots,
    secondarySlots: Array(48).fill(null),
    notes,
    planned: Array(48).fill(false),
    mood: logged ? signal((moved ? 0.9 : 0) + (slept < 7.5 ? -0.7 : 0.2)) : null,
    energy: logged ? signal((slept < 7.5 ? -0.8 : 0.4) + (moved ? 0.3 : 0)) : null,
  };
}

const days = [...dates(FIRST_DAY, TODAY)].map(buildDay);
// Today is only logged up to 4 PM.
const today = days.at(-1);
for (let s = 32; s < 48; s++) {
  today.slots[s] = null;
  today.notes[s] = '';
}
today.mood = 1;
today.energy = null;

const tracker = {
  ...starter,
  days,
  events: [
    { id: 'ev-dentist', date: '2026-11-17', title: 'Dentist', kind: 'event', time: '15:30' },
    { id: 'ev-review', date: '2026-11-20', title: 'Design review', kind: 'deadline' },
    { id: 'ev-exam', date: '2026-12-03', title: 'Statistics exam', kind: 'exam', time: '09:00' },
    { id: 'ev-trip', date: '2026-12-18', title: 'Flight to Lisbon', kind: 'trip' },
  ],
  preferences: {
    ...starter.preferences,
    accent: '#0a84ff',
    welcomeDismissed: true,
    gapNudge: false,
    optionalPanels: { things: false, macrotrack: false },
  },
};

// ---------------------------------------------------------------------------
// Serve the page and drive headless Edge (same approach as ui-smoke.mjs).
// ---------------------------------------------------------------------------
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
  const pathname = new URL(req.url, 'http://x').pathname;
  const path = normalize(join(root, decodeURIComponent(pathname === '/' ? '/index.html' : pathname)));
  if (!path.startsWith(root) || !existsSync(path)) {
    res.writeHead(404);
    res.end();
    return;
  }
  res.writeHead(200, { 'content-type': types[extname(path)] || 'application/octet-stream' });
  res.end(readFileSync(path));
}).listen(0);
const port = server.address().port;

const exe = [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
].find(existsSync);
if (!exe) {
  console.error('No Edge or Chrome found.');
  process.exit(2);
}
const profile = mkdtempSync(join(tmpdir(), 'chronus-shots-'));
const debugPort = 9800 + Math.floor(Math.random() * 150);
const browser = spawn(
  exe,
  ['--headless=new', `--remote-debugging-port=${debugPort}`, `--user-data-dir=${profile}`, 'about:blank'],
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
const waits = new Map();
const problems = [];
ws.addEventListener('message', m => {
  const d = JSON.parse(m.data);
  if (d.id && waits.has(d.id)) {
    waits.get(d.id)(d);
    waits.delete(d.id);
  }
  if (d.method === 'Runtime.exceptionThrown') {
    const e = d.params.exceptionDetails;
    problems.push(`${e.text} ${e.exception?.description || e.exception?.value || ''}`.trim());
  }
});
const send = (method, params = {}) =>
  new Promise(r => {
    const i = ++id;
    waits.set(i, r);
    ws.send(JSON.stringify({ id: i, method, params }));
  });
const run = async expr => {
  const r = await send('Runtime.evaluate', {
    expression: `(async () => { ${expr} })()`,
    awaitPromise: true,
    returnByValue: true,
  });
  if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || 'page error');
  return r.result?.result?.value;
};

await send('Page.enable');
await send('Runtime.enable');
await send('Emulation.setTimezoneOverride', { timezoneId: TIME_ZONE });
await send('Emulation.setDeviceMetricsOverride', {
  width: 1440,
  height: 900,
  deviceScaleFactor: all ? 1 : 2,
  mobile: false,
});
// Fix "now" (time still moves, so timers behave) and seed the tracker before any app script runs.
await send('Page.addScriptToEvaluateOnNewDocument', {
  source: `(() => {
    const Real = Date, start = Real.now(), shift = new Real(${NOW.join(', ')}).getTime() - start;
    const now = () => (${all} ? start : Real.now()) + shift;
    class Fixed extends Real {
      constructor(...a) { if (a.length) super(...a); else super(now()); }
      static now() { return now(); }
    }
    window.Date = Fixed;
    try { localStorage.setItem('time-tracker-state', ${JSON.stringify(JSON.stringify(tracker))}); } catch {}
  })();`,
});
await send('Page.navigate', { url: `http://localhost:${port}/` });
await sleep(2500);

mkdirSync(out, { recursive: true });
const shot = async name => {
  // In --all mode no element keeps focus: whether a focus ring shows depends on timing.
  if (all) await run(`document.activeElement?.blur?.();`);
  await sleep(600);
  const r = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(join(out, `${name}.png`), Buffer.from(r.result.data, 'base64'));
  console.log(`saved ${join(out, name)}.png`);
};
const theme = name => run(`state.preferences.appearance = '${name}'; applyTheme(); render();`);
const view = name => run(`await switchView('${name}');`);

if (all) {
  // No animation or caret blink, and no save status or toast (they depend on when the
  // last save ran), so a frame is the same whenever it is taken.
  await run(
    `const s = document.createElement('style'); s.textContent = '*, *::before, *::after { animation: none !important; transition: none !important; caret-color: transparent !important; } #save-state, #toast { visibility: hidden !important; }'; document.head.appendChild(s);`,
  );
  for (const t of ['dark', 'light']) {
    await theme(t);
    for (const v of ['tracker', 'monthly', 'range', 'events', 'dashboard', 'analysis', 'notes', 'review']) {
      await view(v);
      await shot(`${t}-${v}`);
    }
    await run(`await switchView('tracker'); await selectSlots('2026-11-11', 18, 23); return true;`);
    await shot(`${t}-selection`);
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
    ]) {
      await run(`await openSettings('${tab}');`);
      await shot(`${t}-settings-${tab}`);
    }
    await run(
      `await switchView('tracker'); document.getElementById('toggle-calendar')?.click(); await new Promise(r => setTimeout(r, 900));`,
    );
    await shot(`${t}-calendar-panel`);
    await run(`document.getElementById('toggle-calendar')?.click(); showShortcuts?.();`);
    await shot(`${t}-shortcuts`);
    await run(
      `document.querySelector('.dialog-backdrop, .sheet-backdrop')?.click(); document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));`,
    );
  }
  // Windows High Contrast (forced colours), dark.
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'forced-colors', value: 'active' }] });
  await theme('dark');
  for (const v of ['tracker', 'monthly', 'dashboard', 'analysis', 'review']) {
    await view(v);
    await shot(`forced-${v}`);
  }
  await run(`await switchView('tracker'); await selectSlots('2026-11-11', 18, 23); return true;`);
  await shot('forced-selection');
  await run(`await openSettings('general');`);
  await shot('forced-settings-general');
} else {
  await theme('dark');
  await view('tracker');
  await shot('timeline-dark');
  await theme('light');
  await view('tracker');
  await shot('timeline-light');
  await theme('dark');
  await view('dashboard');
  await shot('overview-dark');
  await view('analysis');
  await shot('insights-dark');
  await view('review');
  await shot('weekly-review-dark');
}

ws.close();
browser.kill();
server.close();
try {
  rmSync(profile, { recursive: true, force: true });
} catch {}
if (problems.length) {
  console.error('Page errors:\n' + problems.join('\n'));
  process.exit(1);
}
