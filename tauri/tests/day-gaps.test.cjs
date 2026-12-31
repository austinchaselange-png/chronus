'use strict';
// Every date between the first day and the last is a row (audit 2026-12-03, E-01). Saves leave
// out the empty days after today, so a tracker came back as Dec 3, 7, 8, 9, 10, 14, 16: Range
// skipped Dec 4–6, 11–13 and 15, and the next morning Today had no row to log into.
const test = require('node:test');
const assert = require('node:assert/strict');
const Core = require('../ui/core.js');

const day = (date, extra = {}) => ({
  date,
  slots: Array(48).fill(null),
  secondarySlots: Array(48).fill(null),
  notes: Array(48).fill(null),
  planned: Array(48).fill(false),
  ...extra,
});
const load = days =>
  Core.normalize({
    schemaVersion: 7,
    categories: [{ code: 'W', name: 'Work', group: 'Work', color: '#c71634' }],
    days,
    preferences: {},
  });

test('a tracker saved without its empty future days loads with every date', () => {
  const planned = slot => {
    const d = day('x');
    d.slots[slot] = 'W';
    d.planned[slot] = true;
    return d;
  };
  const dates = ['2026-12-03', '2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-14', '2026-12-16'];
  const s = load(dates.map(date => ({ ...planned(20), date })));
  assert.deepEqual(
    s.days.map(d => d.date),
    Array.from({ length: 14 }, (_, i) => `2026-12-${String(3 + i).padStart(2, '0')}`),
  );
  // The planned days keep their plans; the added ones are blank, shaped like any other day.
  assert.equal(s.days[4].slots[20], 'W');
  const added = s.days[1];
  assert.equal(added.date, '2026-12-04');
  assert.ok(added.slots.every(v => v === null) && added.planned.every(v => v === false));
  assert.equal(added.slots.length, 48);
});

test('across months, years and the clock change, and only between the first and last day', () => {
  const s = load([day('2026-10-24'), day('2026-11-02'), day('2027-01-02')]);
  const keys = s.days.map(d => d.date);
  assert.equal(keys[0], '2026-10-24');
  assert.equal(keys.at(-1), '2027-01-02');
  assert.equal(keys.length, 71);
  assert.ok(keys.includes('2026-11-01'), 'the autumn clock change');
  assert.equal(new Set(keys).size, keys.length, 'each date once');
  assert.deepEqual(Core.fillDayGaps([day('2026-12-03')]).length, 1);
  // A damaged date decades away is left alone rather than filling memory.
  assert.equal(Core.fillDayGaps([day('1900-01-01'), day('2026-12-03')]).length, 2);
});
