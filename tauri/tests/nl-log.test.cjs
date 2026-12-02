'use strict';
// Plain-English quick log: days, dates and word matching (audit 2026-12-01, C-02).
const test = require('node:test');
const assert = require('node:assert/strict');
const NL = require('../ui/nl-log.js');

const categories = [
  { code: 'W', name: 'Work', group: 'Productive' },
  { code: 'S', name: 'Sleep', group: 'Sleep' },
  { code: 'G', name: 'Gym', group: 'Health' },
  { code: 'E', name: 'Exam', group: 'Productive' },
  { code: 'D', name: 'Driving', group: 'Travel' },
  { code: 'R', name: 'Reading', group: 'Leisure' },
];
// Tuesday 1 December 2026, 2 PM.
const ctx = { categories, now: new Date(2026, 11, 1, 14, 0), today: '2026-12-01', dayFirst: false };
const one = text => {
  const { entries, errors } = NL.parse(text, ctx);
  assert.deepEqual(errors, [], text);
  assert.equal(entries.length, 1, text);
  const e = entries[0];
  return `${e.code} ${e.startDate} ${e.start / 60}-${e.end / 60}`;
};

test('tomorrow and next weekday plan ahead instead of logging today or last week', () => {
  // Before the fix: today 9-11 (already past at 2 PM, so logged as done) and last Monday.
  assert.equal(one('tomorrow 9-11 gym'), 'G 2026-12-02 9-11');
  assert.equal(one('tmrw 9-11 gym'), 'G 2026-12-02 9-11');
  assert.equal(one('next monday 9-5 work'), 'W 2026-12-07 9-17');
  assert.equal(one('next tuesday 9-5 work'), 'W 2026-12-08 9-17', 'next Tuesday on a Tuesday is a week on');
  assert.equal(one('this friday 9-5 work'), 'W 2026-12-04 9-17');
  // A weekday on its own is still the last one: logging what happened.
  assert.equal(one('monday 9-5 work'), 'W 2026-11-30 9-17');
  assert.equal(one('last thurs 9-5 work'), 'W 2026-11-26 9-17');
});

test('written dates', () => {
  assert.equal(one('dec 3 9-11 gym'), 'G 2026-12-03 9-11');
  assert.equal(one('3rd of december 2-4pm reading'), 'R 2026-12-03 14-16');
  assert.equal(one('12/24 9-11 gym'), 'G 2026-12-24 9-11');
  // Where dates are written day first, 12/3 is 12 March (D-09).
  const dmy = NL.parse('12/3 9-11 gym', { ...ctx, dayFirst: true }).entries[0];
  assert.equal(dmy.startDate, '2027-03-12');
  assert.equal(typeof NL.dayFirst(), 'boolean');
  assert.equal(one('2026-12-05 9-11 gym'), 'G 2026-12-05 9-11');
  assert.equal(one('jan 2 9-11 gym'), 'G 2027-01-02 9-11', 'the nearest Jan 2 is next year');
  assert.equal(one('may 3pm-4pm gym'), 'G 2026-12-01 15-16', '"may 3pm" is a time, not 3 May');
  assert.deepEqual(NL.parse('feb 30 9-11 gym', ctx).errors, ['“feb 30 9-11 gym” has a date that doesn’t exist.']);
});

test('"sat" and "sun" are days only before a time', () => {
  assert.equal(one('sat 9-11 gym'), 'G 2026-11-28 9-11');
  assert.equal(one('on sat 9-11 gym'), 'G 2026-11-28 9-11');
  assert.equal(one('sat exam 9-11am'), 'E 2026-12-01 9-11');
  assert.equal(one('sat in traffic 5-6pm driving'), 'D 2026-12-01 17-18');
});

test('a past tense meets the activity it names', () => {
  // "drove" → drive, "driving" → driv: they used to miss each other.
  assert.equal(one('drove 8-9am'), 'D 2026-12-01 8-9');
  assert.equal(NL.matchActivity('drove', categories).code, 'D');
  assert.equal(NL.matchActivity('hike', [{ code: 'H', name: 'Hiking' }]).code, 'H');
  assert.equal(NL.matchActivity('read', categories).code, 'R');
});
