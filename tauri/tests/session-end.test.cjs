'use strict';
// F-02: when Windows signs out or shuts down, Rust emits app:prepare-close with
// { sessionEnding: true }. The page must save without dialogs and answer with
// app_close_ready { saved, sessionEnding: true } so Rust does not close the window or
// show the "could not finish saving" box with nobody there to answer it.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ui = path.join(__dirname, '../ui');
const { read, functionSource, callSource } = require('./source.cjs');

function loadBridge() {
  const listeners = {},
    invoked = [];
  const noop = () => {};
  const element = new Proxy(
    {},
    {
      get: (_, key) =>
        key === 'style'
          ? {}
          : key === 'classList'
            ? { add: noop, remove: noop, toggle: noop, contains: () => false }
            : noop,
    },
  );
  const window = {
    __TAURI__: {
      core: {
        invoke: async (command, args) => {
          invoked.push({ command, args });
          return null;
        },
      },
      event: {
        listen: async (name, fn) => {
          listeners[name] = fn;
          return noop;
        },
      },
      window: { getCurrentWindow: () => new Proxy({}, { get: () => async () => null }) },
    },
    addEventListener: noop,
    matchMedia: () => ({ matches: false, addEventListener: noop }),
  };
  const document = {
    addEventListener: noop,
    querySelector: () => null,
    querySelectorAll: () => [],
    documentElement: element,
    body: element,
    createElement: () => element,
  };
  const context = {
    window,
    document,
    navigator: { platform: 'Win32', userAgent: 'Windows' },
    console,
    setTimeout,
    clearTimeout,
    Promise,
  };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(ui, 'desktop-bridge.js'), 'utf8'), context);
  return { desktop: window.desktop, listeners, invoked };
}

test('the bridge passes the session-end request through to the page', async () => {
  const { desktop, listeners, invoked } = loadBridge();
  let received = 'not called';
  desktop.onPrepareClose(request => {
    received = request;
  });
  listeners['app:prepare-close']({ payload: { sessionEnding: true } });
  assert.deepEqual({ ...received }, { sessionEnding: true });
  listeners['app:prepare-close']({ payload: null });
  assert.equal(received, null, 'an ordinary Quit carries no payload');
  await desktop.completeClose({ saved: true, sessionEnding: true });
  assert.deepEqual(JSON.parse(JSON.stringify(invoked.at(-1))), {
    command: 'app_close_ready',
    args: { result: { saved: true, sessionEnding: true } },
  });
});

