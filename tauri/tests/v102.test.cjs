'use strict';
// Chronus 1.0.2: loading older history, hidden events and count-down units.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const Core = require('../ui/core.js');

function loadStorage(desktop) {
  const context = { window: { desktop }, localStorage: { getItem: () => null, setItem() {} } };
  vm.createContext(context);
  vm.runInContext(
    fs
      .readFileSync(path.join(__dirname, '../ui/storage.js'), 'utf8')
      .replace('})(window);', '})(window); globalThis.Storage = window.TimeTrackerStorage;'),
    context,
  );
  return context.Storage;
}

test('the page opens with recent days and loads the older history afterwards', async () => {
  let generation = 3;
  const calls = [];
  const Storage = loadStorage({
    loadState: async () => ({ payload: { days: [{ date: '2026-10-01' }] }, generation, historyFrom: '2026-10-01' }),
    loadHistory: async before => {
      calls.push(before);
      return { days: [{ date: '2026-09-30' }], generation };
    },
  });
  await Storage.load();
  assert.equal(Storage.historyFrom(), '2026-10-01');
  const history = await Storage.loadHistory();
  assert.deepEqual(calls, ['2026-10-01']);
  assert.deepEqual(
    history.days.map(d => d.date),
    ['2026-09-30'],
  );
  Storage.markFullHistory();
  assert.equal(Storage.historyFrom(), null);
  assert.equal(await Storage.loadHistory(), null, 'nothing left to load');
});

test('older history from a tracker that changed since the page loaded is not used', async () => {
  let generation = 1;
  const Storage = loadStorage({
    loadState: async () => ({ payload: { days: [] }, generation, historyFrom: '2026-10-01' }),
    loadHistory: async () => ({ days: [{ date: '2026-09-30' }], generation: ++generation }),
  });
  await Storage.load();
  assert.equal(await Storage.loadHistory(), null);
  assert.equal(Storage.historyFrom(), '2026-10-01', 'still partial, so saves keep filling in the stored days');
});

test('normalize keeps hidden events and the new preferences, and drops bad values', () => {
  const s = Core.normalize({
    events: [
      { id: 'a', date: '2027-03-01', title: 'Trip', hideDays: 30 },
      { id: 'b', date: '2027-03-02', title: 'Exam', hideDays: -1 },
      { id: 'c', date: '2027-03-03', title: 'Other', hideDays: 'soon' },
    ],
    preferences: { eventCountdownUnit: 'fortnights', activityRailMode: 'nonsense' },
  });
  assert.equal(s.events.find(e => e.id === 'a').hideDays, 30);
  assert.equal('hideDays' in s.events.find(e => e.id === 'b'), false);
  assert.equal('hideDays' in s.events.find(e => e.id === 'c'), false);
  assert.equal(s.preferences.eventCountdownUnit, 'auto');
  assert.equal(s.preferences.activityRailMode, 'panel', 'Activities defaults to the shared side panel');
  assert.equal(
    Core.normalize({ preferences: { activityRailMode: 'separate' } }).preferences.activityRailMode,
    'separate',
  );
});

function loadEvents(state) {
  const context = { state, localDateKey: Core.localDateKey, console };
  vm.createContext(context);
  vm.runInContext(
    fs.readFileSync(path.join(__dirname, '../ui/events.js'), 'utf8') +
      '\n;globalThis.api = { eventCountdown, eventIsHidden, upcomingEvents, hiddenEvents, eventMonthsAway };',
    context,
  );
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
  const state = {
    preferences: {},
    events: [
      ev('2026-11-20'),
      ev('2027-03-16', { hideDays: 30 }),
      ev('2026-11-25', { hideDays: 30 }),
      ev('2026-11-12', { hideDays: 0 }),
    ],
  };
  const api = loadEvents(state);
  assert.deepEqual(
    api.upcomingEvents(now).map(e => e.date),
    ['2026-11-20', '2026-11-25'],
    'within 30 days it shows again',
  );
  assert.deepEqual(
    api.hiddenEvents(now).map(e => e.date),
    ['2027-03-16', '2026-11-12'],
  );
});
