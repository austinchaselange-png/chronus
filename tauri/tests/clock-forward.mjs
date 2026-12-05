// The clock, run forward (final audit, 2026-12-05). Chronus will run with no developer through
// dates it hasn't lived through: New Year 2027, the clocks springing forward on 2027-03-14 and
// falling back on 2027-11-07 (America/New_York), and months in the tray. This serves ui/ in
// headless Edge with the time zone fixed and a clock the test moves, loads a tracker that runs
// up to each moment, and then, with the page open, moves the clock across it: the app's own
// day-rollover check runs, and every page is drawn. Each must show the right day, the right
// "now" half-hour and the dot's summary.md the right dates, with no error in the page.
// Synthetic data only; it never touches %APPDATA%\Chrono.
//   node tauri/tests/clock-forward.mjs
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanUpOnExit } from './browser-cleanup.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', 'ui');
const starter = JSON.parse(readFileSync(join(root, 'data', 'initial-data.json'), 'utf8'));
const TIME_ZONE = 'America/New_York';

// Each case: the tracker runs from `first` to the day before the clock is moved; the page
// opens at `from` and the clock goes to `to` (local times in New York).
const CASES = [
  {
    name: 'new year',
    first: '2026-11-20',
    from: [2026, 11, 31, 23, 59],
    to: [2027, 0, 1, 0, 1],
    today: '2027-01-01',
    slot: 0,
  },
  {
    name: 'spring forward',
    first: '2027-02-20',
    from: [2027, 2, 14, 1, 58],
    to: [2027, 2, 14, 3, 1],
    today: '2027-03-14',
    slot: 6,
  },
  {
    name: 'day after spring forward',
    first: '2027-02-20',
    from: [2027, 2, 14, 23, 50],
    to: [2027, 2, 15, 0, 20],
    today: '2027-03-15',
    slot: 0,
  },
  {
    name: 'fall back',
    first: '2027-10-20',
    from: [2027, 10, 6, 23, 58],
    to: [2027, 10, 7, 1, 40],
    today: '2027-11-07',
    slot: 3,
  },
  {
    name: 'fall back, second 1 AM',
    first: '2027-10-20',
    from: [2027, 10, 7, 1, 40],
    to: [2027, 10, 7, 3, 5],
    today: '2027-11-07',
    slot: 6,
  },
  // 90 days in the tray: the page is left open from Dec 5 to Mar 5.
  {
    name: '90 days open',
    first: '2026-11-01',
    from: [2026, 11, 5, 21, 0],
    to: [2027, 2, 5, 9, 15],
    today: '2027-03-05',
    slot: 18,
  },
];
const VIEWS = [
  'tracker',
  'monthly',
  'range',
  'dashboard',
  'review',
  'analysis',
  'events',
  'notes',
  'settings',
  'tracker',
];

