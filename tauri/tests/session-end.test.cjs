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
  const handler = app.slice(app.indexOf('Storage.onPrepareClose('), app.indexOf('if (preparingToClose) return;'));
  assert.match(handler, /request\?\.sessionEnding\)\s*\{?\s*await saveBeforeSessionEnd\(\)/);
  const body = app.slice(
    app.indexOf('async function saveBeforeSessionEnd'),
    app.indexOf('async function reloadAfterDrivePull'),
  );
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
