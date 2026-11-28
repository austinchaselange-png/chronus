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
const { read, functionSource, callSource, blockSource } = require('./source.cjs');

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

// The close pushes as the page really runs them: app.js's saveBeforeSessionEnd and
// flushDriveBeforeClose, with sync-extras.js's folder-sync wrapper on top, on a fake clock.
// `drive` and `folder` say how long each push takes in ms (null: that sync is off;
// Infinity: the push never finishes).
async function sessionEnd({ saveMs = 0, drive = null, folder = null, quit = false }) {
  let now = 0;
  const timers = [];
  const after = ms => new Promise(resolve => (Number.isFinite(ms) ? timers.push({ at: now + ms, resolve }) : null));
  let answeredAt = null;
  const context = {
    Date: { now: () => now },
    setTimeout: (fn, ms) => timers.push({ at: now + ms, resolve: fn }),
    Promise,
    document: { querySelectorAll: () => [] },
    commitActiveNote() {},
    setSaveState() {},
    saveNow: () => after(saveMs).then(() => true),
    Drive: { sync: () => after(drive) },
    driveStatus: drive === null ? { connected: false } : { connected: true, autoSync: true },
    beta: () => folder !== null,
    status: { folder: 'G:/My Drive/Chronus', conflict: false },
    run: () => after(folder),
    Storage: {
      completeClose: async () => {
        answeredAt = now;
      },
    },
  };
  vm.createContext(context);
  const app = read('app.js');
  vm.runInContext(
    [
      functionSource(app, 'flushDriveBeforeClose'),
      functionSource(app, 'saveBeforeSessionEnd'),
      blockSource(read('sync-extras.js'), "if (typeof flushDriveBeforeClose === 'function') {"),
    ].join('\n'),
    context,
  );
  let done = false;
  const started = quit
    ? vm.runInContext('flushDriveBeforeClose()', context).then(() => (answeredAt = now))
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
  return answeredAt;
}

// Windows waits 4.5 s (SESSION_END_WAIT in session_end.rs), counted from a moment slightly
// after the page was asked.
const WINDOWS_WAIT_MS = 4500;

test('with folder sync on, the page answers a session end before Windows stops waiting (B-01)', async () => {
  assert.ok((await sessionEnd({ folder: Infinity })) < WINDOWS_WAIT_MS, 'a folder push that hangs');
  assert.ok((await sessionEnd({ drive: Infinity, folder: Infinity })) < WINDOWS_WAIT_MS, 'Drive and folder both hang');
  assert.ok((await sessionEnd({ saveMs: 1500, folder: Infinity })) < WINDOWS_WAIT_MS, 'a slow save leaves less time');
});

test('a quick folder push still runs at session end, and the save is never cut short', async () => {
  assert.equal(await sessionEnd({ folder: 300 }), 300);
  assert.equal(await sessionEnd({ drive: 500, folder: 300 }), 800);
  // A save slower than the whole budget is waited for; only the pushes are skipped.
  assert.equal(await sessionEnd({ saveMs: 4000, folder: 300 }), 4000);
});

test('Quit gives both pushes one 8 s budget, not 8 s each', async () => {
  assert.equal(await sessionEnd({ quit: true, drive: Infinity, folder: Infinity }), 8000);
  assert.equal(await sessionEnd({ quit: true, drive: 2000, folder: Infinity }), 8000);
  assert.equal(await sessionEnd({ quit: true, drive: 2000, folder: 1000 }), 3000);
});
