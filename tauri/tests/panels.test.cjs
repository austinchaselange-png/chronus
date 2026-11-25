'use strict';
// F-14: the Things and MacroTrack panels are off for a new tracker, kept on for a tracker
// that existed before this setting, and cannot be opened while switched off.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const Panels = require('../ui/panels.js');

const ui = path.join(__dirname, '../ui');

test('a new tracker starts with both panels off and the focus timer on', () => {
  const prefs = {};
  assert.deepEqual(Panels.resolveDefaults(prefs, false), { things: false, macrotrack: false, focus: true });
  assert.equal(Panels.enabled(prefs, 'things'), false);
  assert.equal(Panels.enabled(prefs, 'focus'), true);
});

test('an existing tracker without the setting keeps both panels and the focus timer on', () => {
  const prefs = { accent: '#000000' };
  assert.deepEqual(Panels.resolveDefaults(prefs, true), { things: true, macrotrack: true, focus: true });
});

test('a choice already made is kept either way', () => {
  assert.deepEqual(
    Panels.resolveDefaults({ optionalPanels: { things: false, macrotrack: true, focus: false } }, true),
    { things: false, macrotrack: true, focus: false },
  );
  assert.deepEqual(Panels.resolveDefaults({ optionalPanels: { things: true } }, false), {
    things: true,
    macrotrack: false,
    focus: true,
  });
});

test('apply() marks a switched-off focus timer without clicking anything', () => {
  const clicks = [];
  const body = { classList: classList() };
  const doc = { body, getElementById: id => ({ click: () => clicks.push(id) }) };
  const context = { state: { preferences: { optionalPanels: { things: true, macrotrack: true, focus: false } } } };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(ui, 'panels.js'), 'utf8'), context);
  context.ChronoPanels.apply(doc);
  assert.equal(body.classList.contains('focus-off'), true);
  assert.equal(body.classList.contains('things-off'), false);
  assert.deepEqual(clicks, []);
  context.state.preferences.optionalPanels.focus = true;
  context.ChronoPanels.apply(doc);
  assert.equal(body.classList.contains('focus-off'), false);
});

function classList() {
  const set = new Set();
  return {
    add: c => set.add(c),
    remove: c => set.delete(c),
    contains: c => set.has(c),
    toggle: (c, on) => {
      if (on === undefined ? !set.has(c) : on) set.add(c);
      else set.delete(c);
    },
  };
}

test('apply() hides switched-off panels and closes one that is open', () => {
  const clicks = [];
  const body = { classList: classList() };
  body.classList.add('things-open');
  const doc = {
    body,
    getElementById: id => ({
      click: () => {
        clicks.push(id);
        body.classList.remove('things-open');
      },
    }),
  };
  const context = {
    module: undefined,
    self: undefined,
    state: { preferences: { optionalPanels: { things: false, macrotrack: true } } },
  };
  vm.createContext(context);
  context.self = context;
  vm.runInContext(fs.readFileSync(path.join(ui, 'panels.js'), 'utf8'), context);
  context.ChronoPanels.apply(doc);
  assert.deepEqual(clicks, ['toggle-things']);
  assert.equal(body.classList.contains('things-off'), true);
  assert.equal(body.classList.contains('macro-off'), false);
});

test('the panels refuse to open while switched off and wait for the tracker before opening', () => {
  for (const [file, name] of [
    ['things-panel.js', 'things'],
    ['macrotrack-panel.js', 'macrotrack'],
  ]) {
    const src = fs.readFileSync(path.join(ui, file), 'utf8');
    assert.match(src, new RegExp(`isOn\\('${name}'\\)`), file);
    assert.match(src, /if \(open && !panelOn\(\)\) return;/, file);
    assert.match(src, /open: false,/, `${file} no longer opens before the tracker is loaded`);
    assert.doesNotMatch(src, /\n {2}if \(S\.open\) setOpen\(true\);/, file);
  }
  const css = fs
    .readdirSync(path.join(ui, 'styles'))
    .filter(f => f.endsWith('.css'))
    .map(f => fs.readFileSync(path.join(ui, 'styles', f), 'utf8'))
    .join('\n');
  assert.match(css, /body\.things-off #toggle-things/);
  assert.match(css, /body\.macro-off #toggle-macro/);
  const settings = fs.readFileSync(path.join(ui, 'settings-view.js'), 'utf8');
  assert.match(settings, /data-panel-switch="things"/);
  assert.match(settings, /data-panel-switch="macrotrack"/);
  const html = fs.readFileSync(path.join(ui, 'index.html'), 'utf8');
  assert.ok(html.indexOf('panels.js') < html.indexOf('things-panel.js'));
});

test('the choice survives loading the tracker again (normalize keeps it)', () => {
  const Core = require('../ui/core.js');
  const loaded = Core.normalize({
    schemaVersion: 7,
    year: 2026,
    categories: [{ code: 'W', name: 'Work', group: 'Work', color: '#123456' }],
    days: [],
    preferences: { optionalPanels: { things: false, macrotrack: false } },
  });
  assert.deepEqual({ ...loaded.preferences.optionalPanels }, { things: false, macrotrack: false });
  assert.deepEqual(
    Panels.resolveDefaults(loaded.preferences, true),
    { things: false, macrotrack: false, focus: true },
    'an existing tracker that chose "off" stays off',
  );
});
