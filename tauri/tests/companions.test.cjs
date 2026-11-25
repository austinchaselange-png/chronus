'use strict';
// "With" (companions.js): the activity a half-hour was shared with, as an activity code
// (Meals done with Family). Unlike a second activity it changes what the activity is in
// reports: "Meals with Family" is an activity of its own, while time spent on a second
// activity counts under the main one only.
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
  { code: 'F', name: 'Family', group: 'Social', color: '#93c47d' },
  { code: '2', name: 'Friends / Socialization', group: 'Social', color: '#005744' },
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

test('company is another activity, never the cell’s own and never X', () => {
  const known = code => categories.some(c => c.code === code);
  assert.equal(W.cleanFor('M', 'F', known), 'F');
  assert.equal(W.cleanFor('M', ' F ', known), 'F');
  assert.equal(W.cleanFor('M', 'M', known), null);
  assert.equal(W.cleanFor('M', 'X', known), null);
  assert.equal(W.cleanFor('M', 'Sam', known), null, 'a name that is no activity');
  assert.equal(W.cleanFor('X', 'F', known), null);
  assert.equal(W.cleanFor(null, 'F', known), null);
});

test('a note that names an activity gives the company', () => {
  assert.equal(W.fromNote('Dinner with family', categories), 'F');
  assert.equal(W.fromNote('lunch with my Family', categories), 'F');
  assert.equal(W.fromNote('Call with Mom', categories), 'F', 'kin words point at Family');
  assert.equal(W.fromNote('drinks with friends', categories), '2');
  assert.equal(W.fromNote('beers with the boys', categories), '2');
  assert.equal(W.fromNote('walk with the dog', categories), null);
  assert.equal(W.fromNote('Coffee with Sam', categories), null, 'a person is no activity');
  assert.equal(W.fromNote('Sprint planning', categories), null);
  assert.equal(W.fromNote('dinner with family', categories, 'F'), null, 'never the cell’s own activity');
});

test('labels use the short name of the companion activity', () => {
  assert.equal(W.label('Meals', 'Friends / Socialization'), 'Meals with Friends');
  assert.equal(W.label('Meals', 'Friends (Gaming)'), 'Meals with Friends');
  assert.equal(W.label('Meals', 'Family'), 'Meals with Family');
  assert.equal(W.label('Meals', null), 'Meals');
});

test('companions are listed most used first, counting social second activities at half', () => {
  const social = code => categories.find(c => c.code === code)?.group === 'Social';
  const a = day('2026-11-01', { '36-39': set('M', { company: 'F' }), '40-41': set('M', { second: '2' }) });
  const b = day('2026-11-02', { '20-21': set('W', { second: 'T' }) });
  const list = W.companions([a, b], { social });
  assert.deepEqual(
    list.map(p => [p.code, p.slots]),
    [
      ['F', 4],
      ['2', 2],
    ],
  );
  assert.deepEqual(
    W.companions([a, b]).map(p => p.code),
    ['F'],
    'without a social test only real company counts',
  );
});

test('loading keeps company only as a known, different activity on a real one', () => {
  const raw = {
    categories,
    days: [
      {
        date: '2026-11-03',
        slots: ['M', 'M', null, 'X', 'F', 'M'],
        withSlots: ['F', '2', 'F', 'F', 'F', 'Sam'],
      },
      { date: '2026-11-04', slots: ['M'], withSlots: [null] },
    ],
  };
  const s = Core.normalize(raw);
  assert.deepEqual(s.days[0].withSlots.slice(0, 6), ['F', '2', null, null, null, null]);
  assert.equal(s.days[1].withSlots, undefined, 'no array when there is no company');
});

test('a block with company is its own session', () => {
  const d = day('2026-11-05', {
    '36-37': set('M'),
    '38-40': set('M', { company: 'F' }),
  });
  assert.deepEqual(Core.sessionKeys({ days: [d] }, d.date, 39), ['2026-11-05|38', '2026-11-05|39', '2026-11-05|40']);
  assert.deepEqual(Core.sessionKeys({ days: [d] }, d.date, 36), ['2026-11-05|36', '2026-11-05|37']);
});

