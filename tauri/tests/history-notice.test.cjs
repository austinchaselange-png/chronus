'use strict';
// Audit 2026-11-14, #17: when older days can't be loaded, pages that add them up say so.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const HistoryNotice = require('../ui/history-notice.js');
const { functionSource } = require('./source.cjs');

test('the notice shows only after the retry failed, only while days are missing, never on the Timeline', () => {
  const at = (failed, historyFrom, view) => HistoryNotice.shouldShow({ failed, historyFrom, view });
  assert.equal(at(true, '2026-10-01', 'dashboard'), true);
  assert.equal(at(true, '2026-10-01', 'analysis'), true);
  assert.equal(at(false, '2026-10-01', 'dashboard'), false);
  assert.equal(at(true, null, 'dashboard'), false);
  assert.equal(at(true, '2026-10-01', 'tracker'), false);
});

test('the notice is plain text with a Try again button', () => {
  const made = [];
  const doc = {
    createElement(tag) {
      const el = {
        tag,
        children: [],
        attrs: {},
        listeners: {},
        setAttribute(k, v) {
          this.attrs[k] = v;
        },
        append(...kids) {
          this.children.push(...kids);
        },
        addEventListener(type, fn) {
          this.listeners[type] = fn;
        },
      };
      made.push(el);
      return el;
    },
  };
  let retried = 0;
  const notice = HistoryNotice.build(doc, '2026-10-01', () => retried++);
  assert.equal(notice.attrs.role, 'status');
  const [text, button] = notice.children;
  assert.match(text.textContent, /Older days couldn’t be loaded/);
  assert.match(text.textContent, /2026/);
  assert.equal(button.textContent, 'Try again');
  button.listeners.click();
  assert.equal(retried, 1);
  assert.equal(button.disabled, true);
  assert.ok(made.every(el => !('innerHTML' in el)));
});

test('app.js retries once, then shows the notice, and clears it after a successful load', () => {
  const app = fs.readFileSync(path.join(__dirname, '../ui/app.js'), 'utf8');
  const load = functionSource(app, 'loadOlderHistory');
  assert.match(load, /historyLoadFailed = historyRetried = false/);
  assert.match(load, /catch \(error\)[\s\S]*historyLoadFailedOnce\(\)/);
  const once = functionSource(app, 'historyLoadFailedOnce');
  assert.match(once, /setTimeout\(\(\) => loadOlderHistory\(\), HistoryNotice\.RETRY_MS\)/);
  assert.match(once, /historyLoadFailed = true;\s*showHistoryNotice\(\)/);
  assert.match(app, /onRendered\(showHistoryNotice\)/);
});
