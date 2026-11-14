'use strict';
// F-03: "All Time" starts at the first day with something logged, not the first stored
// day (the app creates empty days around today). Moved here from the audit's
// invariants.cjs check 7a/7b.
const test = require('node:test');
const assert = require('node:assert/strict');
const Core = require('../ui/core.js');
const Analysis = require('../ui/analysis.js');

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
const addDays = (k, n) => {
  const d = new Date(`${k}T12:00:00`);
  d.setDate(d.getDate() + n);
  return Core.localDateKey(d);
};
const categories = [
  { code: 'S', name: 'Sleep', group: 'Sleep', color: '#242424', active: true },
  { code: 'W', name: 'Work', group: 'Productive', color: '#1155cc', active: true },
  { code: 'X', name: 'Not tracked', group: 'Other', color: '#242424', active: true },
];
const full = Object.fromEntries(Array.from({ length: 48 }, (_, s) => [s, s < 16 ? 'S' : 'W']));

function recentStarter() {
  // 40 empty days, then 5 fully logged days, then 3 empty days ahead.
  const days = [];
  for (let i = 0; i < 48; i++) days.push(day(addDays('2026-10-01', i), i >= 40 && i < 45 ? full : {}));
  return { year: 2026, days, preferences: {} };
}

test('7a: All Time starts at the first logged day', () => {
  const state = recentStarter();
  const all = Core.periodDays(state, 'All Time');
  assert.equal(all[0].date, state.days[40].date);
  assert.equal(all.at(-1).date, state.days[44].date);
  assert.equal(all.length, 5);
});

test('7b: coverage and goal scaling are not diluted by empty days', () => {
  const state = recentStarter();
  const all = Core.periodDays(state, 'All Time');
  const past = new Date('2026-12-31T23:00:00');
  const dash = Analysis.dashboard(
    Core,
    all,
    categories,
    { groupTargets: [{ group: 'Productive', weeklyHours: 40 }] },
    '#888888',
    past,
  );
  assert.equal(Math.round(dash.coverage), 100);
  assert.ok(
    Math.abs(dash.goalProgress[0].targetHours - (40 * 5) / 7) < 0.05,
    `target ${dash.goalProgress[0].targetHours}`,
  );
});

test('a mood or energy value alone also starts All Time', () => {
  const state = recentStarter();
  state.days[30].mood = 4;
  assert.equal(Core.periodDays(state, 'All Time')[0].date, state.days[30].date);
  assert.equal(Core.earliestDate(state), state.days[30].date);
});

test('"Not tracked" cells do not start All Time', () => {
  const state = recentStarter();
  state.days[10].slots[5] = 'X';
  assert.equal(Core.periodDays(state, 'All Time')[0].date, state.days[40].date);
});

test('a tracker with nothing logged does not throw', () => {
  const state = { year: 2026, days: [day('2026-11-01'), day('2026-11-02')], preferences: {} };
  assert.doesNotThrow(() => Core.periodDays(state, 'All Time'));
});
