'use strict';
// Chronus v1 audit: controlled-input checks of the time arithmetic.
// Run from the repository root (both time zones matter for the DST checks):
//   node docs/audits/v1-evidence/invariants.cjs America/New_York
//   node docs/audits/v1-evidence/invariants.cjs Europe/London
// (The zone is an argument because Git Bash on Windows does not pass TZ through to Node.)
// Prints PASS / FAIL / NOTE lines. Synthetic data only; reads no profile.
if (process.argv[2]) process.env.TZ = process.argv[2];
const path = require('node:path');
const ui = path.join(__dirname, '..', '..', '..', 'tauri', 'ui');
const Core = require(path.join(ui, 'core.js'));
const Analysis = require(path.join(ui, 'analysis.js'));
const NL = require(path.join(ui, 'nl-log.js'));

let failed = 0;
const check = (name, ok, detail = '') => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };
const note = (name, detail) => console.log(`NOTE  ${name}  — ${detail}`);

const categories = [
  { code: 'S', name: 'Sleep', group: 'Sleep', color: '#242424', active: true },
  { code: 'W', name: 'Work', group: 'Productive', color: '#1155cc', active: true },
  { code: 'G', name: 'Gym', group: 'Health', color: '#6aa84f', active: true },
  { code: 'R', name: 'Reading', group: 'Productive', color: '#674ea7', active: true },
  { code: 'X', name: 'Not tracked', group: 'Other', color: '#242424', active: true },
];
const day = (date, cells = {}, second = {}) => ({ date, slots: Array.from({ length: 48 }, (_, i) => cells[i] ?? null), secondarySlots: Array.from({ length: 48 }, (_, i) => second[i] ?? null), notes: Array(48).fill(null), planned: Array(48).fill(false), mood: null, energy: null });
const addDays = (k, n) => { const d = new Date(`${k}T12:00:00`); d.setDate(d.getDate() + n); return Core.localDateKey(d); };
// Deterministic pseudo-random data.
let seed = 20261110; const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
const codes = ['S', 'W', 'G', 'R'];
function randomDays(start, count) {
  const out = [];
  for (let n = 0, k = start; n < count; n++, k = addDays(k, 1)) {
    const cells = {}, second = {};
    for (let i = 0; i < 48; i++) {
      const r = rnd();
      if (r < 0.75) { cells[i] = codes[Math.floor(rnd() * 4)]; if (rnd() < 0.1) { const s = codes[Math.floor(rnd() * 4)]; if (s !== cells[i]) second[i] = s; } }
      else if (r < 0.8) cells[i] = 'X';
    }
    out.push(day(k, cells, second));
  }
  return out;
}
const past = new Date('2027-06-01T12:00:00'); // "now" after every synthetic day, so nothing counts as a future plan

console.log(`time zone: ${Intl.DateTimeFormat().resolvedOptions().timeZone}`);

// ---- 1. totals agree with each other ----
{
  const days = randomDays('2026-01-01', 365);
  const manual = days.reduce((n, d) => n + d.slots.filter(v => v && v !== 'X').length, 0);
  const counts = Core.counts(days);
  const dash = Analysis.dashboard(Core, days, categories, { groupTargets: [] }, '#888888', past);
  check('1a hours() equals a hand count of logged half-hours / 2', Core.hours(days) === manual / 2, `${Core.hours(days)} h`);
  check('1b per-activity counts add up to the total', Object.values(counts).reduce((a, b) => a + b, 0) === manual);
  check('1c dashboard.hours equals hours()', dash.hours === manual / 2);
  check('1d group hours add up to the total (all codes known)', Math.abs(dash.groups.reduce((n, g) => n + g.value, 0) - manual / 2) < 1e-9);
  check('1e realizedHours equals hours() when nothing is planned', Core.realizedHours(days, past) === manual / 2);
  check('1f every value is a whole number of half-hours', Number.isInteger(dash.hours * 2) && dash.groups.every(g => Number.isInteger(g.value * 2)));
  const perDay = days.map(d => Core.hours([d]));
  check('1g no day exceeds 24 h', Math.max(...perDay) <= 24);
  check('1h weekly sums add up to the year total', (() => { let t = 0; for (let i = 0; i < days.length; i += 7) t += Core.hours(days.slice(i, i + 7)); return t === manual / 2; })());
  const ins = Analysis.insights(Core, days, categories, past);
  const rowTotal = ins.rows.reduce((n, r) => n + r.total, 0) / 2;
  check('1i Insights: activity rows = logged hours + two-at-once hours', Math.abs(rowTotal - (ins.hours + ins.concurrentHours)) < 1e-9, `rows ${rowTotal} h, logged ${ins.hours} h, concurrent ${ins.concurrentHours} h`);
}

