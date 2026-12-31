'use strict';
// Fixes from the 2026-12-03 audit (E-02 to E-04; E-01 is in day-gaps.test.cjs, E-05 and E-06
// in Rust).
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { read, functionSource } = require('./source.cjs');
const Power = require('../ui/power.js');
const PhoneInbox = require('../ui/phone-inbox.js');

const app = read('app.js');

// app.js's unsaved reports and note-draft writes, run on a fake clock.
function noteDraftPage({ notes = {}, draft = null, saved = true } = {}) {
  const timers = new Map();
  let nextTimer = 1;
  const calls = [],
    toasts = [],
    session = new Map();
  const days = new Map();
  for (const [key, note] of Object.entries(notes)) {
    const [date, index] = key.split('|');
    if (!days.has(date)) days.set(date, { date, notes: Array(48).fill(null) });
    days.get(date).notes[Number(index)] = note;
  }
  const context = {
    Promise,
    Date,
    Number,
    String,
    Array,
    Map,
    Boolean,
    setTimeout: fn => {
      const id = nextTimer++;
      timers.set(id, fn);
      return id;
    },
    clearTimeout: id => timers.delete(id),
    Storage: {
      reportUnsaved: async unsaved => calls.push(['unsaved', unsaved]),
      keepNoteDraft: async value => calls.push(['draft', value && JSON.parse(JSON.stringify(value))]),
      loadNoteDraft: async () => draft,
      historyFrom: () => null,
    },
    Core: { SLOT_COUNT: 48 },
    dayByDate: date => days.get(date),
    editChanges: (keys, mutate) => {
      const items = keys.map(key => ({ day: days.get(key.split('|')[0]), index: Number(key.split('|')[1]) }));
      mutate(items);
      return items;
    },
    syncCell() {},
    save: () => calls.push(['save']),
    saveNow: async () => saved,
    toast: message => toasts.push(message),
    sessionStorage: { setItem: (key, value) => session.set(key, value) },
    historyLoad: null,
    loadOlderHistory: async () => true,
  };
  vm.createContext(context);
  vm.runInContext(
    [
      'let savePending = false, saveTimer = null, reportedUnsaved = false, unsavedReports = Promise.resolve();',
      'let noteDraftOf = null, noteDraftTimer = null, noteDraftWrites = 0, noteDraftOnDisk = false, noteDraftQueue = Promise.resolve();',
      ...[
        'reportUnsaved',
        'writeNoteDraft',
        'keepNoteDraftSoon',
        'flushNoteDraft',
        'dropNoteDraft',
        'restoreNoteDraft',
      ].map(name => functionSource(app, name)),
      'globalThis.page = { reportUnsaved, keepNoteDraftSoon, flushNoteDraft, dropNoteDraft, restoreNoteDraft,',
      '  setDraft: fn => (noteDraftOf = fn), pending: v => ((savePending = v), reportUnsaved()) };',
    ].join('\n'),
    context,
  );
  const settle = () => new Promise(resolve => setImmediate(resolve));
  const fire = async () => {
    for (const [id, fn] of [...timers]) {
      timers.delete(id);
      fn();
    }
    await settle();
    await settle();
  };
  return { page: context.page, calls, toasts, session, days, fire, settle };
}

test('E-02: the page says when it has something unsaved, in order, and only when that changes', async () => {
  const { page, calls, settle } = noteDraftPage();
  page.pending(true);
  page.pending(true);
  page.pending(false);
  page.pending(true);
  await settle();
  assert.deepEqual(calls, [
    ['unsaved', true],
    ['unsaved', false],
    ['unsaved', true],
  ]);
});

test('E-02: an open note is written to disk after a pause in typing, and removed when it closes', async () => {
  const { page, calls, fire, settle } = noteDraftPage();
  const draft = { version: 1, sections: [{ keys: ['2026-12-03|20'], value: 'Call with Sam', before: [null] }] };
  page.setDraft(() => draft);
  page.keepNoteDraftSoon();
  await settle();
  assert.deepEqual(calls, [['unsaved', true]], 'typed, not yet on disk: unsaved');
  await fire();
  assert.deepEqual(calls.slice(1), [
    ['draft', draft],
    ['unsaved', false],
  ]);
  // Saved into the tracker or discarded: the draft goes.
  page.dropNoteDraft();
  await settle();
  await settle();
  // Unsaved while the removal is under way; saved again only once it's done.
  const after = calls.slice(3);
  assert.deepEqual(
    after.filter(c => c[0] === 'draft'),
    [['draft', null]],
  );
  assert.deepEqual(
    after.filter(c => c[0] === 'unsaved'),
    [
      ['unsaved', true],
      ['unsaved', false],
    ],
  );
  assert.deepEqual(after.at(-1), ['unsaved', false]);
  // A note opened and closed without typing writes nothing.
  const before = calls.length;
  page.setDraft(() => null);
  page.dropNoteDraft();
  await settle();
  assert.equal(calls.length, before);
});

test('E-02: at a shutdown the draft is written at once, not after the pause', async () => {
  const { page, calls, settle } = noteDraftPage();
  page.setDraft(() => ({ version: 1, sections: [{ keys: ['2026-12-03|1'], value: 'x', before: [null] }] }));
  page.keepNoteDraftSoon();
  await page.flushNoteDraft();
  await settle();
  assert.deepEqual(
    calls.map(c => c[0]),
    ['unsaved', 'draft', 'unsaved'],
  );
});

