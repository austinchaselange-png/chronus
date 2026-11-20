'use strict';
// "With someone" (companions.js): who a half-hour was spent with. Unlike a second activity it
// changes what the activity is in reports: "Meals with Family" is an activity of its own,
// while time spent on a second activity counts under the main one only.
const test = require('node:test');
const assert = require('node:assert/strict');
const W = require('../ui/companions.js');
const Core = require('../ui/core.js');
const Analysis = require('../ui/analysis.js');
const EditEngine = require('../ui/edit-engine.js');

const categories = [
  { code: 'M', name: 'Meals', group: 'Health', color: '#ff9f0a' },
  { code: 'W', name: 'Work', group: 'Productive', color: '#0a84ff' },
  { code: 'T', name: 'TV', group: 'Free time', color: '#ff453a' },
];
const day = (date, fill = {}) => {
  const d = {
    date,
    slots: Array(48).fill(null),
    secondarySlots: Array(48).fill(null),
    notes: Array(48).fill(null),
    planned: Array(48).fill(false),
    withSlots: Array(48).fill(null),
  };
  for (const [range, value] of Object.entries(fill)) {
    const [from, to] = range.split('-').map(Number);
    for (let i = from; i <= to; i++) value(d, i);
  }
  return d;
};
const set =
  (code, { second = null, company = null } = {}) =>
  (d, i) => {
    d.slots[i] = code;
    d.secondarySlots[i] = second;
    d.withSlots[i] = company;
  };

test('a note that names someone gives the company', () => {
  const known = [{ name: 'Family' }, { name: 'Sam' }];
  assert.equal(W.fromNote('Dinner with Sam', known), 'Sam');
  assert.equal(W.fromNote('lunch with my family', known), 'Family');
  assert.equal(W.fromNote('Call with Mom'), 'Mom');
  assert.equal(W.fromNote('walk with the dog'), null);
  assert.equal(W.fromNote('Coffee with Alex and Jo'), 'Alex and Jo');
  assert.equal(W.fromNote('Sprint planning'), null);
  assert.equal(W.fromNote('Worked with focus'), null);
});

test('people are listed most used first, in the spelling used last', () => {
  const a = day('2026-11-01', { '36-39': set('M', { company: 'family' }) });
  const b = day('2026-11-02', { '36-37': set('M', { company: 'Family' }), '24-24': set('M', { company: 'Sam' }) });
  const list = W.people([a, b]);
  assert.deepEqual(
    list.map(p => [p.name, p.slots]),
    [
      ['Family', 6],
      ['Sam', 1],
    ],
  );
  assert.equal(W.canonical('FAMILY', list), 'Family');
  assert.equal(W.canonical('  Jo  ', list), 'Jo');
  assert.equal(W.canonical('   ', list), null);
});

test('loading keeps company only on half-hours with an activity', () => {
  const raw = {
    categories,
    days: [
      {
        date: '2026-11-03',
        slots: ['M', 'M', null, 'X'],
        withSlots: ['  Family  ', 'Family', 'Ghost', 'Ghost'],
      },
      { date: '2026-11-04', slots: ['M'], withSlots: [null] },
    ],
  };
  const s = Core.normalize(raw);
  assert.deepEqual(s.days[0].withSlots.slice(0, 4), ['Family', 'Family', null, null]);
  assert.equal(s.days[1].withSlots, undefined, 'no array when nobody is named');
});

test('a block with company is its own session', () => {
  const d = day('2026-11-05', {
    '36-37': set('M'),
    '38-40': set('M', { company: 'Family' }),
  });
  assert.deepEqual(Core.sessionKeys({ days: [d] }, d.date, 39), ['2026-11-05|38', '2026-11-05|39', '2026-11-05|40']);
  assert.deepEqual(Core.sessionKeys({ days: [d] }, d.date, 36), ['2026-11-05|36', '2026-11-05|37']);
});

