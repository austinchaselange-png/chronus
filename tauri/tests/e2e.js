// End-to-end tests for Chrono 2 (Tauri), driven over WebView2's DevTools port.
//
//   node tests/e2e.js <phase> [--exe path] [--data tracker.json]
//
// Phases (each launches Chrono with an isolated CHRONO_TEST_USER_DATA profile):
//   firstrun     a new profile: the welcome card shows, the Things and MacroTrack buttons are
//                hidden, the starter activities are the neutral set; after "Got it" and a
//                relaunch the card does not come back (audit F-12, F-14)
//   sessionend   a pending edit that could not be saved (file locked) is saved when Windows
//                sends WM_QUERYENDSESSION / WM_ENDSESSION, without dialogs (audit F-01, F-02)
//   mouse        real mouse and keyboard input through CDP: type codes into cells,
//                secondary activity, copy/paste, undo/redo, note editor, rail resize;
//                then relaunches and checks that the edits were saved
//   handover     with the one-copy rule on (under the test profile's own identifier), a second
//                Chrono.exe --log / --things reaches the running copy: one receipt per request
//                id, a repeat isn't run twice, ten at once all land; closed, --log starts
//                Chronus in the tray and logs
//   tray         Ctrl+M hides the window to the tray, and the page keeps running there: an
//                edit still rewrites the ChatGPT dot's summary.md
//   snap         resting the pointer on Maximize opens the Windows 11 Snap Layouts flyout,
//                and Esc returns to Chronus (audit 2026-11-14, #3)
//   typing       loads a copy of a real tracker and types into cells while saves run,
//                measuring how long the app's main thread is unavailable
//   crash        focus, Ctrl and right-click never read the system clipboard and Ctrl+V
//                reads it once (H-03); then the workloads that crashed 1.1.0 with
//                STATUS_HEAP_CORRUPTION (overlapping clipboard reads) must all survive (C-01,
//                audit 2026-11-21). [--seconds N] per workload, default 60. Reads the system
//                clipboard; never writes it.
//
// (The old "integration" phase replayed build/integration-runner.js from the retired
// chrono-app folder, which is not in this repository; it was removed. Audit F-10.)
// Never point --data at the live profile; pass a copy.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const phase = args[0] || 'firstrun';
const flag = name => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : null;
};
const exe = flag('--exe') || path.join(root, 'src-tauri', 'target', 'release', 'Chrono.exe');
const Core = require(path.join(root, 'ui', 'core.js'));
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const resultsDir = path.join(root, 'tests', 'results');
fs.mkdirSync(resultsDir, { recursive: true });

