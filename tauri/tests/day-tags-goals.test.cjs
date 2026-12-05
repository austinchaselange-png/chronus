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

test('a tracker gets Workday, Rest day, Vacation, Sick and Travel; days keep known tags only', () => {
  const s = tracker([
    day('2026-11-02', null, { tags: ['sick', 'nope', 'sick', 7, '-workday', '-nope'] }),
    day('2026-11-03'),
  ]);
  assert.deepEqual(
    s.dayTags.map(t => [t.id, Tags.countsOf(t)]),
    [
      ['workday', 'usual'],
      ['rest', 'goals'],
      ['vacation', 'out'],
      ['sick', 'out'],
      ['travel', 'out'],
    ],
  );
  assert.deepEqual(s.days[0].tags, ['sick', '-workday'], 'unknown ids and duplicates go; "-id" of a known tag stays');
  assert.equal('tags' in s.days[1], false);
  // Your own list replaces the defaults, and a tag no longer defined comes off its days.
  const own = tracker([day('2026-11-02', null, { tags: ['sick'] })], {
    dayTags: [
      { id: 'exam', name: 'Exam week', color: '#ff9f0a', exclude: false },
      { id: 'gym', name: 'Gym', color: '#30d158', exclude: false, skipGoals: true, weekdays: [5, 1, 1, 9, '3'] },
      { id: '-bad', name: 'Bad id', color: '#30d158' },
    ],
  });
  assert.deepEqual(own.dayTags, [
    { id: 'exam', name: 'Exam week', color: '#ff9f0a', exclude: false },
    { id: 'gym', name: 'Gym', color: '#30d158', exclude: false, skipGoals: true, weekdays: [1, 5] },
  ]);
  assert.equal('tags' in own.days[0], false);
});

test('the 1.2.0 tags, untouched, become the new set once; your own are kept', () => {
  const old = [
    { id: 'sick', name: 'Sick', color: '#ff6482', exclude: true },
    { id: 'travel', name: 'Travel', color: '#64d2ff', exclude: true },
    { id: 'vacation', name: 'Vacation', color: '#30d158', exclude: true },
  ];
  const up = tracker([day('2026-11-02', null, { tags: ['travel'] })], { dayTags: old });
  assert.deepEqual(
    up.dayTags.map(t => t.id),
    ['workday', 'rest', 'vacation', 'sick', 'travel'],
  );
  assert.deepEqual(up.days[0].tags, ['travel'], 'tagged days keep their tags');
  assert.equal(up.preferences.dayTagSet, 2);
  // Once upgraded, the same three again (Workday and Rest day removed) stay as they are.
  const again = tracker([], { dayTags: old, preferences: { dayTagSet: 2 } });
  assert.deepEqual(
    again.dayTags.map(t => t.id),
    ['sick', 'travel', 'vacation'],
  );
  // Renamed or recoloured: yours, kept.
  const mine = tracker([], { dayTags: [{ ...old[0], name: 'Ill' }, old[1], old[2]] });
  assert.deepEqual(
    mine.dayTags.map(t => t.name),
    ['Ill', 'Travel', 'Vacation'],
  );
});

test('a tag repeating on weekdays tags them, and a day can turn it off', () => {
  const s = tracker(
    [
      day('2026-11-02'), // Monday
      day('2026-11-03', null, { tags: ['-workday', 'sick'] }), // Tuesday, off sick
      day('2026-11-07', null, { tags: ['workday'] }), // Saturday, worked
    ],
    {
      dayTags: [
        { id: 'workday', name: 'Workday', color: '#5e5ce6', exclude: false, weekdays: [1, 2, 3, 4, 5] },
        { id: 'sick', name: 'Sick', color: '#ff6482', exclude: true },
      ],
    },
  );
  assert.deepEqual(Core.dayTagIds(s, s.days[0]), ['workday']);
  assert.deepEqual(Core.dayTagIds(s, s.days[1]), ['sick']);
  assert.deepEqual(Core.dayTagIds(s, s.days[2]), ['workday']);
  assert.deepEqual(Core.dayTagIds(s, null, '2026-11-05'), ['workday'], 'a Thursday with no row');
  assert.deepEqual(Core.dayTagIds(s, null, '2026-11-08'), [], 'a Sunday with no row');
  // Toggling: off on a repeating day leaves "-id"; on again takes it away; elsewhere it's the id.
  const monday = { date: '2026-11-09' },
    sunday = { date: '2026-11-15' };
  const weekdays = s.dayTags[0].weekdays;
  assert.equal(Tags.toggle([monday], 'workday', weekdays), false);
  assert.deepEqual(monday.tags, ['-workday']);
  assert.equal(Tags.toggle([monday], 'workday', weekdays), true);
  assert.equal('tags' in monday, false);
  assert.equal(Tags.toggle([monday, sunday], 'workday', weekdays), true, 'not every day had it');
  assert.deepEqual([monday.tags, sunday.tags], [undefined, ['workday']]);
  assert.equal(Tags.toggle([monday, sunday], 'workday', weekdays), false);
  assert.deepEqual([monday.tags, sunday.tags], [['-workday'], undefined]);
  // The Overview note names only the tags that leave days out, repeating ones found by date.
  assert.equal(
    Tags.note([{ date: '2026-11-03', tags: ['-workday', 'sick'] }], s.dayTags, d => Core.dayTagIds(s, d)),
    ' · 1 tagged day left out (Sick 1)',
  );
  assert.equal(Tags.repeatText([1, 2, 3, 4, 5]), 'Every weekday');
  assert.equal(Tags.repeatText([0, 6]), 'Every weekend');
  assert.equal(Tags.repeatText([1, 3, 5]), 'Every Mon, Wed and Fri');
  assert.equal(Tags.repeatText([0, 3], 'sunday'), 'Every Sun and Wed');
  assert.equal(Tags.repeatText([]), '');
  assert.deepEqual(
    Tags.COUNTS.map(([value]) => Tags.countsOf(Tags.withCounts({ id: 'x', exclude: true, skipGoals: true }, value))),
    ['usual', 'goals', 'out'],
  );
});

