'use strict';
// 1.2.1: the Beta switches, phone inbox, command-line logging, PC sleep, goal history and the
// reliability panel's wording. The pure parts of each module, loaded without a page.
const test = require('node:test');
const assert = require('node:assert/strict');

global.window = undefined;
globalThis.ChronoNL = require('../ui/nl-log.js');
const Features = require('../ui/features.js');
const Inbox = require('../ui/phone-inbox.js');
const Automation = require('../ui/automation.js');
const Power = require('../ui/power.js');
const History = require('../ui/goal-history.js');
const Reliability = require('../ui/reliability.js');

const categories = [
  { code: 'W', name: 'Work', group: 'Work', active: true },
  { code: 'S', name: 'Sleep', group: 'Sleep', active: true },
  { code: 'R', name: 'Reading', group: 'Leisure', active: true },
];
const pad = n => String(n).padStart(2, '0');
const key = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

test('every new feature is on until switched off, and only that one goes off', () => {
  const s = { preferences: { beta: { features: { dayTags: false } } } };
  assert.equal(Features.on('dayTags', s), false);
  assert.equal(Features.on('phoneInbox', s), true);
  assert.equal(Features.on('phoneInbox', { preferences: {} }), true);
  const keys = Features.FEATURES.map(f => f.key);
  assert.equal(new Set(keys).size, keys.length, 'no key twice');
  for (const k of [
    'dayTags',
    'syncHealth',
    'quickActions',
    'reminderButtons',
    'smartReminders',
    'lastYear',
    'goalHistory',
    'phoneInbox',
    'pcSleep',
    'commandLine',
    'saveOnHide',
    'reliability',
  ])
    assert.ok(keys.includes(k), k);
});

test('phone inbox lines are read like the quick log, with the time the phone wrote them', () => {
  const now = new Date(2026, 11, 2, 9, 0);
  const [plain, stamped, bad] = Inbox.read(
    ['2-4pm reading', '[2026-12-01 21:30] last 1h reading', 'groceries'],
    categories,
    now,
    false,
  );
  assert.equal(plain.entries[0].startDate, '2026-12-02');
  assert.equal(plain.entries[0].code, 'R');
  // "last 1h" counts back from when the phone wrote it, not from now.
  assert.equal(stamped.text, 'last 1h reading');
  assert.equal(stamped.entries[0].startDate, '2026-12-01');
  assert.equal(stamped.entries[0].start, 20.5 * 60);
  assert.equal(bad.entries.length, 0);
  assert.match(bad.errors[0], /Add a time/);
});

test('command-line text: a quick-log line, or an activity for this half-hour', () => {
  const now = new Date(2026, 11, 2, 14, 40);
  const ranged = Automation.entriesFor('9-11 work', categories, now);
  assert.equal(ranged.entries[0].start, 9 * 60);
  const code = Automation.entriesFor('W', categories, now);
  assert.deepEqual(code.entries[0].cells, [{ date: '2026-12-02', index: 29 }], 'the half-hour from 2:30 PM');
  const name = Automation.entriesFor('reading', categories, now);
  assert.equal(name.entries[0].code, 'R');
  assert.match(Automation.entriesFor('juggling', categories, now).errors[0], /Which activity/);
});

test('PC sleep: only an overnight stretch, as whole half-hours', () => {
  const from = new Date(2026, 11, 1, 23, 40),
    to = new Date(2026, 11, 2, 7, 10);
  assert.equal(Power.overnight(from, to), true);
  assert.equal(Power.overnight(new Date(2026, 11, 2, 13, 0), new Date(2026, 11, 2, 17, 0)), false, 'an afternoon');
  assert.equal(Power.overnight(new Date(2026, 11, 1, 23, 0), new Date(2026, 11, 2, 1, 0)), false, 'two hours');
  const cells = Power.cellsBetween(from, to, key);
  assert.deepEqual(cells[0], { date: '2026-12-02', index: 0 }, 'from midnight: 11:40–12:00 isn’t whole');
  assert.deepEqual(cells.at(-1), { date: '2026-12-02', index: 13 }, 'to 7:00');
  assert.equal(cells.length, 14);
});

test('goal history: the last finished periods, met or missed, unknown before the loaded history', () => {
  const day = (date, code, n) => ({
    date,
    slots: Array.from({ length: 48 }, (_, i) => (i < n ? code : null)),
    planned: [],
  });
  // Two weeks of Work: 8 h a day in the first, 4 h in the second (Mon 2026-11-16 to Sun 11-29).
  const days = [];
  for (let i = 0; i < 14; i++) {
    const d = new Date(2026, 10, 16 + i, 12);
    days.push(day(key(d), 'W', i < 7 ? 16 : 8));
  }
  const s = { days, preferences: { weekStartsOn: 'monday' } };
  const weeks = History.periods('week', '2026-12-02', 3);
  assert.deepEqual(
    weeks.map(w => w.from),
    ['2026-11-09', '2026-11-16', '2026-11-23'],
  );
  // 40 h a week: 40/7 h a day.
  const marks = History.history(s, null, new Set(['W']), 40 / 7, 'week', '2026-12-02', new Set(), 3);
  assert.deepEqual(marks, [null, true, false]);
  // A sick day in the second week takes its share off the target: 28 h over 6 days counts.
  const sick = History.history(s, null, new Set(['W']), 28 / 6 / 1, 'week', '2026-12-02', new Set(['2026-11-29']), 3);
  assert.equal(sick[2], false);
  assert.deepEqual(
    History.periods('month', '2026-12-02', 2).map(p => [p.from, p.to]),
    [
      ['2026-10-01', '2026-10-31'],
      ['2026-11-01', '2026-11-30'],
    ],
  );
});

test('reliability wording names a shutdown that went unanswered as a problem', () => {
  assert.deepEqual(Reliability.describe({ how: 'shutdown-saved' })[1], 'ok');
  assert.deepEqual(Reliability.describe({ how: 'shutdown-unanswered' })[1], 'bad');
  assert.deepEqual(Reliability.describe({ how: 'crash' })[1], 'bad');
  assert.deepEqual(Reliability.describe({ how: 'mystery' })[1], 'warn');
});
