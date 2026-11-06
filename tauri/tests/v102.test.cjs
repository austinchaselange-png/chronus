'use strict';
// Chronus 1.0.2: the load window, hidden events and count-down units.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const Core = require('../ui/core.js');

test('only days from Nov 4, 2026 on stay in the page', () => {
  const s = { days: [{ date: '2026-10-31' }, { date: '2026-11-03' }, { date: '2026-11-04' }, { date: '2027-01-02' }] };
  Core.trimDaysBeforeLoadWindow(s);
  assert.equal(Core.LOAD_FROM, '2026-11-04');
  assert.deepEqual(s.days.map(d => d.date), ['2026-11-04', '2027-01-02']);
});

test('normalize keeps hidden events and the new preferences, and drops bad values', () => {
  const s = Core.normalize({ events: [
    { id: 'a', date: '2027-03-01', title: 'Trip', hideDays: 30 },
    { id: 'b', date: '2027-03-02', title: 'Exam', hideDays: -1 },
    { id: 'c', date: '2027-03-03', title: 'Other', hideDays: 'soon' },
  ], preferences: { eventCountdownUnit: 'fortnights', activityRailMode: 'nonsense' } });
  assert.equal(s.events.find(e => e.id === 'a').hideDays, 30);
  assert.equal('hideDays' in s.events.find(e => e.id === 'b'), false);
  assert.equal('hideDays' in s.events.find(e => e.id === 'c'), false);
  assert.equal(s.preferences.eventCountdownUnit, 'auto');
  assert.equal(s.preferences.activityRailMode, 'panel', 'Activities defaults to the shared side panel');
  assert.equal(Core.normalize({ preferences: { activityRailMode: 'separate' } }).preferences.activityRailMode, 'separate');
});

function loadEvents(state) {
  const context = { state, localDateKey: Core.localDateKey, console };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../ui/events.js'), 'utf8') + '\n;globalThis.api = { eventCountdown, eventIsHidden, upcomingEvents, hiddenEvents, eventMonthsAway };', context);
  return context.api;
}
const now = new Date(2026, 10, 6, 9, 0);
const ev = (date, extra = {}) => ({ id: date, date, title: date, kind: 'event', time: null, ...extra });

test('count-down in days, weeks or months', () => {
  const state = { preferences: { eventCountdownUnit: 'weeks' }, events: [] };
  const api = loadEvents(state);
  assert.equal(api.eventCountdown(ev('2026-11-29'), now).unit, 'weeks, 2 days');
  assert.equal(api.eventCountdown(ev('2026-11-29'), now).big, '3');
  assert.equal(api.eventCountdown(ev('2026-11-10'), now).unit, 'days', 'under a week stays in days');
  state.preferences.eventCountdownUnit = 'months';
  assert.deepEqual({ ...api.eventMonthsAway(ev('2027-03-16'), now) }, { months: 4, rest: 10 });
  assert.equal(api.eventCountdown(ev('2027-03-16'), now).unit, 'months, 10 days');
  assert.equal(api.eventCountdown(ev('2026-12-06'), now).unit, 'month');
  state.preferences.eventCountdownUnit = 'days';
  assert.equal(api.eventCountdown(ev('2027-03-16'), now).short, '130d');
});

test('hidden events leave Upcoming until their window opens', () => {
  const state = { preferences: {}, events: [ev('2026-11-20'), ev('2027-03-16', { hideDays: 30 }), ev('2026-11-25', { hideDays: 30 }), ev('2026-11-12', { hideDays: 0 })] };
  const api = loadEvents(state);
  assert.deepEqual(api.upcomingEvents(now).map(e => e.date), ['2026-11-20', '2026-11-25'], 'within 30 days it shows again');
  assert.deepEqual(api.hiddenEvents(now).map(e => e.date), ['2027-03-16', '2026-11-12']);
});
