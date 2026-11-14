'use strict';
// Chronus 1.0.3: activity change safety, plain-English quick log, mood insights, limits.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const Core = require('../ui/core.js');
const NL = require('../ui/nl-log.js');
const Mood = require('../ui/mood-insights.js');
const Limits = require('../ui/limits.js');

const day = (date, cells = {}, extra = {}) => ({
  date,
  slots: Array.from({ length: 48 }, (_, i) => cells[i] ?? null),
  secondarySlots: Array(48).fill(null),
  notes: Array(48).fill(null),
  planned: Array(48).fill(false),
  mood: null,
  energy: null,
  ...extra,
});

function loadSafety(state, answer) {
  const dialogs = [];
  const context = {
    state,
    console,
    window: { addEventListener() {} },
    document: { addEventListener() {}, querySelector: () => null },
    onRendered() {},
    showDialog: async options => {
      dialogs.push(options);
      return answer;
    },
    alertDialog: async () => true,
    confirmDialog: async () => true,
    Core,
  };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../ui/activity-safety.js'), 'utf8'), context);
  return { api: context.window.ChronoActivitySafety, dialogs };
}

const sleepGolf = () => ({
  categories: [
    { code: 'S', name: 'Sleep', group: 'Sleep', color: '#1155cc', active: true },
    { code: 'G', name: 'Golf', group: 'Fun', color: '#6aa84f', active: true },
    { code: 'W', name: 'Work', group: 'Work', color: '#c71634', active: true },
  ],
  days: [day('2026-10-01', { 0: 'S', 1: 'S', 30: 'G' }), day('2026-11-02', { 2: 'S' })],
  preferences: {},
});

test('swapping two logged activities warns, names the swap and can keep the history', async () => {
  const state = sleepGolf();
  // What a row that moved on screen used to produce: Sleep and Golf trade codes.
  const old = ['S', 'G', 'W'];
  const draft = [
    { ...state.categories[0], code: 'G' },
    { ...state.categories[1], code: 'S' },
    { ...state.categories[2] },
  ];
  const keep = loadSafety(state, 'keep');
  const kept = await keep.api.reviewChanges(old, draft);
  assert.equal(keep.dialogs.length, 1);
  assert.match(keep.dialogs[0].detail, /swap their past cells/);
  assert.match(keep.dialogs[0].detail, /Sleep \(S\): code S → G/);
  assert.match(keep.dialogs[0].detail, /3 half-hours/);
  // The old activities stay (hidden) under their own codes, so no history moves.
  assert.deepEqual(JSON.parse(JSON.stringify(kept.old.filter(Boolean))), ['S', 'G', 'W']);
  assert.equal(kept.draft.find(c => c.code === 'S').active, false);
  assert.equal(kept.draft.find(c => c.code === 'G').active, false);
  const codes = kept.draft.map(c => c.code);
  assert.equal(new Set(codes.map(c => c.toLowerCase())).size, codes.length, 'every code unique');
  assert.equal(kept.retarget.size, 2);

  const cancel = loadSafety(sleepGolf(), 'cancel');
  assert.equal((await cancel.api.reviewChanges(old, draft)).cancelled, true);
  const apply = loadSafety(sleepGolf(), 'apply');
  assert.deepEqual(JSON.parse(JSON.stringify((await apply.api.reviewChanges(old, draft)).old)), old);
});

test('changes to unused activities or only colours do not ask', async () => {
  const state = sleepGolf();
  const { api, dialogs } = loadSafety(state, 'keep');
  const draft = state.categories.map(c => ({ ...c }));
  draft[2] = { ...draft[2], name: 'Job' }; // Work has no logged cells
  draft[0] = { ...draft[0], color: '#000000' };
  const r = await api.reviewChanges(['S', 'G', 'W'], draft);
  assert.equal(dialogs.length, 0);
  assert.equal(r.draft[2].name, 'Job');
});

test('codes in history that are no longer activities are found', () => {
  const state = sleepGolf();
  state.days.push(day('2026-09-01', { 5: '4b', 6: '4b' }));
  const { api } = loadSafety(state, 'keep');
  const orphans = api.orphanCodes(state);
  assert.equal(orphans.length, 1);
  assert.equal(orphans[0].code, '4b');
  assert.equal(orphans[0].cells, 2);
  assert.equal(api.uniqueCode('S', new Set(['S', 's2'])), 'S3');
});

test('normalize keeps day fields it does not know', () => {
  const s = Core.normalize({
    categories: [{ code: 'S', name: 'Sleep' }],
    days: [{ ...day('2026-11-01'), futureField: { a: 1 } }],
  });
  assert.deepEqual(s.days[0].futureField, { a: 1 });
});

