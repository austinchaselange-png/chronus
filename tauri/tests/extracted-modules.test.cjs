'use strict';
// Unit tests for logic moved out of app.js (audit 2026-11-14, #1 part 3): the edit engine,
// the cell clipboard and the type-a-code popup's matching. Each is loaded with require().
const test = require('node:test');
const assert = require('node:assert/strict');
const EditEngine = require('../ui/edit-engine.js');
const CellClipboard = require('../ui/cell-clipboard.js');
const QuickEntry = require('../ui/quick-entry.js');

const day = date => ({
  date,
  slots: Array(48).fill(null),
  secondarySlots: Array(48).fill(null),
  notes: Array(48).fill(null),
  planned: Array(48).fill(false),
});

function engine(days, categories) {
  const synced = [],
    commits = [];
  let rolledBack = 0;
  const state = { days, categories };
  const env = {
    dayByDate: date => state.days.find(d => d.date === date),
    isKnown: code => state.categories.some(c => c.code === code),
    validSecondary: (primary, secondary) => primary !== null && primary !== secondary,
    ensureSecondarySlots: d => (d.secondarySlots ||= Array(48).fill(null)),
    syncCell: (d, i) => synced.push(`${d.date}|${i}`),
    getCategories: () => state.categories,
    setCategories: list => {
      state.categories = list;
    },
    commit: result => commits.push(result),
    onRollback: () => rolledBack++,
  };
  return { state, env, synced, commits, rolledBack: () => rolledBack };
}

const CATS = [
  { code: 'w', name: 'Work', active: true },
  { code: 'r', name: 'Reading', active: true },
];

test('an edit reports only cells that changed and repaints only those', () => {
  const d = day('2026-11-14');
  d.slots[3] = 'w';
  const e = engine([d], CATS);
  const changes = EditEngine.perform(e.env, {
    affectedKeys: ['2026-11-14|2', '2026-11-14|3', '2026-11-14|3', '2026-11-30|1'],
    apply: items => items.forEach(({ day, index }) => (day.slots[index] = 'w')),
  });
  assert.deepEqual(
    changes.map(c => [c.key, c.before.slot, c.after.slot]),
    [['2026-11-14|2', null, 'w']],
  );
  assert.deepEqual(e.synced, ['2026-11-14|2']);
  assert.equal(e.commits.length, 1);
  assert.equal(e.commits[0].categoriesChanged, false);
});

test('an unknown activity code rolls every cell back and rethrows', () => {
  const d = day('2026-11-14');
  d.slots[0] = 'r';
  d.notes[0] = 'kept';
  const e = engine([d], CATS);
  assert.throws(
    () =>
      EditEngine.perform(e.env, {
        affectedKeys: ['2026-11-14|0', '2026-11-14|1'],
        apply: items => {
          items[0].day.notes[0] = 'changed';
          items[1].day.slots[1] = 'zz';
        },
      }),
    /unknown activity code “zz”/,
  );
  assert.equal(d.slots[0], 'r');
  assert.equal(d.notes[0], 'kept');
  assert.equal(d.slots[1], null);
  assert.equal(e.commits.length, 0);
  assert.equal(e.rolledBack(), 1);
});

test('a failure while committing (history or save) also rolls back, categories included', () => {
  const d = day('2026-11-14');
  const e = engine(
    [d],
    CATS.map(c => ({ ...c })),
  );
  e.env.commit = () => {
    throw new Error('disk full');
  };
  assert.throws(
    () =>
      EditEngine.perform(e.env, {
        affectedKeys: ['2026-11-14|5'],
        apply: items => {
          items[0].day.slots[5] = 'w';
          e.state.categories[0].name = 'Renamed';
        },
      }),
    /disk full/,
  );
  assert.equal(d.slots[5], null);
  assert.equal(e.state.categories[0].name, 'Work');
});

test('a secondary activity has to be a valid pair, and notes keep their type', () => {
  const e = engine([day('2026-11-14')], CATS);
  const run = apply => () => EditEngine.perform(e.env, { affectedKeys: ['2026-11-14|0'], apply });
  assert.throws(
    run(([c]) => {
      c.day.slots[0] = 'w';
      c.day.secondarySlots[0] = 'w';
    }),
    /invalid secondary/,
  );
  assert.throws(
    run(([c]) => {
      c.day.notes[0] = 42;
    }),
    /invalid note/,
  );
  assert.doesNotThrow(
    run(([c]) => {
      c.day.slots[0] = 'w';
      c.day.secondarySlots[0] = 'r';
    }),
  );
});