test('the page answers a session end by saving, without dialogs or freezing input', () => {
  const app = fs.readFileSync(path.join(ui, 'app.js'), 'utf8');
  const handler = callSource(app, 'Storage.onPrepareClose(');
  assert.match(handler, /request\?\.sessionEnding\)\s*\{?\s*await saveBeforeSessionEnd\(\)/);
  const body = functionSource(app, 'saveBeforeSessionEnd');
  assert.match(body, /saveNow\(/);
  assert.match(body, /completeClose\(\{ saved, sessionEnding: true \}\)/);
  assert.doesNotMatch(body, /showDialog|confirmLeaveSettings|inert = true|closingInProgress = true/);
});

test('Rust handles session end and other exits through the same handshake', () => {
  const lib = fs.readFileSync(path.join(__dirname, '../src-tauri/src/lib.rs'), 'utf8');
  const session = fs.readFileSync(path.join(__dirname, '../src-tauri/src/session_end.rs'), 'utf8');
  assert.match(lib, /RunEvent::ExitRequested/);
  assert.match(lib, /session_end::install\(/);
  assert.match(session, /WM_QUERYENDSESSION/);
  assert.match(session, /WM_ENDSESSION/);
  assert.match(session, /"app:prepare-close"/);
});

// The close as the page really runs it: app.js's saveBeforeSessionEnd and pushBeforeQuit,
// with sync-extras.js's folder push registered on it, on a fake clock.
// `drive` and `folder` say how long each push takes in ms (null: that sync is off;
// Infinity: the push never finishes).
async function sessionEnd({ saveMs = 0, drive = null, folder = null, quit = false }) {
  let now = 0;
  const timers = [];
  const after = ms => new Promise(resolve => (Number.isFinite(ms) ? timers.push({ at: now + ms, resolve }) : null));
  let answeredAt = null;
  const saveMetadata = [],
    traces = [];
  const context = {
    Date: { now: () => now },
    setTimeout: (fn, ms) => timers.push({ at: now + ms, resolve: fn }),
    Promise,
    document: { querySelectorAll: () => [] },
    commitActiveNote() {},
    flushNoteDraft: async () => {},
    setSaveState() {},
    saveNow: (_, metadata) => {
      saveMetadata.push(metadata);
      return after(saveMs).then(() => true);
    },
    Drive: { sync: () => after(drive) },
    driveStatus: drive === null ? { connected: false } : { connected: true, autoSync: true },
    beta: () => folder !== null,
    status: { folder: 'G:/My Drive/Chronus', conflict: false },
    run: () => after(folder),
    Storage: {
      completeClose: async () => {
        answeredAt = now;
      },
      trace: message => traces.push(message),
    },
  };
  vm.createContext(context);
  const app = read('app.js');
  vm.runInContext(
    [
      'const beforeQuitPushes = [];',
      functionSource(app, 'addBeforeQuitPush'),
      functionSource(app, 'pushBeforeQuit'),
      functionSource(app, 'saveBeforeSessionEnd'),
      callSource(read('sync-extras.js'), 'addBeforeQuitPush('),
    ].join('\n'),
    context,
  );
  let done = false;
  const started = quit
    ? vm.runInContext('pushBeforeQuit()', context).then(() => (answeredAt = now))
    : vm.runInContext('saveBeforeSessionEnd()', context);
  started.then(() => (done = true));
  for (let guard = 0; guard < 100; guard++) {
    await new Promise(resolve => setImmediate(resolve));
    if (done) break;
    timers.sort((a, b) => a.at - b.at);
    const next = timers.shift();
    if (!next) break;
    now = next.at;
    next.resolve();
  }
  return quit ? answeredAt : { answeredAt, saveMetadata, traces };
}

// Windows waits 4.5 s (SESSION_END_WAIT in session_end.rs), counted from a moment slightly
// after the page was asked.
const WINDOWS_WAIT_MS = 4500;

test('at session end the page only saves, then answers: no pushes (C-01)', async () => {
  // The 2026-11-30 shutdown: folder sync on, the push failing fast, still no answer in 4.5 s.
  for (const pushes of [{}, { folder: Infinity }, { drive: Infinity, folder: Infinity }, { drive: 300, folder: 300 }]) {
    const { answeredAt } = await sessionEnd(pushes);
    assert.ok(
      answeredAt === 0 && answeredAt < WINDOWS_WAIT_MS,
      `answered right after the save: ${JSON.stringify(pushes)}`,
    );
  }
  // The save itself is never cut short.
  assert.equal((await sessionEnd({ saveMs: 4000, folder: 300 })).answeredAt, 4000);
});

test('the session-end save is marked for Rust and every step is logged (C-01)', async () => {
  const { saveMetadata, traces } = await sessionEnd({ saveMs: 120, folder: 300 });
  assert.deepEqual(JSON.parse(JSON.stringify(saveMetadata)), [{ sessionEnd: true }]);
  assert.deepEqual(traces, ['session end: asked after 0 ms', 'session end: saved after 120 ms']);
  const store = fs.readFileSync(path.join(__dirname, '../src-tauri/src/commands/store.rs'), 'utf8');
  assert.ok(store.includes('session_end::final_save_done(app)'), 'Rust takes the final save as the answer');
  assert.match(store, /!session_end && comparison/, 'and never asks a question then');
});

test('Quit gives both pushes one 8 s budget, not 8 s each', async () => {
  assert.equal(await sessionEnd({ quit: true, drive: Infinity, folder: Infinity }), 8000);
  assert.equal(await sessionEnd({ quit: true, drive: 2000, folder: Infinity }), 8000);
  assert.equal(await sessionEnd({ quit: true, drive: 2000, folder: 1000 }), 3000);
});