function newProfile(name) {
  const dir = path.join(resultsDir, `profile-${name}-${Date.now()}`);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

async function launch(profile, port, extraEnv = {}) {
  const child = spawn(exe, [], {
    env: {
      ...process.env,
      CHRONO_TEST_USER_DATA: profile,
      CHRONO_TEST_WIDTH: '1440',
      CHRONO_TEST_HEIGHT: '900',
      ...extraEnv,
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}`,
    },
    stdio: 'ignore',
  });
  let target = null;
  for (let i = 0; i < 300 && !target; i++) {
    await wait(100);
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      target = list.find(t => t.type === 'page' && /tauri\.localhost/.test(t.url));
    } catch {
      /* not listening yet */
    }
  }
  if (!target) {
    child.kill();
    throw new Error('Chrono did not expose a page over CDP.');
  }
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = reject;
  });
  let id = 0;
  const pending = new Map();
  const listeners = [];
  ws.onmessage = event => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) {
      const { resolve, reject } = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) reject(new Error(message.error.message));
      else resolve(message.result);
    } else if (message.method) listeners.forEach(fn => fn(message));
  };
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const n = ++id;
      pending.set(n, { resolve, reject });
      ws.send(JSON.stringify({ id: n, method, params }));
    });
  const consoleErrors = [];
  listeners.push(message => {
    if (message.method === 'Runtime.exceptionThrown')
      consoleErrors.push(
        message.params.exceptionDetails?.exception?.description || message.params.exceptionDetails?.text,
      );
    if (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error')
      consoleErrors.push(message.params.args.map(a => a.value ?? a.description).join(' '));
  });
  await send('Runtime.enable');
  // Like Electron's executeJavaScript(code, true): a returned promise is awaited too.
  const run = async code => {
    let response = await send('Runtime.evaluate', {
      expression: code,
      awaitPromise: true,
      returnByValue: false,
      replMode: true,
      userGesture: true,
    });
    if (response.exceptionDetails)
      throw new Error(response.exceptionDetails.exception?.description || response.exceptionDetails.text);
    if (response.result.subtype === 'promise') {
      response = await send('Runtime.awaitPromise', { promiseObjectId: response.result.objectId, returnByValue: true });
      if (response.exceptionDetails)
        throw new Error(response.exceptionDetails.exception?.description || response.exceptionDetails.text);
      return response.result.value;
    }
    if (response.result.objectId) {
      const value = await send('Runtime.callFunctionOn', {
        objectId: response.result.objectId,
        functionDeclaration: 'function () { return this; }',
        returnByValue: true,
      });
      return value.result.value;
    }
    return response.result.value;
  };
  for (let i = 0; i < 100; i++) {
    if (
      await run(
        `typeof state !== 'undefined' && Boolean(state?.days) && Boolean(document.querySelector('#app').children.length)`,
      ).catch(() => false)
    )
      break;
    await wait(100);
  }
  await wait(700); // as 1.4.6's runner: let the first render settle
  const exited = new Promise(resolve => child.once('exit', code => resolve(code)));
  const stop = async () => {
    try {
      ws.close();
    } catch {}
    if (child.exitCode === null) child.kill();
    await exited;
  };
  const on = fn => listeners.push(fn);
  return { child, send, run, stop, exited, consoleErrors, pid: child.pid, on };
}

function writeFixture(profile, payload) {
  fs.writeFileSync(path.join(profile, 'time-tracker.json'), JSON.stringify(payload));
}

// ---------- first run: welcome card and optional panels ----------
async function firstrun() {
  const profile = newProfile('firstrun');
  const errors = [];
  const look = `(() => { const shown = id => { const el = document.getElementById(id); return !!el && getComputedStyle(el).display !== 'none'; }; return { card: !!document.querySelector('#first-run-card'), cardText: document.querySelector('#first-run-card')?.innerText || null, things: shown('toggle-things'), macro: shown('toggle-macro'), calendar: shown('toggle-calendar'), panels: state.preferences.optionalPanels, codes: state.categories.map(c => c.code), groups: [...new Set(state.categories.filter(c => c.code !== 'X').map(c => c.group))] }; })()`;
  let app = await launch(profile, 9335);
  await wait(800);
  const first = await app.run(look);
  if (!first.card) errors.push('the welcome card did not show on a new profile');
  if (!/half an hour/.test(first.cardText || '') || !/Export/.test(first.cardText || ''))
    errors.push('the welcome card text is incomplete');
  if (first.things || first.macro) errors.push('Things or MacroTrack button visible on a new profile');
  if (!first.calendar) errors.push('the Calendar button should stay');
  if (first.codes.length > 12 || first.groups.length !== 5)
    errors.push(`starter set is not the neutral one: ${first.codes.join(',')}`);
  // Audit 2026-11-14, #8: with no saved placement the window fits the work area, centred.
  // The page sees the visible frame, which sits inside the window's invisible resize border
  // (8 px at the sides and bottom, 1 px at the top), so centring is checked to within 8 px.
  const place = await app.run(
    `({ x: screenX, y: screenY, w: outerWidth, h: outerHeight, ax: screen.availLeft, ay: screen.availTop, aw: screen.availWidth, ah: screen.availHeight })`,
  );
  first.placement = place;
  const inside =
    place.x >= place.ax &&
    place.y >= place.ay &&
    place.x + place.w <= place.ax + place.aw &&
    place.y + place.h <= place.ay + place.ah;
  const centred =
    Math.abs(place.x - place.ax - (place.aw - place.w) / 2) <= 8 &&
    Math.abs(place.y - place.ay - (place.ah - place.h) / 2) <= 8;
  if (!inside || !centred)
    errors.push(`first window not inside and centred in the work area: ${JSON.stringify(place)}`);
  await app.run(`document.querySelector('.first-run-dismiss').click(); true`);
  for (let i = 0; i < 40 && !fs.existsSync(path.join(profile, 'time-tracker.json')); i++) await wait(250);
  await wait(1000);
  const saved = JSON.parse(fs.readFileSync(path.join(profile, 'time-tracker.json'), 'utf8'));
  if (saved.preferences?.welcomeDismissed !== true) errors.push('dismissing the card was not saved');
  errors.push(...app.consoleErrors.filter(Boolean));
  await app.run(`window.desktop.windowControl('quit'); true`).catch(() => {});
  await Promise.race([app.exited, wait(10000)]);
  await app.stop();
  app = await launch(profile, 9336);
  await wait(800);
  const second = await app.run(look);
  if (second.card) errors.push('the welcome card came back after it was dismissed');
  if (second.things || second.macro) errors.push('panels switched themselves on after a relaunch');
  errors.push(...app.consoleErrors.filter(Boolean));
  await app.stop();
  return { phase: 'firstrun', passed: !errors.length, first, second, errors, profile };
}

// ---------- session end: Windows sign-out saves pending work ----------
function postSessionEnd(pid) {
  // WM_QUERYENDSESSION (0x11) then WM_ENDSESSION (0x16, wParam TRUE), as at sign-out.
  // The process is not ended afterwards, because no session is really ending.
  const script = `
Add-Type -Namespace W -Name U -MemberDefinition '[DllImport("user32.dll")] public static extern System.IntPtr SendMessageW(System.IntPtr h, uint m, System.IntPtr w, System.IntPtr l);'
$h = (Get-Process -Id ${pid}).MainWindowHandle
if ($h -eq [System.IntPtr]::Zero) { throw 'no main window' }
$sw = [Diagnostics.Stopwatch]::StartNew()
$q = [W.U]::SendMessageW($h, 0x11, [IntPtr]::Zero, [IntPtr]::new(0x80000000))
[void][W.U]::SendMessageW($h, 0x16, [IntPtr]1, [IntPtr]::new(0x80000000))
"query=$q ms=$($sw.ElapsedMilliseconds)"`;
  return execFileSync('powershell', ['-NoProfile', '-Command', script]).toString().trim();
}

async function sessionend() {
  const profile = newProfile('sessionend');
  const date = Core.localDateKey();
  const fixture = Core.normalize({
    schemaVersion: 7,
    year: Number(date.slice(0, 4)),
    categories: [{ code: 'a', name: 'Study', group: 'Productive', color: '#1155cc' }],
    days: [{ date, slots: Array(48).fill(null) }],
    preferences: { startView: 'tracker', optionalPanels: { things: false, macrotrack: false } },
  });
  writeFixture(profile, fixture);
  const tracker = path.join(profile, 'time-tracker.json');
  const app = await launch(profile, 9337);
  const errors = [];
  // Hold the tracker open so the edit's own save (and the first retry) fail.
  const locker = spawn(
    'powershell',
    [
      '-NoProfile',
      '-Command',
      `$f=[IO.File]::Open('${tracker.replace(/'/g, "''")}','Open','Read','None'); Write-Output locked; Start-Sleep -Milliseconds 3000; $f.Close()`,
    ],
    { stdio: ['ignore', 'pipe', 'ignore'] },
  );
  await new Promise(resolve => locker.stdout.once('data', resolve));
  await app.run(`(async () => { await selectSlots(localDateKey(), 6, 7); assignSelection('a'); return true; })()`);
  await wait(1200);
  const whileLocked = await app.run(
    `({ text: document.querySelector('#save-state')?.textContent, pending: savePending })`,
  );
  if (!whileLocked.pending) errors.push('the locked save was not pending (test setup)');
  await new Promise(resolve => locker.once('exit', resolve));
  const sent = postSessionEnd(app.pid);
  const onDisk = JSON.parse(fs.readFileSync(tracker, 'utf8')).days.find(d => d.date === date);
  const saved = onDisk?.slots[6] === 'a' && onDisk?.slots[7] === 'a';
  if (!saved) errors.push('the pending edit was not on disk when WM_ENDSESSION returned');
  const log = fs.readFileSync(path.join(profile, 'startup.log'), 'utf8');
  if (!/session end: page saved=true/.test(log)) errors.push('startup.log has no "session end: page saved=true"');
  if (!/windows session ending: page answered/.test(log))
    errors.push('startup.log has no "windows session ending: page answered"');
  const dialog = await app.run(`document.querySelector('#chrono-dialog')?.innerText || null`);
  if (dialog) errors.push(`a dialog was shown: ${dialog}`);
  const usable = await app.run(`!document.body.inert`);
  if (!usable) errors.push('the page stayed frozen after the session end');
  // E-02 (audit 2026-12-03): with nothing unsaved, the page isn't asked and Windows isn't kept
  // waiting. At a real shutdown the page never got to run at all.
  await wait(500);
  if (!(await app.run(`!savePending && !saveTimer`))) errors.push('edits were still unsaved after the session end');
  const clean = postSessionEnd(app.pid);
  const cleanMs = Number(/ms=(\d+)/.exec(clean)?.[1]);
  if (!/nothing unsaved, so the page isn't asked/.test(fs.readFileSync(path.join(profile, 'startup.log'), 'utf8')))
    errors.push('startup.log has no "nothing unsaved, so the page isn\'t asked"');
  if (!(cleanMs < 1000)) errors.push(`a session end with nothing unsaved took ${cleanMs} ms`);
  // A note being typed is on disk a moment after a pause, and goes in at the next start
  // although Chronus was ended without a chance to save it.
  const typed = 'Typed before the power cut';
  await app.run(
    `(async () => { await selectSlots(localDateKey(), 6, 6); openNoteEditor('cell'); const box = document.querySelector('#note-text'); box.value = ${JSON.stringify(typed)}; box.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`,
  );
  await wait(1200);
  const draftFile = path.join(profile, 'note-draft.json');
  if (!fs.existsSync(draftFile)) errors.push('the open note was not written to note-draft.json');
  errors.push(...app.consoleErrors.filter(Boolean));
  await app.stop(); // ended by force: nothing more is saved
  const again = await launch(profile, 9333);
  await wait(2500);
  const restored = JSON.parse(fs.readFileSync(tracker, 'utf8')).days.find(d => d.date === date)?.notes?.[6];
  if (restored !== typed) errors.push(`the note was not put back at the next start (${restored})`);
  if (fs.existsSync(draftFile)) errors.push('note-draft.json was left after the note was put back');
  errors.push(...again.consoleErrors.filter(Boolean));
  await again.stop();
  return {
    phase: 'sessionend',
    passed: !errors.length,
    whileLocked,
    sent,
    saved,
    clean,
    restored,
    log: log.split('\n').filter(l => /session/.test(l)),
    errors,
    profile,
  };
}

// ---------- mouse and keyboard ----------
function mouseFixture() {
  const today = new Date(`${Core.localDateKey()}T12:00:00`);
  const key = offset => {
    const d = new Date(today);
    d.setDate(d.getDate() - offset);
    return Core.localDateKey(d);
  };
  const d1 = key(2),
    d2 = key(1);
  const day = date => ({
    date,
    slots: Array(48).fill(null),
    planned: Array(48).fill(false),
    notes: Array(48).fill(null),
  });
  const first = day(d1);
  first.slots[0] = 'study';
  first.slots[1] = 'study';
  first.planned[1] = true;
  first.notes[1] = 'Synthetic planned note';
  const payload = Core.normalize({
    schemaVersion: 7,
    year: today.getFullYear(),
    categories: [
      { code: 'rest', name: 'Rest', group: 'Life', color: '#b4a7d6' },
      { code: 'study', name: 'Study', group: 'School', color: '#1155cc' },
    ],
    days: [first, day(d2)],
    preferences: { startView: 'tracker' },
  });
  return { payload, d1, d2 };
}

async function mouse() {
  const profile = newProfile('mouse');
  const { payload, d1, d2 } = mouseFixture();
  writeFixture(profile, payload);
  let app = await launch(profile, 9334);
  const { send, run } = app;
  const k = (date, slot) => `${date}|${slot}`;
  const center = async key =>
    run(
      `(() => { const cell=document.querySelector('.slot[data-key="${key}"]'); if(!cell)return null; cell.scrollIntoView({block:'center',inline:'center'}); const r=cell.getBoundingClientRect(); return {x:r.left+r.width/2,y:r.top+r.height/2}; })()`,
    );
  const move = (p, buttons = 0) =>
    send('Input.dispatchMouseEvent', {
      type: 'mouseMoved',
      x: p.x,
      y: p.y,
      ...(buttons ? { button: 'left', buttons } : {}),
    });
  const click = async p => {
    await move(p);
    await send('Input.dispatchMouseEvent', {
      type: 'mousePressed',
      x: p.x,
      y: p.y,
      button: 'left',
      buttons: 1,
      clickCount: 1,
    });
    await send('Input.dispatchMouseEvent', {
      type: 'mouseReleased',
      x: p.x,
      y: p.y,
      button: 'left',
      buttons: 0,
      clickCount: 1,
    });
  };
  const press = async (key, code, vk, modifiers = 0) => {
    await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, code, windowsVirtualKeyCode: vk, modifiers });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk, modifiers });
  };
  const typeChars = async value => {
    for (const c of value) {
      const up = c.toUpperCase();
      await send('Input.dispatchKeyEvent', {
        type: 'keyDown',
        key: c,
        code: `Key${up}`,
        windowsVirtualKeyCode: up.charCodeAt(0),
        text: c,
        unmodifiedText: c,
      });
      await send('Input.dispatchKeyEvent', {
        type: 'keyUp',
        key: c,
        code: `Key${up}`,
        windowsVirtualKeyCode: up.charCodeAt(0),
      });
    }
  };
  const type = async value => {
    await typeChars(value);
    await press('Enter', 'Enter', 13);
  };
  const style = key =>
    run(
      `(c => c ? getComputedStyle(c).getPropertyValue('--cell-color').trim() || null : null)(document.querySelector('.slot[data-key="${key}"]'))`,
    );
  const has = (key, cls) =>
    run(`Boolean(document.querySelector('.slot[data-key="${key}"]')?.classList.contains('${cls}'))`);
  const out = {};

  // Drag-select from a cell to outside the grid, then type while hovering elsewhere.
  const selected = await center(k(d1, 3));
  const outside = await run(`({x:window.innerWidth-8,y:Math.max(80,window.innerHeight/2)})`);
  await move(selected);
  await send('Input.dispatchMouseEvent', {
    type: 'mousePressed',
    x: selected.x,
    y: selected.y,
    button: 'left',
    buttons: 1,
    clickCount: 1,
  });
  await move(outside, 1);
  await send('Input.dispatchMouseEvent', {
    type: 'mouseReleased',
    x: outside.x,
    y: outside.y,
    button: 'left',
    buttons: 0,
    clickCount: 1,
  });
  await move(await center(k(d1, 0)));
  out.selectedAfterExternalRelease = await has(k(d1, 3), 'selected');
  out.hoveredSelectedAfterExternalRelease = await has(k(d1, 0), 'selected');
  await type('rest');
  await press('Tab', 'Tab', 9);
  await type('study');
  // Secondary activity (Alt+S) on a planned, noted cell.
  await click(await center(k(d1, 1)));
  await press('s', 'KeyS', 83, 1);
  await type('rest');
  out.splitSource = await has(k(d1, 1), 'split');
  // Copy (Ctrl+C), paste (Ctrl+V) through the system clipboard path.
  await press('c', 'KeyC', 67, 2);
  await click(await center(k(d1, 5)));
  await press('Control', 'ControlLeft', 17, 2);
  await wait(80);
  await press('v', 'KeyV', 86, 2);
  // Ctrl+V reads the system clipboard first (it is not read in the background).
  await wait(250);
  out.pastedColor = await style(k(d1, 5));
  // The fixture is in the past: only future plans get the preplanned CSS class.
  // Check persisted planning metadata, rather than an intentionally expired tint.
  out.pastedPlanned = await run(`Boolean(state.days.find(d => d.date === '${d1}').planned[5])`);
  out.pastedSplit = await has(k(d1, 5), 'split');
  out.pastedTitle = await run(
    `(c => { c?.dispatchEvent(new PointerEvent('pointerover', { bubbles: true })); return c?.title || ''; })(document.querySelector('.slot[data-key="${k(d1, 5)}"]'))`,
  );
  // Chrono 2.1 shows notes in a hover card, not the tooltip, so check the cell's saved note.
  out.pastedNote = await run(`state.days.find(d => d.date === '${d1}').notes[5] || ''`);
  await press('z', 'KeyZ', 90, 2);
  out.pasteUndoCleared = !(await has(k(d1, 5), 'filled')) && !(await has(k(d1, 5), 'preplanned'));
  await press('z', 'KeyZ', 90, 10);
  out.pasteRedoRestored = await run(`Boolean(state.days.find(d => d.date === '${d1}').planned[5])`);
  // Note editor: Alt+N opens, Ctrl+Enter adds a line, Enter saves.
  await click(await center(k(d2, 1)));
  await press('n', 'KeyN', 78, 1);
  out.noteOpened = await run(`Boolean(document.querySelector('#note-text'))`);
  await press('Enter', 'Enter', 13, 2);
  out.ctrlEnterInsertedNewline = await run(`Boolean(document.querySelector('#note-text')?.value.includes('\\n'))`);
  await typeChars(' continued');
  await press('Enter', 'Enter', 13);
  out.enterClosedNote = await run(`!document.querySelector('#note-sheet')`);
  // Activity rail resize.
  const rail = await run(
    `(() => { const r=document.querySelector('#rail-resizer')?.getBoundingClientRect(); return r ? {x:r.left+r.width/2,y:r.top+r.height/2,w:parseFloat(getComputedStyle(document.body).getPropertyValue('--chrono-rail-width'))} : null; })()`,
  );
  if (rail) {
    await move(rail);
    await send('Input.dispatchMouseEvent', {
      type: 'mousePressed',
      x: rail.x,
      y: rail.y,
      button: 'left',
      buttons: 1,
      clickCount: 1,
    });
    await move({ x: rail.x - 40, y: outside.y }, 1);
    await send('Input.dispatchMouseEvent', {
      type: 'mouseReleased',
      x: rail.x - 40,
      y: outside.y,
      button: 'left',
      buttons: 0,
      clickCount: 1,
    });
    await wait(600);
    out.railWidthChange = Math.abs(
      (await run(`parseFloat(getComputedStyle(document.body).getPropertyValue('--chrono-rail-width'))`)) - rail.w,
    );
  }
  out.selectedColor = await style(k(d1, 3));
  out.tabColor = await style(k(d1, 4));
  out.hoveredColor = await style(k(d1, 0));
  // Quit through the save handshake, as a person would (the close button only hides to the tray).
  await run(`window.desktop.windowControl('quit')`);
  const code = await Promise.race([app.exited, wait(10000).then(() => 'timeout')]);
  out.closedThroughHandshake = code !== 'timeout';
  const errors = [...app.consoleErrors.filter(Boolean)];
  await app.stop();

  // Relaunch: everything above must have reached disk.
  app = await launch(profile, 9335);
  const reload = {
    copiedTitle: await app.run(
      `(c => { c?.dispatchEvent(new PointerEvent('pointerover', { bubbles: true })); return c?.title || ''; })(document.querySelector('.slot[data-key="${k(d1, 5)}"]'))`,
    ),
    copiedNote: await app.run(`state.days.find(d => d.date === '${d1}').notes[5] || ''`),
    copiedPlanned: await app.run(`Boolean(state.days.find(d => d.date === '${d1}').planned[5])`),
    copiedSplit: await app.run(
      `Boolean(document.querySelector('.slot[data-key="${k(d1, 5)}"]')?.classList.contains('split'))`,
    ),
    tabbedColor: await app.run(
      `(c => c ? getComputedStyle(c).getPropertyValue('--cell-color').trim() || null : null)(document.querySelector('.slot[data-key="${k(d1, 4)}"]'))`,
    ),
    note: await app.run(`state.days.find(d=>d.date==='${d2}').notes[1]`),
  };
  errors.push(...app.consoleErrors.filter(Boolean));
  await app.stop();
  const passed =
    out.selectedColor === '#b4a7d6' &&
    out.hoveredColor === '#1155cc' &&
    out.tabColor === '#1155cc' &&
    out.splitSource &&
    out.pastedSplit &&
    out.pastedColor === '#1155cc' &&
    out.pastedPlanned &&
    out.pastedNote.includes('Synthetic planned note') &&
    out.selectedAfterExternalRelease &&
    !out.hoveredSelectedAfterExternalRelease &&
    out.pasteUndoCleared &&
    out.pasteRedoRestored &&
    out.noteOpened &&
    out.ctrlEnterInsertedNewline &&
    out.enterClosedNote &&
    out.railWidthChange >= 35 &&
    out.closedThroughHandshake &&
    reload.copiedNote.includes('Synthetic planned note') &&
    reload.copiedPlanned &&
    reload.copiedSplit &&
    reload.tabbedColor === '#1155cc' &&
    reload.note === 'continued' /* notes are trimmed on save, as in 1.4.6 */ &&
    !errors.length;
  return { phase: 'mouse', passed, out, reload, errors, profile };
}