test('plain-English quick log understands ranges, lengths and overnight sleep', () => {
  const categories = [
    { code: 'S', name: 'Sleep' },
    { code: '9', name: 'Study' },
    { code: 'G', name: 'Gym' },
    { code: 'W', name: 'Work' },
    { code: 'L', name: 'Lunch' },
  ];
  const now = new Date('2026-11-07T18:10:00');
  const parse = text => NL.parse(text, { categories, now, today: '2026-11-07' });
  const r = parse('2-4pm study, 4:30 gym 1h, slept 11-7');
  assert.deepEqual(r.errors, []);
  assert.deepEqual(
    r.entries.map(e => [e.code, e.startDate, e.start, e.end]),
    [
      ['9', '2026-11-07', 840, 960],
      ['G', '2026-11-07', 990, 1050],
      ['S', '2026-11-06', 1380, 1860],
    ],
  );
  assert.equal(r.entries[2].cells.length, 16, '11 PM to 7 AM is 16 half-hours');
  assert.equal(r.entries[2].cells[2].date, '2026-11-07', 'past midnight is the next day');
  assert.deepEqual(
    parse('9-5 work').entries.map(e => [e.start, e.end]),
    [[540, 1020]],
  );
  assert.deepEqual(
    parse('11-1 lunch').entries.map(e => [e.start, e.end]),
    [[660, 780]],
  );
  assert.deepEqual(
    parse('yesterday 9 to noon work').entries.map(e => [e.startDate, e.start, e.end]),
    [['2026-11-06', 540, 720]],
  );
  assert.deepEqual(
    parse('tuesday 8pm-10pm study').entries.map(e => e.startDate),
    ['2026-11-03'],
  );
  assert.equal(parse('studied 14:00-16:30').entries[0].cells.length, 5);
  assert.match(parse('fooball 2-3').errors[0], /Which activity/);
  assert.match(parse('4:30 gym').errors[0], /How long/);
  assert.equal(parse('just a note').looksLikeTimes, false, 'no time: an ordinary activity search');
});

test('quick log reads bare sleep ranges as overnight (F-04)', () => {
  const categories = [
    { code: 'S', name: 'Sleep', group: 'Sleep' },
    { code: 'B', name: 'Bed rest', group: 'Sleep' },
    { code: 'W', name: 'Work', group: 'Work' },
    { code: 'D', name: 'Dinner', group: 'Food' },
    { code: 'G', name: 'Gym', group: 'Health' },
  ];
  const now = new Date('2026-11-07T21:00:00');
  const read = text =>
    NL.parse(text, { categories, now, today: '2026-11-07' }).entries.map(e => [
      e.code,
      e.startDate,
      e.start,
      e.end,
      e.cells.length,
    ]);
  assert.deepEqual(read('slept 10-6'), [['S', '2026-11-06', 22 * 60, 30 * 60, 16]], '10 PM to 6 AM, not 10 AM to 6 PM');
  assert.deepEqual(read('slept 10:30-6'), [['S', '2026-11-06', 22 * 60 + 30, 30 * 60, 15]]);
  assert.deepEqual(read('sleep 9-5'), [['S', '2026-11-06', 21 * 60, 29 * 60, 16]]);
  assert.deepEqual(
    read('bed rest 10-6').map(e => [e[2], e[3]]),
    [[22 * 60, 30 * 60]],
    'an activity in the Sleep group, without the verb',
  );
  assert.deepEqual(
    read('slept 11-7').map(e => [e[2], e[3]]),
    [[23 * 60, 31 * 60]],
    'unchanged',
  );
  // Not sleep: still morning to afternoon, or the same evening.
  assert.deepEqual(
    read('9-5 work').map(e => [e[2], e[3]]),
    [[9 * 60, 17 * 60]],
  );
  assert.deepEqual(
    read('6-8 dinner').map(e => [e[2], e[3]]),
    [[18 * 60, 20 * 60]],
  );
});

test('quick log reads "6-8 dinner" and "5-7 gym" as the same evening', () => {
  const categories = [
    { code: 'D', name: 'Dinner' },
    { code: 'G', name: 'Gym' },
    { code: 'W', name: 'Work' },
  ];
  const now = new Date('2026-11-07T21:00:00');
  const read = text =>
    NL.parse(text, { categories, now, today: '2026-11-07' }).entries.map(e => [
      e.code,
      e.startDate,
      e.start,
      e.end,
      e.cells.length,
    ]);
  assert.deepEqual(read('6-8 dinner'), [['D', '2026-11-07', 18 * 60, 20 * 60, 4]], '6–8 PM, not 14 hours overnight');
  assert.deepEqual(read('5-7 gym'), [['G', '2026-11-07', 17 * 60, 19 * 60, 4]]);
  assert.deepEqual(
    read('10-2 work').map(e => [e[2], e[3]]),
    [[10 * 60, 14 * 60]],
    'morning to afternoon is unchanged',
  );
});