// ---- 2. a code with no activity definition ----
{
  const days = [day('2026-11-02', { 0: 'S', 1: 'S', 20: 'ZZ', 21: 'ZZ' })];
  const dash = Analysis.dashboard(Core, days, categories, {}, '#888888', past);
  const groups = dash.groups.reduce((n, g) => n + g.value, 0);
  check('2a an undefined code counts toward total hours', dash.hours === 2);
  if (groups !== dash.hours) note('2b group totals leave out undefined codes', `total ${dash.hours} h, groups add up to ${groups} h`);
  const n = Core.normalize({ schemaVersion: 7, year: 2026, categories: JSON.parse(JSON.stringify(categories)), days: JSON.parse(JSON.stringify(days)) });
  check('2c normalize keeps cells whose code has no definition', n.days[0].slots[20] === 'ZZ');
}

// ---- 3. normalize ----
{
  const raw = { schemaVersion: 7, year: 2026, categories: JSON.parse(JSON.stringify(categories)), days: randomDays('2026-10-01', 40), preferences: {}, goals: {} };
  const once = Core.normalize(JSON.parse(JSON.stringify(raw)));
  const twice = Core.normalize(JSON.parse(JSON.stringify(once)));
  const strip = s => JSON.stringify({ ...s, events: s.events });
  check('3a normalize is idempotent', strip(once) === strip(twice));
  check('3b normalize does not change any logged cell', JSON.stringify(once.days.map(d => [d.slots, d.secondarySlots])) === JSON.stringify(raw.days.map(d => [d.slots, d.secondarySlots])));
  const dupe = Core.normalize({ schemaVersion: 7, year: 2026, categories: JSON.parse(JSON.stringify(categories)), days: [day('2026-11-02', { 0: 'S' }), day('2026-11-02', { 5: 'W' })] });
  if (dupe.days.length === 2) note('3c normalize keeps two days with the same date', 'the Rust validator then refuses every save ("appears more than once")');
  const short = Core.normalize({ schemaVersion: 7, year: 2026, categories: JSON.parse(JSON.stringify(categories)), days: [{ date: '2026-11-02', slots: ['S'] }] });
  check('3d a short day is padded to 48 cells', short.days[0].slots.length === 48 && short.days[0].secondarySlots.length === 48);
}

