'use strict';
// Exercises the shipped idle detector with a fake clock/desktop and in-memory
// tracker only. No application profile, Windows idle state or network is used.
process.env.TZ = 'America/New_York';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '../ui/beta-features.js'), 'utf8');

function fixture(start, days) {
  let now = +new Date(start),
    idle = 0;
  const nodes = [],
    intervals = [],
    listeners = new Map();
  const state = {
    days,
    categories: [
      { code: 's', name: 'Sleep', active: true },
      { code: 'w', name: 'Work', active: true },
    ],
    preferences: { beta: { idle: true, idleMinutes: 30 } },
  };
  class Clock extends Date {
    constructor(...args) {
      super(...(args.length ? args : [now]));
    }
    static now() {
      return now;
    }
  }
  const localDateKey = (date = new Clock()) =>
    `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  const document = {
    body: {
      dataset: { page: 'tracker' },
      appendChild(node) {
        nodes.push(node);
      },
    },
    hidden: false,
    querySelector() {
      return null;
    },
    querySelectorAll() {
      return [];
    },
    getElementById() {
      return null;
    },
    addEventListener() {},
    createElement() {
      return {
        removed: false,
        handlers: {},
        style: {},
        setAttribute() {},
        remove() {
          this.removed = true;
        },
        addEventListener(type, fn) {
          this.handlers[type] = fn;
        },
      };
    },
  };
  let context;
  const sandbox = {
    state,
    Date: Clock,
    document,
    localDateKey,
    console,
    setInterval(fn, ms) {
      intervals.push({ fn, ms });
    },
    MutationObserver: class {
      observe() {}
    },
    requestAnimationFrame(fn) {
      fn();
    },
    onRendered() {},
    window: {
      __TAURI__: { core: { invoke: async () => idle } },
      addEventListener(type, fn) {
        listeners.set(type, fn);
      },
    },
    selection: new Set(),
    selectionBounds: null,
    selectSlots: async (date, from, to) => {
      context.selection = new Set(Array.from({ length: to - from + 1 }, (_, i) => `${date}|${from + i}`));
      return true;
    },
    paintSelection() {},
    updateSelectionUI() {},
    cellByKey() {
      return {};
    },
    openPicker() {},
    Core: {
      ensureSecondarySlots(day) {
        return (day.secondarySlots ||= Array(48).fill(null));
      },
      updateRecent() {},
    },
    toast() {},
    performEdit({ affectedKeys, apply }) {
      const items = affectedKeys.map(key => {
        const [date, index] = key.split('|');
        return { day: state.days.find(d => d.date === date), index: +index };
      });
      apply(items);
      context.window.ChronoBeta.refreshAway();
      return items;
    },
    assignSelection(code) {
      for (const key of context.selection) {
        const [date, slot] = key.split('|');
        state.days.find(d => d.date === date).slots[+slot] = code;
      }
      context.window.ChronoBeta.refreshAway?.();
    },
  };
  context = vm.createContext(sandbox);
  vm.runInContext(source, context, { filename: 'beta-features.js' });
  const tick = intervals.find(x => x.ms === 60000).fn;
  return {
    state,
    context,
    banner: () => nodes.findLast(n => n.className === 'idle-banner' && !n.removed),
    async away(end) {
      now = +new Date(end);
      idle = (now - +new Date(start)) / 1000;
      await tick();
      now += 60000;
      idle = 0;
      await tick();
    },
    refresh() {
      assert.equal(typeof context.window.ChronoBeta.refreshAway, 'function');
      context.window.ChronoBeta.refreshAway();
    },
    async click(value) {
      const banner = this.banner();
      assert.ok(banner);
      await banner.handlers.click({ stopPropagation() {}, target: { closest: () => ({ dataset: { idle: value } }) } });
    },
    installEditPath() {
      Object.assign(context, {
        closingInProgress: false,
        editHistory: {},
        snapshotKeys(keys) {
          return keys.map(key => {
            const [date, index] = key.split('|'),
              day = state.days.find(d => d.date === date);
            return {
              key,
              day,
              index: +index,
              before: {
                slot: day.slots[+index],
                secondarySlot: null,
                note: null,
                planned: false,
                plan: null,
                project: null,
              },
            };
          });
        },
        cat(code) {
          return state.categories.find(c => c.code === code);
        },
        Core: { recordEdit() {} },
        updateHistoryControls() {},
        syncCell() {},
        paintSelectionShapes() {},
        save() {},
      });
      const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');
      vm.runInContext(app.slice(app.indexOf('function performEdit('), app.indexOf('function editChanges(')), context);
    },
  };
}
const day = date => ({
  date,
  slots: Array(48).fill(null),
  notes: Array(48).fill(null),
  planned: Array(48).fill(false),
});

test('already logged sleep suppresses the away prompt', async () => {
  const d = day('2026-11-01');
  d.slots.fill('s', 4, 8);
  const f = fixture('2026-11-01T02:00:00-05:00', [d]);
  await f.away('2026-11-01T04:00:00-05:00');
  assert.equal(f.banner(), undefined);
});
test('manual fills dismiss the prompt only when the entire away interval is covered', async () => {
  const d = day('2026-11-02'),
    f = fixture('2026-11-02T02:00:00-05:00', [d]);
  await f.away('2026-11-02T04:00:00-05:00');
  assert.ok(f.banner());
  d.slots[4] = 's';
  f.refresh();
  assert.ok(f.banner());
  d.slots.fill('w', 5, 8);
  f.refresh();
  assert.equal(f.banner(), undefined);
});
test('filling an away prompt preserves existing activities and fills only remaining gaps', async () => {
  const d = day('2026-11-02'),
    f = fixture('2026-11-02T02:00:00-05:00', [d]);
  await f.away('2026-11-02T04:00:00-05:00');
  d.slots[5] = 'w';
  await f.click('s');
  assert.deepEqual(d.slots.slice(4, 8), ['s', 'w', 's', 's']);
  assert.equal(d.slots[8], null);
  assert.equal(f.banner(), undefined);
});
test('overnight away interval includes both dates and disappears when both are covered', async () => {
  const a = day('2026-10-31'),
    b = day('2026-11-01'),
    f = fixture('2026-10-31T23:00:00-04:00', [a, b]);
  await f.away('2026-11-01T03:00:00-05:00');
  assert.ok(f.banner());
  b.slots.fill('s', 0, 6);
  f.refresh();
  assert.ok(f.banner(), 'previous evening is still unlogged');
  a.slots.fill('s', 46, 48);
  f.refresh();
  assert.equal(f.banner(), undefined);
});
test('the fixed 48-cell tracker counts the repeated DST hour once', async () => {
  const d = day('2026-11-01'),
    f = fixture('2026-11-01T00:00:00-04:00', [d]);
  await f.away('2026-11-01T03:00:00-05:00');
  await f.click('s');
  assert.equal(d.slots.filter(Boolean).length, 6);
  assert.equal(d.slots[6], null);
});
test('spring DST absence skips nonexistent local half-hours', async () => {
  const d = day('2026-03-08'),
    f = fixture('2026-03-08T00:00:00-05:00', [d]);
  await f.away('2026-03-08T04:00:00-04:00');
  await f.click('s');
  assert.equal(d.slots.filter(Boolean).length, 6);
  assert.equal(d.slots[4], null);
  assert.equal(d.slots[5], null);
});
test('an absence ending inside the repeated hour keeps all fully covered clock cells', async () => {
  const d = day('2026-11-01'),
    f = fixture('2026-11-01T01:00:00-04:00', [d]);
  await f.away('2026-11-01T01:30:00-05:00');
  await f.click('s');
  assert.equal(d.slots[2], 's');
  assert.equal(d.slots[3], 's');
  assert.equal(d.slots.filter(Boolean).length, 2);
});
test('partial occurrences on either side of fallback do not invent a complete clock cell', async () => {
  const d = day('2026-11-01'),
    f = fixture('2026-11-01T01:45:00-04:00', [d]);
  await f.away('2026-11-01T01:15:00-05:00');
  assert.equal(f.banner(), undefined);
  assert.equal(d.slots.filter(Boolean).length, 0);
});
test('no complete half-hour does not invent a cell to fill', async () => {
  const d = day('2026-11-02'),
    f = fixture('2026-11-02T03:20:00-05:00', [d]);
  await f.away('2026-11-02T03:51:00-05:00');
  assert.equal(f.banner(), undefined);
});
test('turning idle detection off dismisses an outstanding prompt', async () => {
  const d = day('2026-11-02'),
    f = fixture('2026-11-02T02:00:00-05:00', [d]);
  await f.away('2026-11-02T04:00:00-05:00');
  assert.ok(f.banner());
  f.state.preferences.beta.idle = false;
  f.refresh();
  assert.equal(f.banner(), undefined);
});
test('Choose selects a contiguous empty run without including filled cells or another date', async () => {
  const a = day('2026-11-02'),
    b = day('2026-11-03'),
    f = fixture('2026-11-02T23:00:00-05:00', [a, b]);
  await f.away('2026-11-03T01:00:00-05:00');
  a.slots[47] = 'w';
  b.slots[0] = 'X';
  await f.click('pick');
  assert.deepEqual([...f.context.selection], ['2026-11-02|46']);
  assert.equal(a.slots[46], null);
  assert.equal(b.slots[1], null);
  assert.ok(f.banner(), 'notification remains until chosen cells are actually filled');
});
test('dismissing an away prompt leaves cells unchanged', async () => {
  const d = day('2026-11-02'),
    f = fixture('2026-11-02T02:00:00-05:00', [d]);
  await f.away('2026-11-02T04:00:00-05:00');
  await f.click('x');
  assert.equal(f.banner(), undefined);
  assert.equal(d.slots.filter(Boolean).length, 0);
});
test('the actual application edit path immediately dismisses a covered away interval', async () => {
  const d = day('2026-11-02'),
    f = fixture('2026-11-02T02:00:00-05:00', [d]);
  await f.away('2026-11-02T04:00:00-05:00');
  assert.ok(f.banner());
  f.installEditPath();
  const changes = f.context.performEdit({
    label: 'Assign sleep',
    affectedKeys: [4, 5, 6, 7].map(i => `${d.date}|${i}`),
    apply(items) {
      for (const { day, index } of items) day.slots[index] = 's';
    },
  });
  assert.equal(changes.length, 4);
  assert.equal(f.banner(), undefined);
});
