'use strict';
// Final audit, 2026-12-05 (docs/audits/chronus-final-audit-2026-12-05.md): the page fixes.

const test = require('node:test');
const assert = require('node:assert/strict');
const Core = require('../ui/core.js');
const Assistant = require('../ui/assistant-link.js');
const { functionSource, read } = require('./source.cjs');

const categories = [
  { code: 'S', name: 'Sleep', group: 'Sleep', color: '#1155cc', active: true },
  { code: 'W', name: 'Work', group: 'Work', color: '#c71634', active: true },
];
const now = new Date(2026, 11, 4, 11, 40); // Fri Dec 4 2026
const slots = code => Array.from({ length: 48 }, (_, i) => (i < 16 ? code : null));
const tracker = extra =>
  Core.normalize({
    schemaVersion: 7,
    year: 2026,
    categories,
    days: [
      { date: '2026-11-30', slots: slots('W') },
      { date: '2026-12-01', slots: slots('W'), tags: ['rest'] },
      { date: '2026-12-02', slots: slots('W') },
      { date: '2026-12-03', slots: slots('W') },
      { date: '2026-12-04', slots: slots('W') },
    ],
    goals: { activityTargets: [{ code: 'W', hours: 14, period: 'week' }] },
    preferences: { weekStartsOn: 'monday', dayTagSet: 2 },
    ...extra,
  });

// DT-06: summary.md counted a goal's hours without the days a tag gives goals off, but kept
// the whole week's target, so the dot said 86% where the sidebar said the goal was met.
test("summary.md's goal target shrinks with the days a tag takes off, as the sidebar's", () => {
  const md = Assistant.summaryMarkdown(tracker(), { Core, now, info: {} });
  // A week goal of 14 h, Tue a Rest day: 12 h a week for the other six days; Mon, Wed, Thu
  // and Fri so far hold 8 h each.
  assert.match(md, /- Work: 14 h a week \(12 h with 1 day off by a tag\)\. This week so far: 32 h \(267%\)\./);
});

// SP-3: with Day tags switched off, summary.md still told the dot a day was tagged.
test('summary.md shows no tags while Day tags is switched off', () => {
  const on = Assistant.summaryMarkdown(tracker(), { Core, now: new Date(2026, 11, 2, 9), info: {} });
  assert.match(on, /Tagged: Rest day\./);
  const off = tracker({
    preferences: { weekStartsOn: 'monday', dayTagSet: 2, beta: { features: { dayTags: false } } },
  });
  const md = Assistant.summaryMarkdown(off, { Core, now: new Date(2026, 11, 2, 9), info: {} });
  assert.doesNotMatch(md, /Tagged|tagged/);
});

// DT-02, DT-03: Weekly Review left tagged days out of "Tracked" on screen, but not out of the
// exported PNG, nor the Month/Year bars, complete days and per-day figure.
test('Weekly Review leaves tagged days out everywhere it counts', () => {
  const source = read('review-view.js');
  assert.match(functionSource(source, 'exportReviewPNG'), /reviewCounts\(Core\.withoutExcluded\(state, days\)\)/);
  const period = functionSource(source, 'renderPeriodReview');
  assert.match(period, /const counted = Core\.withoutExcluded\(state, days\)/);
  assert.match(period, /reviewCounts\(counted\.filter/);
  assert.match(period, /const complete = counted\.filter/);
  assert.doesNotMatch(period, /n \? total \/ n/);
});

// DT-07: the Range header counted future days the footer leaves out.
test("Range's header counts up to today, like its footer", () => {
  assert.match(
    functionSource(read('app.js'), 'renderRangeV3'),
    /hours = Core\.realizedHours\(days\.filter\(d => d\.date <= today\)\)/,
  );
});

// DT-08: a "40 h a month" goal was labelled with its stored weekly share, "9.2 h a week".
test('an activity goal is labelled with what it asks for', () => {
  const rows = functionSource(read('settings-view.js'), 'activityGoalRows');
  assert.match(rows, /Core\.goalSpec\(g\)\.hours/);
  assert.match(rows, /Core\.goalSpec\(g\)\.period/);
  assert.deepEqual(Core.goalSpec(Core.activityGoal('W', 40, 'month')), { period: 'month', hours: 40 });
});

// SP-1: Save on the Settings bar wrote the compact-sidebar switch, which Ctrl+\ doesn't
// redraw, so it undid Ctrl+\. SP-5: the two nudge switches didn't follow each other.
test('the Settings save bar leaves the sidebar alone, and both nudge switches agree', () => {
  const app = read('app.js');
  assert.doesNotMatch(functionSource(app, 'saveSettingsV3'), /compactNav = /);
  assert.match(app, /for \(const id of \['gap-nudge', 'beta-nudge'\]\)/);
});

// SP-4: things.md was written after a slow Things Cloud refresh even if the link had been
// switched off meanwhile, which made the folder again.
test('things.md is not written once the link is off', () => {
  assert.match(read('things-link.js'), /if \(!view \|\| !linked\(\)\) return;/);
});