test('a rest day counts in averages, but goals and streaks take it off', () => {
  // Mon–Fri: 24 h of Work. The weekend: a rest day every Saturday and Sunday; Saturday has
  // nothing logged, Sunday is all Sleep.
  const dates = ['2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05', '2026-11-06', '2026-11-07', '2026-11-08'];
  const days = dates.map((date, i) => day(date, i < 5 ? 'W' : i === 6 ? 'S' : null));
  const s = tracker(days, {
    goals: { groupTargets: [{ group: 'Work', period: 'week', hours: 168 }] },
    dayTags: [{ id: 'rest', name: 'Rest day', color: '#ff9f0a', exclude: false, skipGoals: true, weekdays: [0, 6] }],
  });
  const excluded = Core.excludedDates(s),
    goalOff = Core.excludedDates(s, 'goals');
  assert.equal(excluded.size, 0, 'nothing is left out of averages');
  assert.deepEqual([...goalOff], ['2026-11-07', '2026-11-08']);
  assert.equal(goalOff.has('2026-11-14'), true, 'a Saturday with no row yet');
  assert.equal(goalOff.has('2026-11-13'), false);
  assert.equal(Core.withoutExcluded(s, s.days).length, 7);
  assert.equal(Core.withoutExcluded(s, s.days, 'goals').length, 5);
  const now = new Date(2026, 10, 9, 12);
  const report = Analysis.dashboard(Core, s.days, s.categories, s.goals, '#888', now, excluded, goalOff);
  assert.equal(report.days.length, 7, 'averages count the weekend');
  assert.deepEqual(report.excludedDays, []);
  assert.equal(report.goalDays.length, 5);
  const goal = report.goalProgress[0];
  assert.equal(goal.targetHours, 5 * 24, 'the target is for the five days goals count');
  assert.equal(goal.actualHours, 5 * 24);
  // The empty Saturday doesn't break the streak: it's stepped over like a sick day.
  assert.equal(report.longestCompleteStreak, 5);
  // Goal history counts the same days: the week is met with 120 h (not with the weekend in).
  const History = require('../ui/goal-history.js');
  const marks = History.history(s, s.goals.groupTargets[0], new Set(['W']), 24, 'week', '2026-11-09', goalOff, 2);
  assert.deepEqual(marks, [null, true], 'the week before has no rows; Nov 2-8 is met');
  const all = History.history(s, s.goals.groupTargets[0], new Set(['W']), 24, 'week', '2026-11-09', excluded, 2);
  assert.equal(all[1], false);
});

test('Insights compares mood on days a repeating tag covers', () => {
  // Rest days (every Saturday and Sunday) have a mood of +2, the others −1 or 0.
  const days = [];
  for (let i = 0; i < 56; i++) {
    const date = new Date(2026, 8, 7 + i, 12);
    const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
    const rest = date.getDay() === 0 || date.getDay() === 6;
    days.push(day(key, 'W', { mood: rest ? 2 : -(i % 2) }));
  }
  const s = tracker(days, {
    dayTags: [{ id: 'rest', name: 'Rest day', color: '#ff9f0a', exclude: false, skipGoals: true, weekdays: [0, 6] }],
  });
  const found = Mood.analyze(s, 'mood', '2026-11-02').findings.find(f => f.label === 'tag:rest');
  assert.ok(found, 'a finding about rest days');
  assert.match(found.text, /on days tagged Rest day\.$/);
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

// Final audit 2026-12-05, DS1: the older history went through normalize without the tracker's
// day tags, so it fell back to the built-in set and every tag made in Settings came off the
// older days (and their "-id" entries too). DS2: normalize kept 20 entries per day, though 30
// tags are allowed, and dropped "-id" for a 64-character id.
test('older history keeps the tags made in Settings, and a day keeps all its tags', () => {
  const { functionSource, read } = require('./source.cjs');
  const merge = functionSource(read('app.js'), 'loadOlderHistory');
  assert.match(merge, /Core\.normalize\(\{[\s\S]*dayTags: JSON\.parse\(JSON\.stringify\(state\.dayTags/);
  const mine = { id: 'tabc1234', name: 'Exam week', color: '#bf5af2', exclude: false, weekdays: [1] };
  const dayTags = [...Core.DEFAULT_DAY_TAGS, mine];
  const older = [day('2026-08-03', null, { tags: ['tabc1234'] }), day('2026-08-10', null, { tags: ['-tabc1234'] })];
  const normalized = Core.normalize({
    schemaVersion: 7,
    year: 2026,
    categories,
    dayTags,
    preferences: { dayTagSet: 2 },
    days: older,
  }).days;
  assert.deepEqual(
    normalized.filter(d => d.tags).map(d => [d.date, d.tags]),
    [
      ['2026-08-03', ['tabc1234']],
      ['2026-08-10', ['-tabc1234']],
    ],
  );
  const many = Array.from({ length: 30 }, (_, n) => ({
    id: `t${String(n).padStart(63, '0')}`,
    name: `T${n}`,
    color: '#8e8e93',
  }));
  const ids = many.map(t => t.id);
  const s = tracker(
    [day('2026-11-02', null, { tags: ids }), day('2026-11-03', null, { tags: ids.map(id => `-${id}`) })],
    { dayTags: many },
  );
  assert.equal(s.days[0].tags.length, 30);
  assert.equal(s.days[1].tags.length, 30);
});