// ---------- typing latency with a real-sized tracker ----------
async function typing() {
  const data = flag('--data');
  if (!data)
    throw new Error('Pass --data <copy of time-tracker.json> (and optionally --backups <copy of backups folder>).');
  const profile = newProfile('typing');
  fs.copyFileSync(data, path.join(profile, 'time-tracker.json'));
  const backups = flag('--backups');
  if (backups) fs.cpSync(backups, path.join(profile, 'backups'), { recursive: true });
  const app = await launch(profile, 9336);
  const { send, run } = app;
  // A sync command (app_version) runs on the app's main thread: its round trip is
  // how long that thread, which also routes keyboard input, was unavailable.
  await run(`window.__pings=[];window.__slow=[];window.__long=[];window.__saves=[];window.__pingStop=false;
    new PerformanceObserver(list=>{for(const e of list.getEntries())window.__long.push({at:Math.round(e.startTime),ms:Math.round(e.duration)});}).observe({type:'longtask',buffered:true});
    const realSave=window.desktop.save;window.desktop.save=async(...a)=>{const t=performance.now();try{return await realSave(...a);}finally{window.__saves.push({at:Math.round(t),ms:Math.round(performance.now()-t)});}};
    (async()=>{while(!window.__pingStop){const t=performance.now();await window.__TAURI__.core.invoke('app_version');const d=performance.now()-t;window.__pings.push({at:t,ms:d});if(d>50)window.__slow.push({at:Math.round(t),ms:Math.round(d)});await new Promise(r=>setTimeout(r,10));}})();void 0;`);
  const code = await run(`state.categories.find(c=>c.active!==false&&c.code!=='X').code`);
  const keys = await run(
    `[...document.querySelectorAll('.time-grid .slot[data-key]')].slice(-48*3).map(c=>c.dataset.key)`,
  );
  const latencies = [];
  await wait(1500); // let startup settle; startup stalls are reported separately
  await run(`window.__typingStart=performance.now();void 0;`);
  for (let i = 0; i < 60; i++) {
    const key = keys[(i * 7) % keys.length];
    await run(
      `(()=>{const cell=document.querySelector('.slot[data-key="${key}"]');cell.scrollIntoView({block:'center'});const r=cell.getBoundingClientRect();window.__pt={x:r.left+r.width/2,y:r.top+r.height/2};})()`,
    );
    const p = await run('window.__pt');
    await send('Input.dispatchMouseEvent', {
      type: 'mousePressed',
      x: p.x,
      y: p.y,
      button: 'left',
      buttons: 1,
      clickCount: 1,
    });
    await send('Input.dispatchMouseEvent', {
      type: 'mouseReleased',
      x: p.x,
      y: p.y,
      button: 'left',
      buttons: 0,
      clickCount: 1,
    });
    const t = Date.now();
    for (const c of String(code))
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key: c, text: c, unmodifiedText: c });
    await send('Input.dispatchKeyEvent', {
      type: 'rawKeyDown',
      key: 'Enter',
      code: 'Enter',
      windowsVirtualKeyCode: 13,
    });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    await run(`new Promise(r=>requestAnimationFrame(()=>r()))`);
    latencies.push(Date.now() - t);
    // Every few edits, wait past the 5 s retention interval so pruning runs too.
    await wait(i % 15 === 14 ? 5200 : 250);
  }
  await wait(1500);
  const allPings = await run(`window.__pingStop=true;window.__pings`);
  const typingStart = await run('window.__typingStart');
  const startupMax = Math.round(Math.max(0, ...allPings.filter(p => p.at < typingStart).map(p => p.ms)) * 10) / 10;
  const pings = allPings.filter(p => p.at >= typingStart).map(p => p.ms);
  const diagnostics = await run(
    `({slowPings:window.__slow,longTasks:window.__long.filter(t=>t.ms>=50),saves:window.__saves.filter(s=>s.ms>=40)})`,
  );
  const saveState = await run(`document.querySelector('#save-state')?.textContent`);
  const errors = app.consoleErrors.filter(Boolean);
  await app.stop();
  const sorted = [...pings].sort((a, b) => a - b);
  const pct = q => Math.round(sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] * 10) / 10;
  const lat = [...latencies].sort((a, b) => a - b);
  return {
    phase: 'typing',
    edits: latencies.length,
    keystrokeToPaintMs: { median: lat[Math.floor(lat.length / 2)], max: lat.at(-1) },
    mainThreadRoundTripMs: {
      samples: sorted.length,
      median: pct(0.5),
      p99: pct(0.99),
      max: Math.round(sorted.at(-1) * 10) / 10,
    },
    startupMainThreadMaxMs: startupMax,
    finalSaveState: saveState,
    diagnostics,
    errors,
    passed: sorted.at(-1) < 100 && !errors.length,
    profile,
  };
}