test('copy and paste carry the company along', () => {
  const d = day('2026-11-06', { '10-11': set('M', { company: '2' }) });
  const e = day('2026-11-07');
  const clip = Core.copyRectangle([d, e], { anchor: { row: 0, slot: 10 }, current: { row: 0, slot: 11 } });
  Core.pasteRectangle([d, e], { row: 1, slot: 20 }, clip);
  assert.deepEqual(e.withSlots.slice(20, 22), ['2', '2']);
});

test('reports: company makes its own activity, a second activity does not', () => {
  const d = day('2026-11-08', {
    '0-15': set('W', { second: 'T' }), // productive while watching TV: 8 h of Work only
    '36-37': set('M'), // dinner alone: 1 h
    '38-41': set('M', { company: 'F' }), // dinner with family: 2 h
    '42-43': set('M', { second: 'T' }), // dinner while watching a show: 1 h of Meals
    '44-45': set('M', { company: '2' }), // dinner with friends: 1 h
  });
  const now = new Date('2026-11-09T12:00:00');
  const report = Analysis.dashboard(Core, [d], categories, {}, '#888888', now);
  const byLabel = Object.fromEntries(report.activities.map(a => [a.label, a.value]));
  assert.deepEqual(byLabel, { Work: 8, Meals: 2, 'Meals with Family': 2, 'Meals with Friends': 1 });
  assert.equal(report.groups.find(g => g.label === 'Health').value, 5, 'groups still hold all meal time');
  assert.equal(
    report.groups.find(g => g.label === 'Social'),
    undefined,
    'company adds no Social time',
  );
  assert.notEqual(report.activities.find(a => a.label === 'Meals with Family').color, '#ff9f0a');

  const insights = Analysis.insights(Core, [d], categories, now);
  assert.deepEqual(
    insights.rows.map(row => [row.category.name, row.total / 2]),
    [
      ['Work', 8],
      ['Meals', 2],
      ['Meals with Family', 2],
      ['Meals with Friends', 1],
    ],
  );
  assert.equal(insights.rows.find(row => row.category.with === 'F').category.withName, 'Family');
  assert.equal(
    insights.rows.some(row => row.category.code === 'T'),
    false,
    'TV as a second activity is no row',
  );
  assert.equal(insights.combinations.length, 2, 'overlaps are still listed as combinations');
});

test('the edit engine records company and keeps it valid', () => {
  const d = day('2026-11-10', { '5-6': set('M', { company: 'F' }) });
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
  assert.equal(changes[0].before.with, 'F');
  assert.equal(changes[0].after.with, null);
  EditEngine.restore(
    changes.map(c => ({ day: d, index: 5, before: c.before })),
    Core.ensureSecondarySlots,
  );
  assert.equal(d.withSlots[5], 'F', 'undo brings the company back');

  // Making the cell the company's own activity drops the company.
  EditEngine.perform(env, {
    affectedKeys: ['2026-11-10|6'],
    apply: ([cell]) => {
      cell.day.slots[cell.index] = 'F';
    },
  });
  assert.equal(d.withSlots[6], null);

  // Company that is no activity is refused, and the cell is rolled back.
  assert.throws(() =>
    EditEngine.perform(env, {
      affectedKeys: ['2026-11-10|5'],
      apply: ([cell]) => {
        cell.day.withSlots[cell.index] = 'Sam';
      },
    }),
  );
  assert.equal(d.withSlots[5], 'F');
});

test('the quick log reads "with" as company, not as part of the activity', () => {
  globalThis.ChronoWith = W;
  const NL = require('../ui/nl-log.js');
  const now = new Date('2026-11-07T22:00:00');
  const parse = text =>
    NL.parse(text, { categories, now, today: '2026-11-07' }).entries.map(e => [
      e.code,
      e.with,
      e.start / 60,
      e.end / 60,
    ]);
  assert.deepEqual(parse('6-8pm meals with family'), [['M', 'F', 18, 20]]);
  assert.deepEqual(parse('6-8pm meals with mom, 8-9pm tv'), [
    ['M', 'F', 18, 20],
    ['T', null, 20, 21],
  ]);
  assert.deepEqual(parse('6-8pm meals with friends'), [['M', '2', 18, 20]]);
  assert.deepEqual(parse('9-5 work'), [['W', null, 9, 17]]);
});