const keyOf = d =>
  `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
function trackerFor({ first, from }) {
  const days = [];
  const end = keyOf(new Date(Date.UTC(from[0], from[1], from[2])));
  for (let t = Date.parse(`${first}T00:00:00Z`); ; t += 86_400_000) {
    const date = keyOf(new Date(t));
    const slots = Array(48).fill(null);
    if (date < end) {
      for (let s = 0; s < 14; s++) slots[s] = 'S';
      for (let s = 18; s < 34; s++) slots[s] = 'W';
      for (let s = 44; s < 48; s++) slots[s] = 'S';
    }
    days.push({
      date,
      slots,
      secondarySlots: Array(48).fill(null),
      notes: Array(48).fill(''),
      planned: Array(48).fill(false),
    });
    if (date === end) break;
  }
  return {
    ...starter,
    days,
    goals: {
      ...(starter.goals || {}),
      groupTargets: [{ group: starter.categories[1]?.group || 'Work', hours: 20, period: 'week' }],
    },
    preferences: {
      ...starter.preferences,
      welcomeDismissed: true,
      optionalPanels: { things: false, macrotrack: false },
    },
  };
}

const types = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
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
const profile = mkdtempSync(join(tmpdir(), 'chronus-clock-'));
const debugPort = 9600 + Math.floor(Math.random() * 150);
const browser = spawn(
  exe,
  ['--headless=new', `--remote-debugging-port=${debugPort}`, `--user-data-dir=${profile}`, 'about:blank'],
  {
    stdio: 'ignore',
  },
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
let problems = [];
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
  if (d.method === 'Runtime.consoleAPICalled' && d.params.type === 'error')
    problems.push(d.params.args.map(a => a.value ?? a.description).join(' '));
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
await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });

let failed = 0;
for (const c of CASES) {
  problems = [];
  const script = await send('Page.addScriptToEvaluateOnNewDocument', {
    source: `(() => {
      const Real = Date;
      let shift = new Real(${c.from.join(', ')}).getTime() - Real.now();
      class Moved extends Real {
        constructor(...a) { if (a.length) super(...a); else super(Real.now() + shift); }
        static now() { return Real.now() + shift; }
      }
      window.Date = Moved;
      window.__clockTo = (...a) => { shift = new Real(...a).getTime() - Real.now(); };
      try { localStorage.clear(); localStorage.setItem('time-tracker-state', ${JSON.stringify(JSON.stringify(trackerFor(c)))}); } catch {}
    })();`,
  });
  await send('Page.navigate', { url: `http://localhost:${port}/` });
  for (let i = 0; i < 50; i++) {
    if (
      await run(
        `return typeof state !== 'undefined' && Boolean(state?.days?.length) && Boolean(document.querySelector('#app')?.children.length)`,
      ).catch(() => false)
    )
      break;
    await sleep(200);
  }
  await sleep(500);
  const before = await run(`return localDateKey()`);
  // The clock moves with the page open; the app's minute check (checkDayRollover) runs.
  await run(`__clockTo(${c.to.join(', ')}); checkDayRollover(); return true`);
  await sleep(300);
  const out = await run(`
    const today = localDateKey();
    const views = [];
    for (const v of ${JSON.stringify(VIEWS)}) {
      try { await switchView(v); await new Promise(r => setTimeout(r, 150)); views.push(v + ':' + (document.querySelector('#app')?.children.length ? 'ok' : 'empty')); }
      catch (e) { views.push(v + ':' + e.message); }
    }
    await switchView('tracker');
    await new Promise(r => setTimeout(r, 200));
    const row = !!document.querySelector('[data-grid-date="' + today + '"]');
    const now = new Date();
    const slot = Math.floor((now.getHours() * 60 + now.getMinutes()) / 30);
    const md = ChronoAssistant.summaryMarkdown(state, { Core: TimeTrackerCore, now, info: {} });
    const label = d => ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'][d.getDay()] + ' ' + ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][d.getMonth()] + ' ' + d.getDate();
    const yesterday = new Date(now); yesterday.setDate(yesterday.getDate() - 1);
    const summaryOk = md.includes('## Today, ' + label(now) + '\\n') && md.includes('## Yesterday, ' + label(yesterday) + '\\n');
    const lastDays = (md.split('## Last 14 days\\n')[1] || '').split('\\n\\n')[0].split('\\n').filter(l => l.startsWith('- ')).length;
    const dates = state.days.map(d => d.date);
    const unique = new Set(dates).size === dates.length;
    const gaps = dates.slice(1).filter((d, i) => { const n = new Date(dates[i] + 'T12:00:00'); n.setDate(n.getDate() + 1); return localDateKey(n) !== d; }).length;
    const week = Core.periodDays ? Core.periodDays(state, 'This Week').map(d => d.date) : [];
    return { today, slot, row, views, summaryOk, lastDays, unique, gaps, hasToday: dates.includes(today), weekDays: week.length, weekFirst: week[0], weekLast: week.at(-1) };
  `);
  const wrong = [];
  if (out.today !== c.today) wrong.push(`today is ${out.today}, not ${c.today}`);
  if (out.slot !== c.slot) wrong.push(`the now half-hour is ${out.slot}, not ${c.slot}`);
  if (!out.row) wrong.push('no Timeline row for today');
  if (!out.hasToday) wrong.push('no tracker day for today');
  if (out.views.some(v => !v.endsWith(':ok'))) wrong.push(`views: ${out.views.join(' ')}`);
  if (!out.summaryOk) wrong.push("summary.md's Today or Yesterday heading is wrong");
  if (out.lastDays !== 14) wrong.push(`summary.md lists ${out.lastDays} of the last 14 days`);
  if (!out.unique) wrong.push('a date appears twice');
  if (out.gaps) wrong.push(`${out.gaps} gaps in the dates`);
  if (out.weekDays && out.weekDays > 7) wrong.push(`"This Week" has ${out.weekDays} days`);
  if (problems.length) wrong.push(`page errors: ${[...new Set(problems)].slice(0, 3).join(' | ')}`);
  console.log(
    `${wrong.length ? 'FAIL' : 'PASS'}  ${c.name}: ${before} → ${out.today}, half-hour ${out.slot}, week ${out.weekFirst}…${out.weekLast}${wrong.length ? `\n      ${wrong.join('\n      ')}` : ''}`,
  );
  if (wrong.length) failed++;
  await send('Page.removeScriptToEvaluateOnNewDocument', { identifier: script.result.identifier });
}
console.log(failed ? `\n${failed} of ${CASES.length} failed.` : `\nAll ${CASES.length} passed.`);
ws.close();
browser.kill();
server.close();
process.exit(failed ? 1 : 0);