// ---------- Snap Layouts from the maximize button ----------
// The window in front: its process and window class (no title, so nothing about other apps
// is recorded).
function foregroundWindow() {
  const script = `
Add-Type -Namespace E2E -Name Fg -MemberDefinition @'
[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern System.IntPtr GetForegroundWindow();
[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(System.IntPtr h, out uint p);
[System.Runtime.InteropServices.DllImport("user32.dll", CharSet = System.Runtime.InteropServices.CharSet.Unicode)] public static extern int GetClassName(System.IntPtr h, System.Text.StringBuilder s, int n);
'@
$h = [E2E.Fg]::GetForegroundWindow(); $id = 0; [void][E2E.Fg]::GetWindowThreadProcessId($h, [ref]$id)
$cls = New-Object System.Text.StringBuilder 256; [void][E2E.Fg]::GetClassName($h, $cls, 256)
@{ pid = [int]$id; proc = (Get-Process -Id $id -ErrorAction SilentlyContinue).ProcessName; cls = $cls.ToString() } | ConvertTo-Json -Compress`;
  return JSON.parse(execFileSync('powershell', ['-NoProfile', '-Command', script]).toString());
}

// Rests a CDP mouse pointer on the maximize button (no real cursor is moved). The page asks
// for the flyout after 450 ms and Rust opens it the way Win+Z does (snap_layouts.rs). The
// flyout is Explorer's XamlExplorerHostIslandWindow, which takes the foreground; Esc closes
// it and Chronus is in front again.
async function snap() {
  const profile = newProfile('snap');
  const app = await launch(profile, 9338);
  const errors = [];
  try {
    await app.run(`document.querySelector('#first-run-dismiss')?.click(); true`);
    await wait(400);
    const rect = await app.run(
      `(() => { const r = document.querySelector('.wc-max').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`,
    );
    // Record what the page does, so a failure says which step didn't happen.
    await app.run(
      `(() => { window.__snap = []; document.querySelector('.wc-max').addEventListener('pointerenter', e => __snap.push('enter:' + e.pointerType)); const call = desktop.windowControl; desktop.windowControl = (...a) => (__snap.push('control:' + a[0]), call(...a)); return true; })()`,
    );
    const before = foregroundWindow();
    if (before.pid !== app.pid) errors.push(`Chronus was not in front (${before.proc} was), so the test can't run.`);
    await app.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: rect.x - 60, y: rect.y });
    await wait(100);
    await app.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: rect.x, y: rect.y });
    await wait(1500);
    const flyout = foregroundWindow();
    const page = await app.run('window.__snap');
    const opened = flyout.proc === 'explorer' && flyout.cls === 'XamlExplorerHostIslandWindow';
    if (!opened) errors.push(`After resting on Maximize, ${flyout.proc} (${flyout.cls}) was in front, not the flyout.`);
    // Esc goes to the window in front: the flyout, if it opened.
    execFileSync('powershell', [
      '-NoProfile',
      '-Command',
      `Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.SendKeys]::SendWait('{ESC}')`,
    ]);
    await wait(500);
    const afterEsc = foregroundWindow();
    if (opened && afterEsc.pid !== app.pid) errors.push('Esc did not return to Chronus.');
    errors.push(...app.consoleErrors);
    return { phase: 'snap', passed: !errors.length, page, flyout, afterEsc, errors, profile };
  } finally {
    await app.stop();
  }
}

