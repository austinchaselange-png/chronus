'use strict';
// F-01: a save that fails is tried again by itself, with backoff, until it lands.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const SaveRetry = require('../ui/save-retry.js');

// A fake clock: timers run only when the test advances time.
function clock() {
  let now = 0,
    next = 1;
  const timers = new Map();
  return {
    setTimer: (fn, ms) => {
      const id = next++;
      timers.set(id, { at: now + ms, fn });
      return id;
    },
    clearTimer: id => timers.delete(id),
    async advance(ms) {
      const until = now + ms;
      for (;;) {
        const due = [...timers.entries()].filter(([, t]) => t.at <= until).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        timers.delete(due[0]);
        now = due[1].at;
        await due[1].fn();
      }
      now = until;
    },
    pending: () => [...timers.values()].map(t => t.at - now),
  };
}

// Mirrors app.js persistPendingSave: one save call, then failed() or succeeded().
function harness(failures) {
  const c = clock();
  const page = { pending: true, onDisk: false, calls: [], toasts: 0 };
  let remaining = failures;
  const retry = SaveRetry.create({
    isPending: () => page.pending,
    onFirstFailure: () => {
      page.toasts += 1;
    },
    setTimer: c.setTimer,
    clearTimer: c.clearTimer,
    retry: async () => persist(),
  });
  async function persist() {
    page.calls.push(c);
    if (remaining > 0) {
      remaining -= 1;
      retry.failed();
      return false;
    }
    page.onDisk = true;
    page.pending = false;
    retry.succeeded();
    return true;
  }
  return { c, page, retry, persist };
}

test('a save that is rejected twice then accepted lands without a further edit', async () => {
  const { c, page, persist } = harness(2);
  await persist(); // the edit's own save: fails
  assert.equal(page.onDisk, false);
  assert.equal(page.toasts, 1);
  assert.deepEqual(c.pending(), [2000]);
  await c.advance(2000); // first retry: fails
  assert.equal(page.onDisk, false);
  assert.deepEqual(c.pending(), [5000]);
  await c.advance(5000); // second retry: succeeds
  assert.equal(page.onDisk, true);
  assert.equal(page.pending, false);
  assert.equal(page.calls.length, 3);
  assert.deepEqual(c.pending(), []);
  assert.equal(page.toasts, 1, 'one toast per run of failures, not one per attempt');
});

test('backoff is 2 s, 5 s, 15 s, then every 30 s', async () => {
  const { c, persist } = harness(100);
  await persist();
  const seen = [];
  for (let i = 0; i < 6; i++) {
    const [d] = c.pending();
    seen.push(d);
    await c.advance(d);
  }
  assert.deepEqual(seen, [2000, 5000, 15000, 30000, 30000, 30000]);
});

test('no retry runs once the edit is saved some other way', async () => {
  const { c, page, persist } = harness(1);
  await persist();
  page.pending = false; // e.g. the next edit's save carried it
  await c.advance(60000);
  assert.equal(page.calls.length, 1);
});

test('after a success the next failure starts from 2 s and toasts again', async () => {
  const { c, page, retry, persist } = harness(1);
  await persist();
  await c.advance(2000);
  assert.equal(page.onDisk, true);
  page.pending = true;
  retry.failed();
  assert.deepEqual(c.pending(), [2000]);
  assert.equal(page.toasts, 2);
});

test('app.js wires the retry into the save path and the page loads the module first', () => {
  const ui = path.join(__dirname, '../ui');
  const app = fs.readFileSync(path.join(ui, 'app.js'), 'utf8');
  const html = fs.readFileSync(path.join(ui, 'index.html'), 'utf8');
  assert.ok(html.indexOf('save-retry.js') > 0 && html.indexOf('save-retry.js') < html.indexOf('src="app.js"'));
  const persist = app.slice(app.indexOf('async function persistPendingSave'), app.indexOf('async function saveNow'));
  assert.match(persist, /saveRetry\.failed\(\)/);
  assert.match(persist, /saveRetry\.succeeded\(\)/);
});