test('E-02: the next start puts the note in, unless its half-hours changed since', async () => {
  const draft = {
    version: 1,
    sections: [
      {
        keys: ['2026-12-03|20', '2026-12-03|21'],
        value: '  Call with Sam ',
        before: [null, null],
        draftKey: 'chrono-note-draft:block:a',
      },
      { keys: ['2026-12-03|30'], value: 'Gym', before: ['old'], draftKey: 'chrono-note-draft:cell:b' },
    ],
  };
  const { page, calls, toasts, session, days } = noteDraftPage({
    notes: { '2026-12-03|30': 'changed by a sync' },
    draft,
  });
  await page.restoreNoteDraft();
  const day = days.get('2026-12-03');
  assert.deepEqual([day.notes[20], day.notes[21]], ['Call with Sam', 'Call with Sam']);
  assert.equal(day.notes[30], 'changed by a sync', 'not written over');
  assert.equal(session.get('chrono-note-draft:cell:b'), 'Gym', 'it waits in the note editor instead');
  assert.deepEqual(
    calls.filter(c => c[0] !== 'unsaved'),
    [['save'], ['draft', null]],
  );
  assert.match(toasts[0], /waiting/);
});

test('E-02: a draft that could not be saved stays on disk for the next start', async () => {
  const draft = { version: 1, sections: [{ keys: ['2026-12-03|20'], value: 'Call', before: [null] }] };
  const { page, calls } = noteDraftPage({ notes: { '2026-12-03|0': null }, draft, saved: false });
  await page.restoreNoteDraft();
  assert.ok(!calls.some(c => c[0] === 'draft'), 'not removed');
});

test('E-02: the page’s Storage passes the reports and drafts through to the desktop bridge', async () => {
  // storage.js lists what the page can call. Missing there, the calls were quietly skipped:
  // the e2e shutdown test found Rust never told of an unsaved edit.
  const received = [];
  const desktop = {
    reportUnsaved: async unsaved => received.push(['page_unsaved', unsaved]),
    keepNoteDraft: async draft => received.push(['note_draft_keep', draft]),
    loadNoteDraft: async () => ({ sections: [] }),
  };
  const window = { desktop };
  vm.runInNewContext(read('storage.js'), { window });
  const Storage = window.TimeTrackerStorage;
  await Storage.reportUnsaved(true);
  await Storage.keepNoteDraft(null);
  assert.deepEqual(await Storage.loadNoteDraft(), { sections: [] });
  assert.deepEqual(received, [
    ['page_unsaved', true],
    ['note_draft_keep', null],
  ]);
  // And the bridge sends them to the commands Rust registers.
  const bridge = read('desktop-bridge.js');
  for (const command of ['page_unsaved', 'note_draft_keep', 'note_draft_load']) {
    assert.match(bridge, new RegExp(`call\\('${command}'`));
    assert.match(read('../src-tauri/src/lib.rs'), new RegExp(`commands::app::${command},`));
  }
});

test('E-02: the shutdown save keeps an open note as a draft instead of taking it in', () => {
  const body = functionSource(app, 'saveBeforeSessionEnd');
  assert.match(body, /await flushNoteDraft\(\)/);
  assert.doesNotMatch(body, /commitActiveNote/);
  assert.match(functionSource(app, 'closeNoteEditor'), /dropNoteDraft\(\)/);
  assert.match(functionSource(app, 'openNoteEditor'), /keepNoteDraftSoon\(\)/);
  assert.match(functionSource(app, 'save'), /reportUnsaved\(\)/);
  assert.match(functionSource(app, 'persistPendingSave'), /finally \{\s*reportUnsaved\(\);/);
});

test('E-03: a phone line is removed only when every day it names is in the tracker', () => {
  const line = (text, ...dates) => ({
    line: text,
    entries: [{ cells: dates.map(date => ({ date, index: 20 })) }],
    errors: [],
  });
  const items = [
    line('2-4pm study', '2026-12-03'),
    line('2025-01-02 9-5 work', '2025-01-02'),
    line('sleep 11-7', '2026-12-02', '2026-12-03'),
    { line: 'gibberish', entries: [], errors: ['Add a time'] },
  ];
  const has = date => date >= '2026-01-01';
  assert.deepEqual(
    PhoneInbox.loggedInFull(items, has).map(item => item.line),
    ['2-4pm study', 'sleep 11-7'],
  );
});

test('E-04: PC sleep is offered only for a stretch that takes in the early morning', () => {
  const at = (day, hour, minute = 0) => new Date(2026, 11, day, hour, minute);
  assert.equal(Power.overnight(at(3, 9), at(3, 13)), false, 'quit at 9 AM, opened at 1 PM');
  assert.equal(Power.overnight(at(3, 6), at(3, 13)), false, 'from 6 AM: one hour before 7');
  assert.equal(Power.overnight(at(2, 23), at(3, 7)), true, 'a night');
  assert.equal(Power.overnight(at(3, 2), at(3, 10)), true, 'a late night');
  assert.equal(Power.overnight(at(3, 4, 30), at(3, 12, 30)), true, 'a very late night: 2.5 h before 7');
  assert.equal(Power.overnight(at(3, 5, 30), at(3, 12)), false, '1.5 h before 7');
  assert.match(read('power.js'), /'Chronus was closed'/);
});
