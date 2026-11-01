'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Core = require('../ui/core.js');

test('distributable starter contains activity definitions without personal history', () => {
  const starter = JSON.parse(fs.readFileSync(path.join(__dirname, '../ui/data/initial-data.json'), 'utf8'));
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
