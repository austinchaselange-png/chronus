'use strict';
// Chronus 1.1.2: the page's side of the 2026-11-24 audit fixes.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = file => fs.readFileSync(path.join(__dirname, '../ui', file), 'utf8');

// desktop-bridge.js with a fake Tauri: invoke('clipboard_read') waits until the test
// resolves it, so a copy can happen while a read is in flight.
function loadBridge() {
  let system = 'older text';
  const reads = [];
  const invoke = (command, args) => {
    if (command === 'clipboard_read') return new Promise(resolve => reads.push(() => resolve(system)));
    if (command === 'clipboard_write') {
      system = args.text;
      return Promise.resolve(true);
    }
    return Promise.resolve(null);
  };
  const noop = () => {};
  const window = {
    __TAURI__: {
      core: { invoke },
      event: { listen: async () => noop },
      window: { getCurrentWindow: () => ({ startDragging: async () => {} }) },
    },
    addEventListener: noop,
  };
  const document = {
    documentElement: { dataset: {} },
    readyState: 'loading',
    addEventListener: noop,
  };
  const context = { window, document, navigator: { platform: 'Win32' }, console, setTimeout, TextEncoder };
  vm.runInNewContext(read('desktop-bridge.js'), context);
  const flush = () => new Promise(resolve => setImmediate(resolve));
  return { desktop: window.desktop, reads, flush };
}

test('a copy made while a paste is reading keeps what was copied (A-08)', async () => {
  const { desktop, reads, flush } = loadBridge();
  const firstPaste = desktop.clipboardRefresh();
  await flush();
  assert.equal(reads.length, 1, 'the paste is reading the clipboard');
  desktop.clipboardWriteText('just copied');
  // The read that began before the copy finishes now, with the clipboard from before it.
  reads.shift()();
  await firstPaste;
  assert.equal(desktop.clipboardReadText(), 'just copied');
  // The next paste reads afresh, behind the copy.
  const secondPaste = desktop.clipboardRefresh();
  await flush();
  assert.equal(reads.length, 1, 'a new read, not the one from before the copy');
  reads.shift()();
  await secondPaste;
  assert.equal(desktop.clipboardReadText(), 'just copied');
});

test('pastes close together share one clipboard read', async () => {
  const { desktop, reads, flush } = loadBridge();
  const a = desktop.clipboardRefresh(),
    b = desktop.clipboardRefresh();
  assert.equal(a, b);
  await flush();
  assert.equal(reads.length, 1);
  reads.shift()();
  await a;
  assert.equal(desktop.clipboardReadText(), 'older text');
});

test('Edit > Paste Cells reads the clipboard first, like Ctrl+V (A-07)', () => {
  const line = read('titlebar.js')
    .split('\n')
    .find(l => l.includes("label: 'Paste Cells'"));
  assert.match(line, /call\('pasteFromSystem'\)/);
});

test('calendar blocks give screen readers the plain title (A-10)', () => {
  const source = read('timeline-events.js');
  const line = source.split('\n').find(l => l.includes("setAttribute('aria-label'"));
  assert.match(line, /\$\{e\.title\}/);
  assert.doesNotMatch(line, /esc\(/);
});
