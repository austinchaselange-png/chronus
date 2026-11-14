'use strict';
// Exercise the shipped startup/preference handler with a fake desktop command.
// No Windows hotkey, application profile, timer or network is touched.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '../ui/quick-log.js'), 'utf8');

function fixture({ ready = false, enabled, collision = false, desktop = true } = {}) {
  const listeners = new Map(),
    calls = [],
    toasts = [];
  const element = () => ({
    style: { setProperty() {}, removeProperty() {} },
    classList: { add() {}, remove() {} },
    setAttribute() {},
    addEventListener() {},
  });
  const sandbox = {
    state: ready
      ? { preferences: { ...(enabled === undefined ? {} : { quickLogHotkey: enabled }) }, days: [], categories: [] }
      : undefined,
    document: {
      createElement: element,
      querySelector() {
        return null;
      },
      getElementById() {
        return null;
      },
      addEventListener() {},
    },
    localStorage: {
      getItem() {
        return null;
      },
      setItem() {},
      removeItem() {},
    },
    setInterval() {},
    setTimeout() {},
    toast(message) {
      toasts.push(message);
    },
    window: {
      addEventListener(name, handler) {
        const list = listeners.get(name) || [];
        list.push(handler);
        listeners.set(name, list);
      },
      ...(desktop
        ? {
            __TAURI__: {
              event: {
                listen() {
                  return Promise.resolve(() => {});
                },
              },
              core: {
                async invoke(command, args) {
                  calls.push({ command, enabled: args.enabled });
                  if (args.enabled && collision)
                    throw new Error('Ctrl+Alt+L is in use by another app (HotKeyAlreadyRegistered).');
                  return args.enabled;
                },
              },
            },
          }
        : {}),
    },
  };
  const context = vm.createContext(sandbox);
  vm.runInContext(source, context, { filename: 'quick-log.js' });
  return {
    context,
    calls,
    toasts,
    async flush() {
      await Promise.resolve();
      await Promise.resolve();
    },
    async ready() {
      context.state = {
        preferences: { ...(enabled === undefined ? {} : { quickLogHotkey: enabled }) },
        days: [],
        categories: [],
      };
      await Promise.all((listeners.get('chrono:ready') || []).map(handler => handler()));
    },
    setCollision(value) {
      collision = value;
    },
    async preference(value) {
      context.state.preferences.quickLogHotkey = value;
      await context.window.ChronoQuickLog.syncHotkey();
    },
  };
}

test('startup waits for loaded preferences and honors disabled global shortcut', async () => {
  const f = fixture({ enabled: false });
  assert.equal(f.calls.length, 0);
  await f.ready();
  assert.deepEqual(f.calls, [{ command: 'set_quick_log_hotkey', enabled: false }]);
  assert.deepEqual(f.toasts, []);
});

test('default enabled preference registers after ready', async () => {
  const f = fixture();
  await f.ready();
  assert.deepEqual(f.calls, [{ command: 'set_quick_log_hotkey', enabled: true }]);
});

test('a shortcut collision warns without rejecting startup and permits a later retry', async () => {
  const f = fixture({ collision: true });
  await assert.doesNotReject(f.ready());
  assert.equal(f.toasts.length, 1);
  assert.match(f.toasts[0], /in use by another app/);
  assert.equal(typeof f.context.window.ChronoQuickLog.open, 'function');
  f.setCollision(false);
  await assert.doesNotReject(f.context.window.ChronoQuickLog.syncHotkey());
  assert.equal(f.calls.length, 2);
  assert.equal(f.toasts.length, 1);
});

test('a script loaded after ready still applies an enabled preference', async () => {
  const f = fixture({ ready: true });
  await f.flush();
  assert.deepEqual(f.calls, [{ command: 'set_quick_log_hotkey', enabled: true }]);
});

test('a script loaded after ready honors disabled preference even when another app owns the key', async () => {
  const f = fixture({ ready: true, enabled: false, collision: true });
  await f.flush();
  assert.deepEqual(f.calls, [{ command: 'set_quick_log_hotkey', enabled: false }]);
  assert.equal(f.toasts.length, 0);
});

test('settings changes release and re-enable the shortcut after startup', async () => {
  const f = fixture({ enabled: true });
  await f.ready();
  await f.preference(false);
  await f.preference(true);
  assert.deepEqual(
    f.calls.map(call => call.enabled),
    [true, false, true],
  );
});

test('browser startup does not attempt a desktop hotkey command', async () => {
  const f = fixture({ desktop: false, ready: true });
  await f.flush();
  await f.ready();
  assert.deepEqual(f.calls, []);
  assert.deepEqual(f.toasts, []);
});
