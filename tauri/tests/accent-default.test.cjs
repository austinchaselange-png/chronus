'use strict';
// Audit #5 (2026-11-14): new trackers start on Blue, so primary buttons don't look disabled.
// A tracker that already has an accent keeps it, Graphite included.
const test = require('node:test');
const assert = require('node:assert/strict');
const Core = require('../ui/core.js');

const tracker = preferences => ({ schemaVersion: 7, year: 2026, categories: [], days: [], preferences });

test('a new tracker gets Blue', () => {
  assert.equal(Core.normalize(tracker({})).preferences.accent, '#0a84ff');
});

test('an existing Graphite accent stays Graphite', () => {
  assert.equal(Core.normalize(tracker({ accent: '#8e8e93' })).preferences.accent, '#8e8e93');
});

test('a chosen accent is kept', () => {
  assert.equal(Core.normalize(tracker({ accent: '#ff375f' })).preferences.accent, '#ff375f');
});

test('a retired default or an invalid value moves to the current default', () => {
  assert.equal(Core.normalize(tracker({ accent: '#10a37f' })).preferences.accent, '#0a84ff');
  assert.equal(Core.normalize(tracker({ accent: 'blue' })).preferences.accent, '#0a84ff');
});