// ---- 4. weeks, months and streaks across the clock changes ----
{
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  // US: 8 Mar and 1 Nov 2026. UK: 29 Mar and 25 Oct 2026.
  const changes = tz.startsWith('Europe') ? ['2026-03-29', '2026-10-25'] : ['2026-03-08', '2026-11-01'];
  for (const change of changes) {
    const start = addDays(change, -10), days = randomDays(start, 21);
    const state = { year: 2026, days, preferences: { weekStartsOn: 'monday' } };
    const sunday = new Date(`${change}T12:00:00`);
    const weekEnd = addDays(change, 0);
    const week = Core.periodDays(state, 'This Week', weekEnd);
    check(`4a "This Week" ending ${change} holds Monday..Sunday (7 days)`, week.length === 7 && week[0].date === addDays(change, -6) && week.at(-1).date === change, week.map(d => d.date).join(' '));
    const seven = Core.periodDays(state, 'Last 7 Days', addDays(change, 3));
    check(`4b "Last 7 Days" across ${change} holds 7 distinct days`, seven.length === 7 && new Set(seven.map(d => d.date)).size === 7);
    let k = addDays(change, -3); const walked = [];
    for (let i = 0; i < 7; i++) { walked.push(k); k = addDays(k, 1); }
    check(`4c stepping a day at a time across ${change} never repeats or skips a date`, new Set(walked).size === 7 && walked[3] === change);
    const full = Array.from({ length: 5 }, (_, i) => day(addDays(change, i - 2), Object.fromEntries(Array.from({ length: 48 }, (_, s) => [s, 'S']))));
    check(`4d a 5-day complete streak across ${change} counts 5`, Core.longestCompleteStreak(full) === 5);
    check(`4e the clock-change day ${change} still totals 24 h when full`, Core.hours([full[2]]) === 24);
    void sunday;
  }
  note('4f the grid is 48 wall-clock half-hours every day', 'the 23-hour and 25-hour days of a clock change are both logged as 24 h (design limit, see finding)');
  // A planned cell in the hour that does not exist / happens twice.
  const spring = changes[0], d = day(spring, { 4: 'S', 5: 'S' }); d.planned[4] = d.planned[5] = true;
  const before = new Date(`${addDays(spring, -1)}T23:00:00`), after = new Date(`${spring}T12:00:00`);
  check('4g planned cells in the skipped hour are future before it and past after it', Core.isFuturePlanned(d, 4, before) && !Core.isFuturePlanned(d, 4, after));
}

// ---- 5. midnight ----
{
  const at = (s) => Core.localDateKey(new Date(s));
  check('5a 23:59:59 and 00:00:00 fall on different local dates', at('2026-11-07T23:59:59') === '2026-11-07' && at('2026-11-08T00:00:00') === '2026-11-08');
  const d = day('2026-11-07', { 47: 'W' }); d.planned[47] = true;
  check('5b the last cell of a day (23:30) is future at 23:29 and past at 23:31', Core.isFuturePlanned(d, 47, new Date('2026-11-07T23:29:00')) && !Core.isFuturePlanned(d, 47, new Date('2026-11-07T23:31:00')));
}

// ---- 6. plain-English quick log ----
{
  const cats = [{ code: 'S', name: 'Sleep' }, { code: 'W', name: 'Work' }, { code: 'G', name: 'Gym' }, { code: 'D', name: 'Dinner' }, { code: 'L', name: 'Lunch' }];
  const now = new Date('2026-11-07T21:00:00');
  const parse = text => NL.parse(text, { categories: cats, now, today: '2026-11-07' });
  const hm = m => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  const rows = [
    ['6-8 dinner', 2], ['5-7 gym', 2], ['6:30-7:30 gym', 1], ['9-5 work', 8], ['11-1 lunch', 2], ['12-1 lunch', 1], ['1-3 work', 2],
    ['10-2 work', 4], ['8-10 gym', 2], ['7-9 dinner', 2], ['11pm-1am work', 2], ['slept 11-7', 8], ['12am-6am sleep', 6],
    ['2-4pm work', 2], ['14:00-16:30 work', 2.5], ['11:30pm-12:30am work', 1], ['12-12 work', null], ['9am-9am work', null],
  ];
  for (const [text, expectHours] of rows) {
    const r = parse(text), e = r.entries[0];
    if (!e) { note(`6 "${text}"`, `not understood: ${r.errors.join(' ')}`); continue; }
    const hours = (e.end - e.start) / 60, cells = e.cells.length / 2;
    const label = `6 "${text}" → ${e.startDate} ${hm(e.start)}–${hm(e.end)} (${hours} h, ${e.cells.length} cells)`;
    if (expectHours === null) note(label, 'no single right answer; shown for the record');
    else check(label, hours === expectHours && cells === expectHours);
  }
  // Sleep that starts at 7–11 and ends at 1–6 is read as a daytime block.
  for (const text of ['slept 10-6', 'slept 10:30-6', 'sleep 9-5']) {
    const e = parse(text).entries[0];
    check(`6s "${text}" is read as overnight sleep`, e && e.start >= 21 * 60, e ? `read as ${e.startDate} ${hm(e.start)}–${hm(e.end)}` : 'not understood');
  }
  const overnight = parse('slept 11-7').entries[0];
  const dates = [...new Set(overnight.cells.map(c => c.date))];
  check('6z an overnight entry is split across two dates at midnight', dates.length === 2 && overnight.cells.filter(c => c.date === dates[0]).length === 2 && overnight.cells.filter(c => c.date === dates[1]).length === 14, dates.join(' / '));
}

