'use strict';
// Audit #20 (2026-11-14): the Overview's second ring and its day highlights measured a group
// named "Productive", which the starter activities don't have, so new users saw 0 % for good.
const test = require('node:test');
const assert = require('node:assert/strict');
const Core = require('../ui/core.js');
const Analysis = require('../ui/analysis.js');

const day = (date, cells) => ({
  date,
  slots: Array.from({ length: 48 }, (_, i) => cells[i] ?? null),
  secondarySlots: Array(48).fill(null),
  notes: Array(48).fill(null),
  planned: Array(48).fill(false),
  mood: null,
  energy: null,
});
const fill = (from, to, code, cells = {}) => {
  for (let s = from; s < to; s++) cells[s] = code;
  return cells;
};
const now = new Date('2026-11-12T23:00:00');

const starter = [
  { code: 'S', name: 'Sleep', group: 'Sleep', color: '#3B4A6B', active: true },
  { code: 'W', name: 'Work', group: 'Work', color: '#1C64D1', active: true },
  { code: 'R', name: 'Reading', group: 'Free time', color: '#8E6CC9', active: true },
  { code: 'X', name: 'Not tracked', group: 'Excluded', color: '#242424', active: false },
];

test('starter activities: the focus is the biggest waking group, not Sleep', () => {
  const days = [
    day('2026-11-10', fill(0, 16, 'S', fill(18, 34, 'W', fill(36, 40, 'R')))),
    day('2026-11-11', fill(0, 16, 'S', fill(18, 28, 'W', fill(36, 44, 'R')))),
  ];
  const report = Analysis.dashboard(Core, days, starter, {}, '#0a84ff', now);
  assert.equal(report.productiveHours, 0);
  assert.equal(report.focus.productive, false);
  assert.equal(report.focus.label, 'Work');
  assert.deepEqual(report.focus.codes, ['W']);
  assert.equal(report.focus.hours, 13);
});

test('a group named Productive still wins, even with less time than another group', () => {
  const categories = [...starter, { code: 'P', name: 'Deep work', group: 'Productive', color: '#0a84ff' }];
  const days = [day('2026-11-11', fill(0, 16, 'S', fill(16, 30, 'W', fill(30, 32, 'P'))))];
  const report = Analysis.dashboard(Core, days, categories, {}, '#0a84ff', now);
  assert.equal(report.focus.productive, true);
  assert.equal(report.focus.label, 'Productive');
  assert.equal(report.focus.hours, 1);
});

test('only sleep logged: there is no focus group to show', () => {
  const days = [day('2026-11-11', fill(0, 16, 'S'))];
  const report = Analysis.dashboard(Core, days, starter, {}, '#0a84ff', now);
  assert.equal(report.focus, null);
});
