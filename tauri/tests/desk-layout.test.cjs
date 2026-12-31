'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = readFileSync(join(__dirname, '../ui/desk-layout.js'), 'utf8');

function openDesk(localStorage, elements = {}) {
  const root = { dataset: {} };
  const window = new EventTarget();
  const document = { documentElement: root, getElementById: id => elements[id] ?? null };
  vm.runInNewContext(source, { window, document, localStorage, Event });
  return { desk: window.ChronoDesk, window };
}

function localPreferences(initial = []) {
  const values = new Map(initial);
  return { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
}

test('Signature is expanded on first open without rewriting an older tracker preference', () => {
  const tracker = '{"preferences":{"compactNav":true,"layoutProfile":"compact"}}';
  const storage = localPreferences([['time-tracker-state', tracker]]);
  const checkbox = { checked: false };
  const { desk } = openDesk(storage, { 'compact-nav': checkbox });
  assert.equal(desk.layout, '23');
  assert.equal(desk.compactSidebar, false);
  desk.setCompactSidebar(true);
  assert.equal(checkbox.checked, true);
  desk.set('31');
  const reopened = openDesk(storage).desk;
  assert.equal(reopened.layout, '31');
  assert.equal(reopened.compactSidebar, true);
  reopened.set('23');
  assert.equal(reopened.compactSidebar, true);
  assert.equal(storage.getItem('time-tracker-state'), tracker);
});

test('switching layouts preserves both scroll positions and updates the Settings control', () => {
  const storage = localPreferences();
  const select = { value: '23' };
  const scroll = (left, top) => ({
    scrollLeft: left,
    scrollTop: top,
    scrollTo(left, top) {
      this.scrollLeft = left;
      this.scrollTop = top;
    },
  });
  const app = scroll(0, 280);
  const grid = scroll(90, 150);
  const { desk, window } = openDesk(storage, { 'desk-layout': select, app, 'tracker-scroll': grid });
  let changes = 0;
  window.addEventListener('chrono:desk-layout', () => {
    changes++;
    assert.equal(desk.layout, '31');
    app.scrollTo(0, 0);
    grid.scrollTo(0, 0);
  });
  desk.set('31');
  desk.set('31');
  desk.set('invalid');
  assert.equal(changes, 1);
  assert.equal(select.value, '31');
  assert.deepEqual([app.scrollLeft, app.scrollTop, grid.scrollLeft, grid.scrollTop], [0, 280, 90, 150]);
});

test('a blocked device store leaves both controls usable for the current session', () => {
  const unavailable = () => {
    throw new Error('device storage is unavailable');
  };
  const { desk } = openDesk({ getItem: unavailable, setItem: unavailable });
  assert.equal(desk.layout, '23');
  desk.set('31');
  desk.setCompactSidebar(true);
  assert.equal(desk.layout, '31');
  assert.equal(desk.compactSidebar, true);
});