// The visible top-level windows of process `pid`, as "class|title".
function visibleWindows(pid) {
  const script = `
Add-Type -Namespace E2E -Name Vis -MemberDefinition @'
public delegate bool EnumProc(System.IntPtr h, System.IntPtr l);
[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, System.IntPtr l);
[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern bool IsWindowVisible(System.IntPtr h);
[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(System.IntPtr h, out uint p);
[System.Runtime.InteropServices.DllImport("user32.dll", CharSet = System.Runtime.InteropServices.CharSet.Unicode)] public static extern int GetClassName(System.IntPtr h, System.Text.StringBuilder s, int n);
[System.Runtime.InteropServices.DllImport("user32.dll", CharSet = System.Runtime.InteropServices.CharSet.Unicode)] public static extern int GetWindowText(System.IntPtr h, System.Text.StringBuilder s, int n);
'@
$out = New-Object System.Collections.ArrayList
[void][E2E.Vis]::EnumWindows({ param($h, $l) $p = 0; [void][E2E.Vis]::GetWindowThreadProcessId($h, [ref]$p); if ($p -eq ${Number(pid)} -and [E2E.Vis]::IsWindowVisible($h)) { $c = New-Object System.Text.StringBuilder 256; $t = New-Object System.Text.StringBuilder 256; [void][E2E.Vis]::GetClassName($h, $c, 256); [void][E2E.Vis]::GetWindowText($h, $t, 256); [void]$out.Add($c.ToString() + '|' + $t.ToString()) }; $true }, [System.IntPtr]::Zero)
$out -join [char]10`;
  return execFileSync('powershell', ['-NoProfile', '-Command', script]).toString().trim().split('\n').filter(Boolean);
}
// Whether Chronus's main window (titled "Chronus") is on screen.
const hasVisibleWindow = pid => visibleWindows(pid).some(w => w.trim().endsWith('|Chronus'));

