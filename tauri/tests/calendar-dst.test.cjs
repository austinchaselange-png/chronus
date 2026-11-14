// Isolated browser-script regression fixtures. No app profile or Google access.
'use strict';
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const originalTZ = process.env.TZ;
process.env.TZ = 'America/New_York';
process.on('exit', () => {
  if (originalTZ === undefined) delete process.env.TZ;
  else process.env.TZ = originalTZ;
});
const ui = join(__dirname, '..', 'ui');

function fixture() {
  let now = +new Date('2026-01-01T12:00:00Z');
  const listeners = new Map(),
    calls = [],
    rows = [],
    selected = [];
  const node = () => ({
    style: { setProperty() {} },
    dataset: {},
    children: [],
    classList: { toggle() {}, add() {}, remove() {} },
    addEventListener() {},
    removeEventListener() {},
    setAttribute(k, v) {
      this[k] = v;
    },
    remove() {},
    appendChild(child) {
      this.children.push(child);
    },
  });
  const panel = node(),
    control = { parentNode: node() },
    app = node();
  const document = {
    body: { ...node(), dataset: { page: 'tracker' } },
    hidden: false,
    createElement: node,
    getElementById: id => (id === 'app' ? app : null),
    querySelector: s => (s === '#window-controls' ? control : null),
    querySelectorAll: s => (s === '.grid-row[data-grid-date]' ? rows : []),
    addEventListener(name, fn) {
      const list = listeners.get(name) || [];
      list.push(fn);
      listeners.set(name, list);
    },
  };
  const storage = new Map();
  const context = vm.createContext({
    Date: class extends Date {
      static now() {
        return now;
      }
    },
    console,
    document,
    location: { search: '' },
    localStorage: { getItem: k => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, v) },
    __TAURI__: {
      core: {
        invoke: async command => {
          assert.equal(command, 'gcal_status', 'the fixture must never make a network request');
          return { configured: false, connected: false };
        },
      },
    },
    addEventListener() {},
    dispatchEvent() {},
    Event: class {},
    MutationObserver: class {
      observe() {}
      disconnect() {}
    },
    requestAnimationFrame: fn => fn(),
    setInterval() {},
    setTimeout() {},
    clearTimeout() {},
    onRendered() {},
    state: {
      days: [{}],
      preferences: {},
      calendarRules: [{ match: 'Class', code: 'study', autoLog: true }],
      categories: [{ code: 'study', active: true }],
    },
    cat: code => code === 'study',
    localDateKey: d =>
      `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`,
    logSlots: (...args) => {
      calls.push(args);
      return args[2] - args[1] + 1;
    },
    toast() {},
    selectSlots: (...args) => selected.push(args),
  });
  context.window = context;
  for (const filename of ['calendar-panel.js', 'timeline-events.js', 'calendar-rules.js'])
    vm.runInContext(readFileSync(join(ui, filename), 'utf8'), context, { filename });
  context.ChronoCalendar.connected = () => true;
  context.ChronoCalendar.events = () => [];
  return {
    context,
    calls,
    rows,
    selected,
    now: value => {
      now = +new Date(value);
    },
    ranges: (date, start, end, midpoint = false) =>
      JSON.parse(JSON.stringify(context.ChronoCalendar.slotRanges(date, new Date(start), new Date(end), midpoint))),
    paint: (date, events) => {
      const row = { ...node(), dataset: { gridDate: date } };
      rows.push(row);
      context.ChronoCalendar.events = () => events;
      context.ChronoTimelineEvents.refresh();
      return row.children;
    },
    click: block => {
      for (const fn of listeners.get('click'))
        fn({
          target: { closest: s => (s === '.cal-block' ? block : null) },
          preventDefault() {},
          stopPropagation() {},
        });
    },
  };
}
const event = (start, end, extra = {}) => ({
  id: 'class',
  calendarId: 'school',
  title: 'Class',
  color: '#4285f4',
  start,
  end,
  ...extra,
});

test('DST fixture reproduces the old one-hour slot error in both directions', () => {
  assert.equal(new Date('2026-11-01T00:00:00').getTimezoneOffset(), 240);
  assert.equal(new Date('2026-11-01T09:00:00').getTimezoneOffset(), 300);
  assert.equal((new Date('2026-11-01T09:00:00') - new Date('2026-11-01T00:00:00')) / 1800000, 20);
  assert.equal((new Date('2026-03-08T09:00:00') - new Date('2026-03-08T00:00:00')) / 1800000, 16);
});

for (const [label, date, start, end, expected] of [
  ['fall morning', '2026-11-01', '2026-11-01T09:00:00-05:00', '2026-11-01T10:00:00-05:00', [{ from: 18, to: 19 }]],
  ['spring morning', '2026-03-08', '2026-03-08T09:00:00-04:00', '2026-03-08T10:00:00-04:00', [{ from: 18, to: 19 }]],
  ['ordinary day', '2026-10-30', '2026-10-30T09:10:00-04:00', '2026-10-30T10:01:00-04:00', [{ from: 18, to: 20 }]],
  [
    'fall overnight first day',
    '2026-11-01',
    '2026-11-01T23:30:00-05:00',
    '2026-11-02T00:30:00-05:00',
    [{ from: 47, to: 47 }],
  ],
  [
    'fall overnight second day',
    '2026-11-02',
    '2026-11-01T23:30:00-05:00',
    '2026-11-02T00:30:00-05:00',
    [{ from: 0, to: 0 }],
  ],
  ['exclusive midnight end', '2026-11-02', '2026-11-01T23:30:00-05:00', '2026-11-02T00:00:00-05:00', []],
  [
    'repeated hour crossing',
    '2026-11-01',
    '2026-11-01T01:45:00-04:00',
    '2026-11-01T01:15:00-05:00',
    [{ from: 2, to: 3 }],
  ],
  [
    'repeated hour second occurrence',
    '2026-11-01',
    '2026-11-01T01:00:00-05:00',
    '2026-11-01T01:30:00-05:00',
    [{ from: 2, to: 2 }],
  ],
  [
    'spring skipped hour',
    '2026-03-08',
    '2026-03-08T01:30:00-05:00',
    '2026-03-08T03:30:00-04:00',
    [
      { from: 3, to: 3 },
      { from: 6, to: 6 },
    ],
  ],
  ['invalid date', '2026-11-01', 'invalid', 'invalid', []],
  ['zero duration', '2026-11-01', '2026-11-01T09:00:00-05:00', '2026-11-01T09:00:00-05:00', []],
])
  test(`wall-clock ranges: ${label}`, () => assert.deepEqual(fixture().ranges(date, start, end), expected));

