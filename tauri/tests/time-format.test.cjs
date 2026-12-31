'use strict';
// 1.2: Settings › General › Time format, 12-hour, 24-hour or as Windows has it.
const test = require('node:test');
const assert = require('node:assert/strict');
const Core = require('../ui/core.js');

test('times read the same way everywhere, in the chosen format', t => {
  t.after(() => Core.setTimeFormat('system'));
  Core.setTimeFormat('24');
  assert.equal(Core.uses24h(), true);
  assert.deepEqual(
    [0, 30, 870, 1439, 1440].map(m => Core.clockText(m)),
    ['00:00', '00:30', '14:30', '23:59', '00:00'],
  );
  assert.equal(Core.clockText(870, { short: true }), '14:30');
  assert.equal(Core.hourCycle().hour12, false);
  Core.setTimeFormat('12');
  assert.deepEqual(
    [0, 720, 870].map(m => Core.clockText(m)),
    ['12:00 AM', '12:00 PM', '2:30 PM'],
  );
  assert.equal(Core.clockText(870, { short: true }), '2:30p');
  assert.match(Core.timeText(new Date(2026, 0, 1, 14, 5)), /^2:05\sPM$/);
});

test('the preference is kept and applied when a tracker loads', t => {
  t.after(() => Core.setTimeFormat('system'));
  const s = Core.normalize({ schemaVersion: 7, categories: [], days: [], preferences: { timeFormat: '24' } });
  assert.equal(s.preferences.timeFormat, '24');
  assert.equal(Core.clockText(870), '14:30');
  const odd = Core.normalize({ schemaVersion: 7, categories: [], days: [], preferences: { timeFormat: 'military' } });
  assert.equal(odd.preferences.timeFormat, 'system');
});