// ---------- tray: Ctrl+M hides to the tray, and Chronus keeps working there ----------
// For a ChatGPT dot (assistant-link.js): with the window hidden, an edit still rewrites
// summary.md, so the page keeps running in the background.
async function tray() {
  const profile = newProfile('tray');
  const app = await launch(profile, 9339);
  const errors = [];
  const summary = path.join(profile, 'assistant', 'summary.md');
  const mtime = () => (fs.existsSync(summary) ? fs.statSync(summary).mtimeMs : 0);
  try {
    await app.run(`document.querySelector('#first-run-dismiss')?.click(); true`);
    await wait(2500); // summary.md is first written 1.5 s after the page is ready
    if (!hasVisibleWindow(app.pid)) errors.push('The window was not visible before Ctrl+M.');
    const key = { modifiers: 2, key: 'm', code: 'KeyM', windowsVirtualKeyCode: 77 };
    await app.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...key });
    await app.send('Input.dispatchKeyEvent', { type: 'keyUp', ...key });
    await wait(1000);
    const hidden = !hasVisibleWindow(app.pid);
    if (!hidden) errors.push(`Ctrl+M did not hide the window (visible: ${visibleWindows(app.pid).join('; ')}).`);
    if (app.child.exitCode !== null) errors.push('Chronus ended after Ctrl+M.');
    const log = fs.readFileSync(path.join(profile, 'startup.log'), 'utf8');
    if (!/window hidden to the tray \(Ctrl\+M\)/.test(log))
      errors.push('startup.log has no "hidden to the tray" line.');
    const before = mtime();
    if (!before) errors.push('summary.md was not written after start-up.');
    await app.run(
      `(() => { const day = dayByDate(localDateKey()); day.slots[0] = state.categories.find(c => c.code !== 'X').code; save(); return true; })()`,
    );
    let after = before;
    for (let i = 0; i < 50 && after === before; i++) {
      await wait(200);
      after = mtime();
    }
    if (after === before) errors.push('While hidden, an edit did not rewrite summary.md within 10 s.');
    errors.push(...app.consoleErrors);
    return { phase: 'tray', passed: !errors.length, hidden, summaryRewritten: after > before, errors, profile };
  } finally {
    await app.stop();
  }
}