test('cell extras are only created when a value is set, and undefined leaves them alone', () => {
  const d = day('2026-11-14');
  EditEngine.setCellExtras(d, 0, null, null);
  assert.equal(d.plan, undefined);
  assert.equal(d.projects, undefined);
  EditEngine.setCellExtras(d, 2, 'w', undefined);
  assert.equal(d.plan[2], 'w');
  assert.equal(d.projects, undefined);
  assert.deepEqual(EditEngine.cellState(d, 2), {
    slot: null,
    secondarySlot: null,
    note: null,
    planned: false,
    plan: 'w',
    project: null,
    with: null,
  });
});

const known = { knownCodes: ['w', 'r'], isKnown: code => code === 'w' || code === 'r' };

test('clipboard: encode then decode returns the same cells', () => {
  const value = {
    width: 2,
    height: 1,
    rows: [
      [
        { slot: 'w', secondarySlot: 'r', note: 'n', planned: false },
        { slot: null, secondarySlot: null, note: null, planned: true },
      ],
    ],
    categories: [],
  };
  assert.deepEqual(CellClipboard.decode(CellClipboard.encode(value), known), value);
});

test('clipboard: hostile or malformed text is refused, not half-applied', () => {
  const enc = obj => CellClipboard.PREFIX + JSON.stringify(obj);
  const samples = [
    enc({ rows: [] }),
    enc({ rows: [[{ slot: 'nope' }]] }),
    enc({ rows: [[{ slot: { toString: 1 } }]] }),
    enc({ rows: [[{ slot: 'w', note: 5 }]] }),
    enc({ rows: [Array(49).fill(null)] }),
    enc({ rows: [[null]], categories: [{ code: 'q', color: 'red' }] }),
    enc({ rows: [[null]], categories: [{ code: 'q' }, { code: ' q ' }] }),
    CellClipboard.PREFIX + '{not json',
    'single word',
    '',
  ];
  for (const text of samples) assert.equal(CellClipboard.decode(text, known), null, text);
});

test('clipboard: pasted activities become valid codes, and V1 text ignores secondaries', () => {
  const pasted = CellClipboard.decode(
    CellClipboard.PREFIX +
      JSON.stringify({ rows: [[{ slot: 'q' }]], categories: [{ code: ' q ', name: 'Quilting', color: '#AABBCC' }] }),
    known,
  );
  assert.equal(pasted.rows[0][0].slot, 'q');
  assert.deepEqual(pasted.categories[0], {
    code: 'q',
    name: 'Quilting',
    group: 'Other',
    color: '#AABBCC',
    textColor: '#ffffff',
    active: true,
    notes: '',
  });
  const legacy = CellClipboard.decode(
    CellClipboard.LEGACY_PREFIX + JSON.stringify({ rows: [[{ slot: 'w', secondarySlot: 'r' }]] }),
    known,
  );
  assert.equal(legacy.rows[0][0].secondarySlot, null);
});

test('clipboard: spreadsheet text maps known codes and blanks unknown ones', () => {
  const grid = CellClipboard.decode('w\tr\tzz\nr', known);
  assert.equal(grid.width, 3);
  assert.equal(grid.height, 2);
  assert.deepEqual(
    grid.rows[0].map(c => c.slot),
    ['w', 'r', null],
  );
});

const PICK = [
  { code: 'w', name: 'Work', active: true },
  { code: 'wo', name: 'Workout', active: true },
  { code: 'r', name: 'Reading', active: true },
  { code: 'X', name: 'Excluded', active: true },
  { code: 'old', name: 'Old work', active: false },
];

test('quick entry: exact code first, then name matches; X and inactive never offered', () => {
  assert.deepEqual(
    QuickEntry.matches(PICK, 'w').map(c => c.code),
    ['w', 'wo'],
  );
  assert.deepEqual(
    QuickEntry.matches(PICK, 'work').map(c => c.code),
    ['w', 'wo'],
  );
  assert.deepEqual(QuickEntry.matches(PICK, 'x'), []);
  assert.deepEqual(QuickEntry.matches(PICK, '  '), []);
});

test('quick entry: "s+r" splits into primary and secondary, and the primary resolves', () => {
  assert.deepEqual(QuickEntry.parts('wo+r'), { first: 'wo', second: 'r' });
  assert.deepEqual(QuickEntry.parts('w'), { first: 'w', second: null });
  assert.equal(QuickEntry.primary(PICK, 'WO+r').code, 'wo');
  assert.equal(QuickEntry.primary(PICK, 'read').code, 'r');
  assert.equal(QuickEntry.primary(PICK, 'zzz'), null);
});

test('quick entry: a supplied ranker replaces the built-in order', () => {
  const rank = items => [...items].reverse();
  assert.equal(QuickEntry.matches(PICK, 'w', rank)[0].code, 'r');
});