test('copy and paste carry the company along', () => {
  const d = day('2026-11-06', { '10-11': set('M', { company: 'Sam' }) });
  const e = day('2026-11-07');
  const clip = Core.copyRectangle([d, e], { anchor: { row: 0, slot: 10 }, current: { row: 0, slot: 11 } });
  Core.pasteRectangle([d, e], { row: 1, slot: 20 }, clip);
  assert.deepEqual(e.withSlots.slice(20, 22), ['Sam', 'Sam']);
});

test('reports: company makes its own activity, a second activity does not', () => {
  const d = day('2026-11-08', {
    '0-15': set('W', { second: 'T' }), // productive while watching TV: 8 h of Work only
    '36-37': set('M'), // dinner alone: 1 h
    '38-41': set('M', { company: 'Family' }), // dinner with family: 2 h
    '42-43': set('M', { second: 'T' }), // dinner while watching a show: 1 h of Meals
  });
  const now = new Date('2026-11-09T12:00:00');
  const report = Analysis.dashboard(Core, [d], categories, {}, '#888888', now);
  const byLabel = Object.fromEntries(report.activities.map(a => [a.label, a.value]));
  assert.deepEqual(byLabel, { Work: 8, Meals: 2, 'Meals with Family': 2 });
  assert.equal(report.groups.find(g => g.label === 'Health').value, 4, 'groups still hold all meal time');
  assert.notEqual(report.activities.find(a => a.label === 'Meals with Family').color, '#ff9f0a');

  const insights = Analysis.insights(Core, [d], categories, now);
  assert.deepEqual(
    insights.rows.map(row => [row.category.name, row.total / 2]),
    [
      ['Work', 8],
      ['Meals', 2],
      ['Meals with Family', 2],
    ],
  );
  assert.equal(
    insights.rows.some(row => row.category.code === 'T'),
    false,
    'TV as a second activity is no row',
  );
  assert.equal(insights.combinations.length, 2, 'overlaps are still listed as combinations');
});

test('the edit engine records company, and clearing an activity clears its company', () => {
  const d = day('2026-11-10', { '5-5': set('M', { company: 'Sam' }) });
  const env = {
    dayByDate: () => d,
    isKnown: code => categories.some(c => c.code === code),
    validSecondary: Core.validSecondary,
    ensureSecondarySlots: Core.ensureSecondarySlots,
    syncCell: () => {},
    getCategories: () => categories,
    setCategories: () => {},
    commit: () => {},
  };
  const changes = EditEngine.perform(env, {
    affectedKeys: ['2026-11-10|5'],
    apply: ([cell]) => {
      cell.day.slots[cell.index] = null;
    },
  });
  assert.equal(d.withSlots[5], null);
  assert.equal(changes[0].before.with, 'Sam');
  assert.equal(changes[0].after.with, null);
  EditEngine.restore(
    changes.map(c => ({ day: d, index: 5, before: c.before })),
    Core.ensureSecondarySlots,
  );
  assert.equal(d.withSlots[5], 'Sam', 'undo brings the company back');
});

test('the quick log reads "with" as company, not as part of the activity', () => {
  globalThis.ChronoWith = W;
  const NL = require('../ui/nl-log.js');
  const now = new Date('2026-11-07T22:00:00');
  const parse = text =>
    NL.parse(text, { categories, now, today: '2026-11-07', people: [{ name: 'Family' }] }).entries.map(e => [
      e.code,
      e.with,
      e.start / 60,
      e.end / 60,
    ]);
  assert.deepEqual(parse('6-8pm meals with family'), [['M', 'Family', 18, 20]]);
  assert.deepEqual(parse('6-8pm meals with Sam, 8-9pm tv'), [
    ['M', 'Sam', 18, 20],
    ['T', null, 20, 21],
  ]);
  assert.deepEqual(parse('9-5 work'), [['W', null, 9, 17]]);
});
