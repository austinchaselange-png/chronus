'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Core = require('../ui/core.js');
const FirstRun = require('../ui/first-run.js');

const starter = JSON.parse(fs.readFileSync(path.join(__dirname, '../ui/data/initial-data.json'), 'utf8'));

test('distributable starter contains activity definitions without personal history', () => {
  assert.deepEqual(Object.keys(starter).sort(), ['categories', 'days', 'preferences', 'schemaVersion', 'year']);
  assert.deepEqual(starter.days, []);
  assert.deepEqual(starter.preferences, {});
  assert.ok(starter.categories.length > 0);
  assert.ok(starter.categories.every(c => !c.notes));
  const normalized = Core.normalize(starter);
  assert.equal(normalized.schemaVersion, 7);
  assert.equal(normalized.days.length, 0);
  assert.equal(normalized.categories.length, starter.categories.length);
});

test('the starter is a small neutral set: about 10 activities in 5 groups plus "Not tracked" (F-12)', () => {
  const tracked = starter.categories.filter(c => c.code !== 'X');
  assert.ok(tracked.length >= 8 && tracked.length <= 12, `${tracked.length} activities`);
  assert.equal(new Set(tracked.map(c => c.group)).size, 5);
  const x = starter.categories.find(c => c.code === 'X');
  assert.ok(x, 'keeps the X "Not tracked" code');
  assert.equal(x.name, 'Not tracked');
  assert.equal(new Set(starter.categories.map(c => c.code)).size, starter.categories.length, 'codes are unique');
  for (const c of starter.categories) assert.match(c.color, /^#[0-9A-Fa-f]{6}$/);
});

test("the starter carries none of the owner's personal activities", () => {
  const text = fs.readFileSync(path.join(__dirname, '../ui/data/initial-data.json'), 'utf8').toLowerCase();
  for (const personal of [
    'court',
    'legal',
    'therapy',
    'doctor',
    'politic',
    'election',
    'golf',
    'chipping',
    'wasted',
    'gaming',
    'academic',
    '🏌',
    't/d',
    '9p',
  ]) {
    assert.ok(!text.includes(personal), `starter mentions "${personal}"`);
  }
});

test('the first-run card shows only for a brand-new tracker, and only until dismissed', () => {
  assert.equal(FirstRun.shouldShow({ storedTrackerFound: false, preferences: {} }), true);
  assert.equal(FirstRun.shouldShow({ storedTrackerFound: false, preferences: { welcomeDismissed: true } }), false);
  assert.equal(
    FirstRun.shouldShow({ storedTrackerFound: true, preferences: {} }),
    false,
    'an existing tracker never sees it',
  );
  assert.equal(FirstRun.shouldShow({ storedTrackerFound: true, preferences: undefined }), false);
  // The dismissal survives normalisation, so it is still set after the next launch.
  assert.equal(
    Core.normalize({ ...starter, preferences: { welcomeDismissed: true } }).preferences.welcomeDismissed,
    true,
  );
});

test('the card explains cells, logging, where data lives and export, and shows the path as text', () => {
  const text = FirstRun.LINES.flat().join(' ');
  assert.match(text, /half an hour/);
  assert.match(text, /drag/i);
  assert.match(text, /type an activity/);
  assert.match(text, /click/);
  assert.match(text, /Settings → Data → Export/);
  // A minimal DOM: enough to build, focus and dismiss the sheet.
  let focused = null;
  const make = tag => {
    const el = {
      tag,
      children: [],
      attrs: {},
      listeners: {},
      textContent: '',
      className: '',
      id: '',
      appendChild(c) {
        this.children.push(c);
        c.parent = this;
        return c;
      },
      setAttribute(k, v) {
        this.attrs[k] = v;
      },
      addEventListener(t, f) {
        this.listeners[t] = f;
      },
      focus() {
        focused = this;
      },
      remove() {
        const p = this.parent;
        if (p) p.children = p.children.filter(c => c !== this);
      },
    };
    return el;
  };
  const body = make('body');
  const find = (node, id) => {
    for (const c of node.children || []) {
      if (c.id === id) return c;
      const inner = find(c, id);
      if (inner) return inner;
    }
    return null;
  };
  const keyListeners = new Set();
  const doc = {
    body,
    createElement: make,
    createTextNode: t => ({ tag: '#text', textContent: t }),
    getElementById: id => find(body, id),
    addEventListener: (t, f) => t === 'keydown' && keyListeners.add(f),
    removeEventListener: (t, f) => keyListeners.delete(f),
  };
  const key = k => {
    const event = { key: k, stopped: false, prevented: false };
    event.stopPropagation = () => (event.stopped = true);
    event.preventDefault = () => (event.prevented = true);
    for (const f of [...keyListeners]) f(event);
    return event;
  };
  let dismissed = 0;
  const hostile = 'C:\\Users\\<img src=x onerror=alert(1)>\\AppData\\Roaming\\Chrono\\time-tracker.json';
  const options = {
    dataPath: hostile,
    onDismiss: () => {
      dismissed += 1;
    },
  };
  const card = FirstRun.show(doc, options);
  assert.ok(card);
  assert.equal(card.attrs['aria-modal'], 'true');
  assert.equal(card.parent.className, 'first-run-scrim', 'the card sits on a scrim that dims the page');
  assert.equal(FirstRun.show(doc, { dataPath: hostile }), null, 'never two cards');
  const pathNode = card.children.find(c => c.className === 'first-run-path');
  assert.equal(pathNode.textContent, hostile, 'path set as text, never as markup');
  const button = doc.getElementById('first-run-dismiss');
  assert.equal(focused, button, 'focus starts on Got it');
  assert.ok(key('w').stopped, 'a typed code does not reach the page behind the sheet');
  assert.ok(key('Tab').prevented, 'Tab stays on Got it');
  assert.equal(focused, button);
  button.listeners.click();
  assert.equal(dismissed, 1);
  assert.equal(doc.getElementById('first-run-card'), null);
  assert.equal(keyListeners.size, 0, 'the keyboard handler goes with the sheet');

  // Esc closes it too, and counts as dismissing it.
  FirstRun.show(doc, options);
  assert.ok(key('Escape').prevented);
  assert.equal(dismissed, 2);
  assert.equal(doc.getElementById('first-run-card'), null);
  assert.equal(body.children.length, 0);
});

test('app.js shows the card only when no tracker was loaded, and saves the dismissal', () => {
  const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');
  assert.match(app, /const storedTrackerFound = Boolean\(payload\)/);
  assert.match(app, /showFirstRunCard\(storedTrackerFound\)/);
  const fn = app.slice(
    app.indexOf('async function showFirstRunCard'),
    app.indexOf('boot();', app.indexOf('async function showFirstRunCard')),
  );
  assert.match(fn, /welcomeDismissed = true;\s*save\(/);
});