test('swapping or renaming activity codes carries every reference with it', () => {
  const { api } = loadSafety({ categories: [], days: [], preferences: {} }, null);
  const d = day('2026-11-02');
  d.plan = Array(48).fill(null);
  d.plan[10] = 'W';
  d.plan[11] = 'G';
  const s = {
    days: [d],
    recurring: [
      { id: 'r1', code: 'W' },
      { id: 'r2', code: 'G' },
    ],
    calendarRules: [{ match: 'gym', code: 'G' }],
    goals: { activityTargets: [{ code: 'W', hours: 40, period: 'week' }] },
    preferences: {
      beta: {
        appRules: [{ app: 'code.exe', code: 'W' }],
        limitRules: [
          { target: 'code:G', hours: 5 },
          { target: 'group:Health', hours: 9 },
        ],
      },
    },
  };
  api.remapReferences(
    s,
    new Map([
      ['W', 'G'],
      ['G', 'W'],
    ]),
    { plans: true, groups: new Map([['Health', 'Fitness']]) },
  );
  // 8a recurring blocks
  assert.deepEqual(
    s.recurring.map(r => r.code),
    ['G', 'W'],
  );
  // 8b calendar rules, app rules and activity goals
  assert.equal(s.calendarRules[0].code, 'W');
  assert.equal(s.preferences.beta.appRules[0].code, 'G');
  assert.equal(s.goals.activityTargets[0].code, 'G');
  // 8c limits by code and by renamed group
  assert.deepEqual(
    s.preferences.beta.limitRules.map(r => r.target),
    ['code:W', 'group:Fitness'],
  );
  // 8d the time-blocking plan in each day
  assert.deepEqual([d.plan[10], d.plan[11]], ['G', 'W']);
});

test('mood insights find a real pattern and stay quiet on noise', () => {
  let seed = 7;
  const rnd = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  const categories = [
    { code: 'S', name: 'Sleep', group: 'Sleep' },
    { code: 'W', name: 'Work', group: 'Work' },
  ];
  const days = [];
  for (let i = 0; i < 120; i++) {
    const d = new Date('2026-05-01T12:00:00');
    d.setDate(d.getDate() + i);
    const date = Core.localDateKey(d),
      long = rnd() < 0.5,
      cells = {};
    for (let k = 0; k < (long ? 16 : 11); k++) cells[k] = 'S';
    days.push(
      day(date, cells, { mood: Math.max(-2, Math.min(2, Math.round((long ? 0.8 : -0.4) + (rnd() - 0.5) * 1.6))) }),
    );
  }
  const found = Mood.analyze({ categories, days, preferences: {} }, 'mood', '2026-10-01');
  assert.equal(found.findings[0].kind, 'sleep');
  assert.ok(found.findings[0].diff > 0.8);
  for (const d of days) d.mood = Math.round((rnd() - 0.5) * 4);
  assert.equal(
    Mood.analyze({ categories, days, preferences: {} }, 'mood', '2026-10-01').findings.length,
    0,
    'random moods: no claims',
  );
  assert.equal(
    Mood.analyze({ categories, days: days.slice(0, 10), preferences: {} }, 'mood', '2026-10-01').enough,
    false,
  );
  assert.ok(Math.abs(Mood.tTwoSided(2, 30) - 0.0546) < 0.001);
  assert.deepEqual(Mood.bh([0.001, 0.04, 0.5], 0.1), [true, true, false]);
});

test('limits count this week or today, not planned cells', () => {
  const s = {
    categories: [
      { code: 'T', name: 'TV', group: 'Wasted' },
      { code: 'P', name: 'Phone', group: 'Wasted' },
    ],
    preferences: { weekStartsOn: 'monday' },
    days: [
      day('2026-11-01', { 0: 'T' }),
      day('2026-11-02', { 0: 'T', 1: 'P' }),
      day('2026-11-07', { 2: 'P', 3: 'T' }, { planned: Object.assign(Array(48).fill(false), { 3: true }) }),
    ],
  };
  assert.equal(Limits.weekStartKey('2026-11-07', 'monday'), '2026-11-02');
  assert.equal(Limits.usage({ target: 'group:Wasted', period: 'week' }, s, '2026-11-07').hours, 1.5);
  assert.equal(Limits.usage({ target: 'code:P', period: 'day' }, s, '2026-11-07').hours, 0.5);
});
