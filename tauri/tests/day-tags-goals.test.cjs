'use strict';
// 1.2: day tags (sick, travel, vacation) and goals per week, month or year.
const test = require('node:test');
const assert = require('node:assert/strict');
const Core = require('../ui/core.js');
const Analysis = require('../ui/analysis.js');
const Mood = require('../ui/mood-insights.js');
const Tags = require('../ui/day-tags.js');

const day = (date, code = null, extra = {}) => ({
  date,
  slots: Array(48).fill(code),
  secondarySlots: Array(48).fill(null),
  notes: Array(48).fill(null),
  planned: Array(48).fill(false),
  ...extra,
});
const categories = [
  { code: 'S', name: 'Sleep', group: 'Sleep', color: '#1155cc', active: true },
  { code: 'W', name: 'Work', group: 'Work', color: '#c71634', active: true },
];
const tracker = (days, extra = {}) =>
  Core.normalize({ schemaVersion: 7, year: 2026, categories, days, preferences: {}, goals: {}, ...extra });

test('a tracker gets Sick, Travel and Vacation; days keep known tags only', () => {
  const s = tracker([day('2026-11-02', null, { tags: ['sick', 'nope', 'sick', 7] }), day('2026-11-03')]);
  assert.deepEqual(
    s.dayTags.map(t => [t.id, t.exclude]),
    [
      ['sick', true],
      ['travel', true],
      ['vacation', true],
    ],
  );
  assert.deepEqual(s.days[0].tags, ['sick'], 'unknown ids and duplicates go');
  assert.equal('tags' in s.days[1], false);
  // Your own list replaces the defaults, and a tag no longer defined comes off its days.
  const own = tracker([day('2026-11-02', null, { tags: ['sick'] })], {
    dayTags: [{ id: 'exam', name: 'Exam week', color: '#ff9f0a', exclude: false }],
  });
  assert.deepEqual(own.dayTags, [{ id: 'exam', name: 'Exam week', color: '#ff9f0a', exclude: false }]);
  assert.equal('tags' in own.days[0], false);
});

test('tagged days are left out of averages, goals and streaks', () => {
  // Mon–Sun: 8 h of Work a day, except a sick Wednesday with nothing logged.
  const days = ['2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05', '2026-11-06', '2026-11-07', '2026-11-08'].map(
    date => (date === '2026-11-04' ? day(date, null, { tags: ['sick'] }) : day(date, 'W')),
  );
  const s = tracker(days, { goals: { groupTargets: [{ group: 'Work', weeklyHours: 168 }] } });
  const excluded = Core.excludedDates(s);
  assert.deepEqual([...excluded], ['2026-11-04']);
  const now = new Date(2026, 10, 9, 12);
  const report = Analysis.dashboard(Core, s.days, s.categories, s.goals, '#888', now, excluded);
  assert.equal(report.days.length, 6);
  assert.equal(report.coverage, 100, 'the sick day doesn’t pull coverage down');
  assert.deepEqual(report.excludedDays, [{ date: '2026-11-04', tags: ['sick'] }]);
  const goal = report.goalProgress[0];
  assert.equal(goal.targetHours, 6 * 24, 'the target is for the six days that count');
  assert.equal(goal.actualHours, 6 * 24);
  // Full days either side of a sick day are one streak, not two.
  assert.equal(report.longestCompleteStreak, 6);
  assert.equal(Core.longestCompleteStreak(s.days), 4, 'without the tag, the sick day breaks it');
  assert.equal(Tags.note(report.excludedDays, s.dayTags), ' · 1 tagged day left out (Sick 1)');
  assert.equal(Tags.note([], s.dayTags), '');
});

test('tagging toggles across the selected days', () => {
  const days = [day('2026-11-02', null, { tags: ['sick'] }), day('2026-11-03')];
  assert.equal(Tags.toggle(days, 'sick'), true, 'not every day had it: added to all');
  assert.deepEqual(
    days.map(d => d.tags),
    [['sick'], ['sick']],
  );
  assert.equal(Tags.toggle(days, 'sick'), false);
  assert.equal(
    days.every(d => !('tags' in d)),
    true,
  );
});

test('goals per month and year keep their hours, with a weekly share for older versions', () => {
  const s = tracker([day('2026-11-02')], {
    goals: {
      groupTargets: [
        { group: 'Work', period: 'month', hours: 120 },
        { group: 'Sleep', weeklyHours: 56 },
      ],
      activityTargets: [{ code: 'W', hours: 1000, period: 'year' }],
    },
  });
  assert.deepEqual(s.goals.groupTargets[0], { group: 'Work', period: 'month', hours: 120, weeklyHours: 27.6 });
  assert.deepEqual(s.goals.groupTargets[1], { group: 'Sleep', period: 'week', hours: 56, weeklyHours: 56 });
  // A year's activity goal keeps its weekly share where versions before 1.2 look (D-06).
  assert.deepEqual(s.goals.activityTargets[0], {
    code: 'W',
    hours: 19.16,
    period: 'week',
    every: 'year',
    target: 1000,
  });
  assert.deepEqual(Core.goalSpec(s.goals.activityTargets[0]), { period: 'year', hours: 1000 });
  assert.equal(Analysis.goalRate(s.goals.activityTargets[0]).toFixed(4), (1000 / 365.25).toFixed(4));
  // 1.2.0 stored it as period 'month' with the real hours: read the same way.
  const old = tracker([day('2026-11-02')], {
    goals: {
      activityTargets: [
        { code: 'W', hours: 120, period: 'month' },
        { code: 'S', hours: 8, period: 'day' },
      ],
    },
  });
  assert.deepEqual(old.goals.activityTargets, [
    { code: 'W', hours: 27.6, period: 'week', every: 'month', target: 120 },
    { code: 'S', hours: 8, period: 'day' },
  ]);
  // A month's goal over a 7-day view: 120 h × 7 / 30.44.
  const progress = Analysis.groupGoalProgress(s.categories, s.goals, {}, 7);
  assert.equal(progress[0].targetHours.toFixed(2), ((120 * 7) / (365.25 / 12)).toFixed(2));
  assert.equal(progress[1].targetHours, 56);
  assert.equal(Analysis.goalRate({ hours: 365.25, period: 'year' }), 1);
});

test('Insights compares mood on tagged days with the rest', () => {
  // Sick days have a mood of −2, others +1: a clear difference, enough days on each side.
  const days = [];
  for (let i = 0; i < 40; i++) {
    const date = new Date(2026, 8, 1 + i, 12);
    const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
    const sick = i % 5 === 0;
    days.push(day(key, 'W', { mood: sick ? -2 : i % 2, tags: sick ? ['sick'] : undefined }));
  }
  const s = tracker(days);
  const found = Mood.analyze(s, 'mood', '2026-10-20').findings.find(f => f.label === 'tag:sick');
  assert.ok(found, 'a finding about sick days');
  assert.match(found.text, /^Mood is clearly lower \(−\d\.\d\) on days tagged Sick\.$/);
});