// ---- 8. renaming or swapping activity codes (the uncommitted fix in activity-safety.js) ----
{
  const fs = require('node:fs'), vm = require('node:vm');
  const context = { console, window: { addEventListener() {} }, document: { addEventListener() {}, querySelector: () => null }, onRendered() {}, showDialog: async () => null, alertDialog: async () => true, confirmDialog: async () => true, Core };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(ui, 'activity-safety.js'), 'utf8'), context);
  const remap = context.window.ChronoActivitySafety?.remapReferences;
  if (!remap) note('8 remapReferences', 'not present in this source tree');
  else {
    const d = day('2026-11-02'); d.plan = Array(48).fill(null); d.plan[10] = 'W'; d.plan[11] = 'G';
    const s = { days: [d], recurring: [{ id: 'r1', code: 'W' }, { id: 'r2', code: 'G' }], calendarRules: [{ match: 'gym', code: 'G' }], goals: { activityTargets: [{ code: 'W', hours: 40, period: 'week' }] }, preferences: { beta: { appRules: [{ app: 'code.exe', code: 'W' }], limitRules: [{ target: 'code:G', hours: 5 }, { target: 'group:Health', hours: 9 }] } } };
    remap(s, new Map([['W', 'G'], ['G', 'W']]), { plans: true, groups: new Map([['Health', 'Fitness']]) });
    check('8a a swap W<->G swaps recurring blocks', s.recurring[0].code === 'G' && s.recurring[1].code === 'W');
    check('8b … calendar rules, app rules and activity goals', s.calendarRules[0].code === 'W' && s.preferences.beta.appRules[0].code === 'G' && s.goals.activityTargets[0].code === 'G');
    check('8c … limits by code and by renamed group', s.preferences.beta.limitRules[0].target === 'code:W' && s.preferences.beta.limitRules[1].target === 'group:Fitness');
    check('8d … and the time-blocking plan in each day', d.plan[10] === 'G' && d.plan[11] === 'W');
  }
}

// ---- 7. "All Time" for someone who started recently ----
{
  // 40 empty days (the app creates the grid behind and ahead of today), then 5 full days.
  const days = [];
  for (let i = 0; i < 40; i++) days.push(day(addDays('2026-10-01', i)));
  for (let i = 40; i < 45; i++) days.push(day(addDays('2026-10-01', i), Object.fromEntries(Array.from({ length: 48 }, (_, s) => [s, s < 16 ? 'S' : 'W']))));
  const state = { year: 2026, days, preferences: {} };
  const all = Core.periodDays(state, 'All Time');
  const dash = Analysis.dashboard(Core, all, categories, { groupTargets: [{ group: 'Productive', weeklyHours: 40 }] }, '#888888', past);
  check('7a "All Time" starts at the first day with anything logged', all[0].date === days[40].date, `starts ${all[0].date}, first logged day ${days[40].date}, ${all.length} days counted`);
  note('7b coverage and goals over "All Time"', `coverage ${dash.coverage.toFixed(1)}% for 5 fully logged days; goal target scaled to ${dash.goalProgress[0].targetHours.toFixed(1)} h`);
}

console.log(failed ? `\n${failed} check(s) FAILED` : '\nall checks passed');
process.exit(failed ? 1 : 0);