for (const [label, date, start, end] of [
  ['fall', '2026-11-01', '2026-11-01T09:00:00-05:00', '2026-11-01T10:00:00-05:00'],
  ['spring', '2026-03-08', '2026-03-08T09:00:00-04:00', '2026-03-08T10:00:00-04:00'],
]) {
  test(`timeline ${label} paints and clicks the correct cells`, () => {
    const f = fixture(),
      blocks = f.paint(date, [event(start, end)]);
    assert.equal(blocks.length, 1);
    assert.deepEqual([blocks[0].dataset.date, blocks[0].dataset.from, blocks[0].dataset.to], [date, 18, 19]);
    assert.equal(blocks[0].style.left, 'calc(var(--day-col) + var(--date-col) + var(--slot-w, var(--slot)) * 18)');
    assert.equal(blocks[0].style.width, 'calc(var(--slot-w, var(--slot)) * 2)');
    f.click(blocks[0]);
    assert.deepEqual(JSON.parse(JSON.stringify(f.selected)), [[date, 18, 19, { pick: true }]]);
  });
  test(`calendar rules ${label} plan and auto-log the correct hour`, () => {
    const f = fixture();
    f.context.ChronoCalendar.events = () => [event(start, end)];
    f.now(new Date(start).getTime() - 86400000);
    f.context.ChronoCalendarRules.apply();
    assert.equal(f.calls.length, 1);
    assert.deepEqual(f.calls[0].slice(0, 4), [date, 18, 19, 'study']);
    assert.equal(f.calls[0][4].planned, true);
    f.now(new Date(end).getTime() + 1000);
    f.context.ChronoCalendarRules.apply();
    assert.equal(f.calls.length, 2);
    assert.deepEqual(f.calls[1].slice(0, 4), [date, 18, 19, 'study']);
    assert.equal(f.calls[1][4].planned, undefined);
    f.context.ChronoCalendarRules.apply();
    assert.equal(f.calls.length, 2, 'a completed event must not be logged twice');
  });
}

test('rule midpoint rounding stays unchanged on an ordinary day', () => {
  const f = fixture();
  assert.deepEqual(f.ranges('2026-10-30', '2026-10-30T09:15:00-04:00', '2026-10-30T10:15:00-04:00', true), [
    { from: 19, to: 19 },
  ]);
  assert.deepEqual(f.ranges('2026-10-30', '2026-10-30T09:00:00-04:00', '2026-10-30T09:10:00-04:00', true), []);
});

test('timeline keeps declined, all-day, finished and nonoverlapping events hidden', () => {
  const f = fixture();
  f.now('2026-11-01T12:00:00-05:00');
  assert.equal(
    f.paint('2026-11-01', [
      event('2026-11-01T09:00:00-05:00', '2026-11-01T10:00:00-05:00'),
      event('2026-11-01T13:00:00-05:00', '2026-11-01T14:00:00-05:00', { declined: true }),
      event('2026-11-01', '2026-11-02', { allDay: true }),
      event('2026-11-02T13:00:00-05:00', '2026-11-02T14:00:00-05:00'),
    ]).length,
    0,
  );
});

test('full DST days stay within the fixed 48-cell grid', () => {
  const f = fixture();
  assert.deepEqual(f.ranges('2026-11-01', '2026-11-01T00:00:00-04:00', '2026-11-02T00:00:00-05:00'), [
    { from: 0, to: 47 },
  ]);
  assert.deepEqual(f.ranges('2026-03-08', '2026-03-08T00:00:00-05:00', '2026-03-09T00:00:00-04:00'), [
    { from: 0, to: 3 },
    { from: 6, to: 47 },
  ]);
});

test('UTC and half-hour DST zones use the same local clock mapping', () => {
  try {
    process.env.TZ = 'UTC';
    assert.deepEqual(fixture().ranges('2026-11-01', '2026-11-01T09:00:00Z', '2026-11-01T10:00:00Z'), [
      { from: 18, to: 19 },
    ]);
    process.env.TZ = 'Australia/Lord_Howe';
    assert.equal(new Date('2026-10-04T00:00:00').getTimezoneOffset(), -630);
    assert.equal(new Date('2026-10-04T09:00:00').getTimezoneOffset(), -660);
    assert.deepEqual(fixture().ranges('2026-10-04', '2026-10-04T09:00:00+11:00', '2026-10-04T10:00:00+11:00'), [
      { from: 18, to: 19 },
    ]);
    assert.deepEqual(fixture().ranges('2026-10-04', '2026-10-04T01:30:00+10:30', '2026-10-04T03:00:00+11:00'), [
      { from: 3, to: 3 },
      { from: 5, to: 5 },
    ]);
  } finally {
    process.env.TZ = 'America/New_York';
  }
});