// ---------- handover: a second Chrono.exe --log / --things reaches the running copy ----------
// The path a ChatGPT dot uses (1.2.2). A test profile normally skips the one-copy rule;
// CHRONO_TEST_SINGLE_INSTANCE=1 turns it on under an identifier of the profile's own, so these
// commands can only reach this test copy, never the real Chronus.
async function handover() {
  const profile = newProfile('handover');
  const env = { ...process.env, CHRONO_TEST_USER_DATA: profile, CHRONO_TEST_SINGLE_INSTANCE: '1' };
  const receipts = () => {
    try {
      return fs.readFileSync(path.join(profile, 'assistant', 'receipts.md'), 'utf8');
    } catch {
      return '';
    }
  };
  const lineFor = id =>
    receipts()
      .split('\n')
      .filter(l => l.includes(`[${id}]`));
  const waitFor = async (test, ms = 15000) => {
    for (let t = 0; t < ms; t += 200) {
      if (test()) return true;
      await wait(200);
    }
    return false;
  };
  const send = args => spawn(exe, args, { env, stdio: 'ignore' });
  const sent = child => new Promise(resolve => child.once('exit', resolve));
  const errors = [];
  const results = {};
  let app = await launch(profile, 9340, { CHRONO_TEST_SINGLE_INSTANCE: '1' });
  let fresh = null;
  try {
    await app.run(`document.querySelector('#first-run-dismiss')?.click(); true`);
    const { name, code } = await app.run(
      `(() => { const c = state.categories.find(c => c.active !== false && c.code !== 'X'); return { name: c.name, code: c.code }; })()`,
    );
    // One --log, handed over: logged once, with a receipt that has its id.
    await sent(send(['--log', `9-10am ${name}`, '--id', 'h1']));
    if (!(await waitFor(() => lineFor('h1').length))) errors.push('No receipt for [h1].');
    results.h1 = lineFor('h1');
    if (!/Logged /.test(results.h1[0] || '')) errors.push(`[h1] wasn't logged: ${results.h1[0]}`);
    const cells = await app.run(`dayByDate(localDateKey()).slots.slice(18, 20).join(',')`);
    if (cells !== `${code},${code}`) errors.push(`9-10 AM holds ${cells}, not ${code}.`);
    // The same request again: not run twice, and the new receipt says so.
    await sent(send(['--log', `9-10am ${name}`, '--id', 'h1']));
    await waitFor(() => lineFor('h1').length > 1, 8000);
    results.again = lineFor('h1');
    if (results.again.length !== 2 || !/Sent again, so not run again/.test(results.again[1] || ''))
      errors.push(`Sending [h1] again gave: ${results.again.join(' / ')}`);
    // Ten at once: ten receipts, none lost.
    const burst = Array.from({ length: 10 }, (_, n) =>
      send(['--log', `yesterday ${n + 1}-${n + 2}pm ${name}`, '--id', `b${n}`]),
    );
    await Promise.all(burst.map(sent));
    await waitFor(() => Array.from({ length: 10 }, (_, n) => lineFor(`b${n}`).length).every(Boolean), 20000);
    results.burst = Array.from({ length: 10 }, (_, n) => lineFor(`b${n}`).length);
    if (!results.burst.every(n => n === 1)) errors.push(`Receipts for the ten at once: ${results.burst.join(',')}`);
    // --things with no Things account: a receipt that says why not.
    await sent(send(['--things', 'add Buy milk | when today', '--id', 't1']));
    await waitFor(() => lineFor('t1').length);
    results.things = lineFor('t1');
    if (!/things "add Buy milk \| when today" · Not done/.test(results.things[0] || ''))
      errors.push(`--things gave: ${results.things[0] || 'no receipt'}`);
    // Hostile text goes through as text.
    await sent(send(['--log', `it's 3-4pm ${name} & 100% $HOME \`date\``, '--id', 'q1']));
    await waitFor(() => lineFor('q1').length);
    results.odd = lineFor('q1');
    if (!results.odd.length) errors.push('No receipt for the text with quotes, &, % and $.');
    if (app.child.exitCode !== null) errors.push('The running copy ended.');
    errors.push(...app.consoleErrors);
    await app.stop();
    app = null;
    // Chronus closed: --log starts it, it logs, and the window stays in the tray.
    fresh = send(['--log', `6-7am ${name}`, '--id', 'c1']);
    if (!(await waitFor(() => lineFor('c1').length, 30000))) errors.push('No receipt for [c1] after a cold start.');
    results.cold = lineFor('c1');
    if (!/Logged /.test(results.cold[0] || '')) errors.push(`[c1] wasn't logged: ${results.cold[0]}`);
    await wait(5000); // past the 4 s fallback that shows a window that never appeared
    results.coldVisible = visibleWindows(fresh.pid);
    if (results.coldVisible.some(w => w.trim().endsWith('|Chronus')))
      errors.push('Started by --log, the window came up instead of staying in the tray.');
    const log = fs.readFileSync(path.join(profile, 'startup.log'), 'utf8');
    if (!/staying in the tray \(started by the command line\)/.test(log))
      errors.push('No "staying in the tray" log line.');
    return { phase: 'handover', passed: !errors.length, results, errors, profile };
  } finally {
    if (app) await app.stop();
    if (fresh && fresh.exitCode === null) fresh.kill();
  }
}

// ---------- crash: the clipboard is read only when pasting, and never twice at once ----------
async function crash() {
  const errors = [];
  const seconds = Number(flag('--seconds')) || 60;
  // 1. H-03: count clipboard_read IPC requests while doing what used to trigger them.
  const profile = newProfile('crash');
  const app = await launch(profile, 9339);
  const reads = [];
  const seen = [];
  app.on(message => {
    const request = message.params?.request;
    if (message.method !== 'Network.requestWillBeSent' || !/ipc\.localhost\/clipboard_read/.test(request?.url || ''))
      return;
    seen.push(request.method);
    // The IPC fetch carries custom headers, so CORS may send an OPTIONS preflight first.
    if (request.method === 'POST') reads.push(request.url);
  });
  let reading = {};
  try {
    await app.send('Network.enable');
    await app.run(`document.querySelector('#first-run-dismiss')?.click(); true`);
    const p = await app.run(
      `(() => { const c = document.querySelector('.slot[data-key]'); c.scrollIntoView({ block: 'center' }); const r = c.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`,
    );
    const mouse = (type, button, buttons) =>
      app.send('Input.dispatchMouseEvent', { type, x: p.x, y: p.y, button, buttons, clickCount: 1 });
    const key = (type, k, code, vk, modifiers = 0) =>
      app.send('Input.dispatchKeyEvent', { type, key: k, code, windowsVirtualKeyCode: vk, modifiers });
    await mouse('mousePressed', 'left', 1);
    await mouse('mouseReleased', 'left', 0);
    await app.run(`dispatchEvent(new Event('focus')); document.dispatchEvent(new Event('visibilitychange')); true`);
    for (let i = 0; i < 5; i++) {
      await key('rawKeyDown', 'Control', 'ControlLeft', 17, 2);
      await key('keyUp', 'Control', 'ControlLeft', 17, 0);
    }
    await mouse('mousePressed', 'right', 2);
    await mouse('mouseReleased', 'right', 0);
    await wait(400);
    await key('rawKeyDown', 'Escape', 'Escape', 27);
    await key('keyUp', 'Escape', 'Escape', 27);
    reading.beforePaste = reads.length;
    await key('rawKeyDown', 'v', 'KeyV', 86, 2);
    await key('keyUp', 'v', 'KeyV', 86, 2);
    await wait(600);
    reading.forOnePaste = reads.length - reading.beforePaste;
    if (reading.beforePaste !== 0)
      errors.push(`Focus, Ctrl and right-click read the clipboard ${reading.beforePaste} times (should be 0).`);
    if (reading.forOnePaste !== 1) errors.push(`Ctrl+V read the clipboard ${reading.forOnePaste} times (should be 1).`);
    errors.push(...app.consoleErrors);
  } finally {
    await app.stop();
  }
  // 2. C-01: the workloads that ended 1.1.0 with 0xc0000374, each in a fresh profile.
  const harness = path.join(root, '..', 'docs', 'audits', 'v1-evidence', 'crash-repro', 'stress.mjs');
  const workloads = {};
  for (const name of ['tc', 'ce', 'mixed']) {
    const out = execFileSync(process.execPath, [harness, exe, newProfile(`crash-${name}`), name, String(seconds)], {
      encoding: 'utf8',
      timeout: (seconds + 90) * 1000,
    });
    let result;
    try {
      result = JSON.parse(out);
    } catch {
      result = { alive: false, raw: out.slice(0, 300) };
    }
    workloads[name] = { alive: result.alive, exit: result.exitInfo?.hex ?? null, stats: result.stats };
    if (!result.alive) errors.push(`${name}: Chronus ended (${result.exitInfo?.hex ?? 'no result'}).`);
  }
  return { phase: 'crash', passed: !errors.length, reading, requests: seen, workloads, seconds, errors, profile };
}

(async () => {
  const phases = { firstrun, sessionend, mouse, typing, snap, crash, tray, handover };
  if (!phases[phase]) throw new Error(`Unknown phase ${phase}`);
  const result = await phases[phase]();
  fs.writeFileSync(path.join(resultsDir, `${phase}.json`), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
  process.exit(result.passed ? 0 : 1);
})().catch(error => {
  console.error(error.stack || error);
  process.exit(1);
});
