// End-to-end tests for Chrono 2 (Tauri), driven over WebView2's DevTools port.
//
//   node tests/e2e.js <phase> [--exe path] [--data tracker.json]
//
// Phases (each launches Chrono with an isolated CHRONO_TEST_USER_DATA profile):
//   integration  replays the 37 checks from Chrono 1.4.6's build/integration-runner.js,
//                verbatim, against the Tauri build
//   mouse        real mouse and keyboard input through CDP: type codes into cells,
//                secondary activity, copy/paste, undo/redo, note editor, rail resize;
//                then relaunches and checks that the edits were saved
//   typing       loads a copy of a real tracker and types into cells while saves run,
//                measuring how long the app's main thread is unavailable
//
// Never point --data at the live profile; pass a copy.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const phase = args[0] || 'integration';
const flag = name => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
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

async function launch(profile, port) {
  const child = spawn(exe, [], {
    env: { ...process.env, CHRONO_TEST_USER_DATA: profile, CHRONO_TEST_WIDTH: '1440', CHRONO_TEST_HEIGHT: '900', WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}` },
    stdio: 'ignore',
  });
  let target = null;
  for (let i = 0; i < 150 && !target; i++) {
    await wait(100);
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      target = list.find(t => t.type === 'page' && /tauri\.localhost/.test(t.url));
    } catch { /* not listening yet */ }
  }
  if (!target) { child.kill(); throw new Error('Chrono did not expose a page over CDP.'); }
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  let id = 0;
  const pending = new Map();
  const listeners = [];
  ws.onmessage = event => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) {
      const { resolve, reject } = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) reject(new Error(message.error.message)); else resolve(message.result);
    } else if (message.method) listeners.forEach(fn => fn(message));
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => { const n = ++id; pending.set(n, { resolve, reject }); ws.send(JSON.stringify({ id: n, method, params })); });
  const consoleErrors = [];
  listeners.push(message => {
    if (message.method === 'Runtime.exceptionThrown') consoleErrors.push(message.params.exceptionDetails?.exception?.description || message.params.exceptionDetails?.text);
    if (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error') consoleErrors.push(message.params.args.map(a => a.value ?? a.description).join(' '));
  });
  await send('Runtime.enable');
  // Like Electron's executeJavaScript(code, true): a returned promise is awaited too.
  const run = async code => {
    let response = await send('Runtime.evaluate', { expression: code, awaitPromise: true, returnByValue: false, replMode: true, userGesture: true });
    if (response.exceptionDetails) throw new Error(response.exceptionDetails.exception?.description || response.exceptionDetails.text);
    if (response.result.subtype === 'promise') {
      response = await send('Runtime.awaitPromise', { promiseObjectId: response.result.objectId, returnByValue: true });
      if (response.exceptionDetails) throw new Error(response.exceptionDetails.exception?.description || response.exceptionDetails.text);
      return response.result.value;
    }
    if (response.result.objectId) {
      const value = await send('Runtime.callFunctionOn', { objectId: response.result.objectId, functionDeclaration: 'function () { return this; }', returnByValue: true });
      return value.result.value;
    }
    return response.result.value;
  };
  for (let i = 0; i < 100; i++) {
    if (await run(`typeof state !== 'undefined' && Boolean(state?.days) && Boolean(document.querySelector('#app').children.length)`).catch(() => false)) break;
    await wait(100);
  }
  await wait(700); // as 1.4.6's runner: let the first render settle
  const exited = new Promise(resolve => child.once('exit', code => resolve(code)));
  const stop = async () => { try { ws.close(); } catch {} if (child.exitCode === null) child.kill(); await exited; };
  return { child, send, run, stop, exited, consoleErrors };
}

function writeFixture(profile, payload) {
  fs.writeFileSync(path.join(profile, 'time-tracker.json'), JSON.stringify(payload));
}

// ---------- integration: Chrono 1.4.6's checks, verbatim ----------
async function integration() {
  const profile = newProfile('integration');
  const date = Core.localDateKey();
  const fixture = Core.normalize({ schemaVersion: 7, year: Number(date.slice(0, 4)), categories: [{ code: 'a', name: 'Study', group: 'Productive' }, { code: 'b', name: 'Music', group: 'Leisure' }], days: [{ date, slots: Array(48).fill(null) }], preferences: { startView: 'tracker' } });
  fixture.days[0].slots[0] = 'a';
  writeFixture(profile, fixture);
  const app = await launch(profile, 9333);
  const errors = [], results = [];
  const run = code => app.run(code);
  const check = async (name, code) => { const result = await run(code); assert.equal(result, true, name + ': ' + JSON.stringify(result)); results.push(name); };
  const choose = async value => { await check('dialog offers ' + value, `Boolean([...document.querySelectorAll('#chrono-dialog button')].find(b=>b.textContent===${JSON.stringify(value)}))`); await run(`[...document.querySelectorAll('#chrono-dialog button')].find(b=>b.textContent===${JSON.stringify(value)}).click()`); await wait(200); };
  const awaitDialog = async () => { for (let i = 0; i < 50; i++) { if (await run(`Boolean(document.querySelector('#chrono-dialog'))`)) return; await wait(50); } throw Error('Dialog timed out'); };
  const closeWindow = () => run(`window.desktop.windowControl('quit')`);
  const output = () => {};
  const source = fs.readFileSync(path.join(root, '..', 'build', 'integration-runner.js'), 'utf8');
  const body = source.slice(source.indexOf('async function exercise(){') + 'async function exercise(){'.length, source.lastIndexOf('output();app.exit(errors.length?1:0);'));
  const replayed = body.replace(/win\.close\(\);/g, 'await closeWindow();');
  // Chrono 2.1: Range opens at today and loads forward and backward as you scroll, and
  // cells fill the window's width. The 1.4.6 Range checks assumed a window counted from
  // the end of the range, so they are replaced with checks of the new behaviour.
  const rangeStart = replayed.indexOf("  await run(`(()=>{const today=new Date(localDateKey()+'T12:00:00');state.days=Array.from({length:100}");
  const rangeEnd = replayed.indexOf("  await run(`state.days.slice(-10)");
  assert.ok(rangeStart > 0 && rangeEnd > rangeStart, 'Range checks not found in integration-runner.js');
  const rangeChecks = String.raw`
  await run(${'`'}(()=>{const today=new Date(localDateKey()+'T12:00:00');state.days=Array.from({length:100},(_,i)=>{const d=new Date(today);d.setDate(d.getDate()-99+i);return emptyDay(localDateKey(d));});dayIndexSource=null;state.preferences.rangePreset='custom';state.preferences.customRangeStart=state.days[0].date;state.preferences.customRangeEnd=state.days.at(-1).date;rangeWindowState=null;currentView='range';resetSelection();render();return true;})()${'`'});
  await check('large Range opens at today with a bounded grid',${'`'}document.querySelectorAll('.slot').length===(RANGE_AHEAD+RANGE_BEHIND)*48&&Boolean(document.querySelector('#show-earlier'))&&visibleGridDays().at(-1).date===localDateKey()${'`'});
  await check('timeline cells fill the window width',${'`'}(()=>{const v=document.querySelector('#tracker-scroll');return v.scrollWidth-v.clientWidth<=1;})()${'`'});
  await run(${'`'}(()=>{const days=visibleGridDays(),key=days.at(-1).date+'|0',row=days.length-1;selectionBounds={anchor:{row,slot:0},current:{row,slot:0}};activePoint={row,slot:0};paintSelection();window.rangeSelectedKey=key;window.rangeTopBefore=cellByKey(key).getBoundingClientRect().top;showEarlierDays();return true;})()${'`'});
  await check('loading older Range days preserves selection and scroll',${'`'}(()=>{const shown=RANGE_AHEAD+RANGE_BEHIND+TIMELINE_STEP;return visibleGridDays().length===shown&&cellByKey(window.rangeSelectedKey).classList.contains('selected')&&activePoint.row===shown-1&&Math.abs(cellByKey(window.rangeSelectedKey).getBoundingClientRect().top-window.rangeTopBefore)<3;})()${'`'});
  await run(${'`'}(()=>{const days=visibleGridDays(),date=days[0].date;window.expectedOlderDate=state.days[state.days.findIndex(d=>d.date===date)-1].date;selectionBounds={anchor:{row:0,slot:0},current:{row:0,slot:0}};activePoint={row:0,slot:0};moveActive('ArrowUp',false);return true;})()${'`'});
  await check('Arrow Up loads and selects the previous hidden day',${'`'}visibleGridDays().length===Math.min(100,RANGE_AHEAD+RANGE_BEHIND+2*TIMELINE_STEP)&&selection.has(window.expectedOlderDate+'|0')&&visibleGridDays()[activePoint.row].date===window.expectedOlderDate${'`'});
  await run(${'`'}(()=>{state.preferences.rangePreset='next-2m';rangeWindowState=null;resetSelection();render();return true;})()${'`'});
  await check('Next 2 months opens on today and reads forward',${'`'}visibleGridDays()[0].date===localDateKey()&&visibleGridDays().length===RANGE_AHEAD&&Boolean(document.querySelector('#show-later'))&&!document.querySelector('#show-earlier')${'`'});
  await run(${'`'}(()=>{const days=visibleGridDays(),row=days.length-1;window.expectedLaterDate=state.days[state.days.findIndex(d=>d.date===days.at(-1).date)+1].date;selectionBounds={anchor:{row,slot:0},current:{row,slot:0}};activePoint={row,slot:0};moveActive('ArrowDown',false);return true;})()${'`'});
  await check('Arrow Down loads and selects the next hidden day',${'`'}visibleGridDays().length>RANGE_AHEAD&&selection.has(window.expectedLaterDate+'|0')&&visibleGridDays()[activePoint.row].date===window.expectedLaterDate&&visibleGridDays()[0].date===localDateKey()${'`'});
  await run(${'`'}(()=>{state.days=state.days.filter(d=>d.date<=localDateKey());dayIndexSource=null;rangeWindowState=null;currentView='tracker';resetSelection();render();return true;})()${'`'});
`;
  const adapted = (replayed.slice(0, rangeStart) + rangeChecks + replayed.slice(rangeEnd)).replace(/win\.close\(\);/g, 'await closeWindow();');
  const exercise = new (Object.getPrototypeOf(async function () {}).constructor)('run', 'check', 'choose', 'awaitDialog', 'closeWindow', 'wait', 'fs', 'path', 'assert', 'profile', 'date', 'results', 'errors', 'output', adapted);
  try {
    await exercise(run, check, choose, awaitDialog, closeWindow, wait, fs, path, assert, profile, date, results, errors, output);
  } catch (error) {
    errors.push(error.stack || String(error));
    errors.push('state at failure: ' + JSON.stringify(await run(`({undo:editHistory.undo.length,redo:editHistory.redo.length,selection:selection.size,firstCode:state.categories[0]?.code,dialog:document.querySelector('#chrono-dialog')?.textContent||null,saveState:document.querySelector('#save-state')?.textContent,toast:document.querySelector('#toast')?.textContent})`).catch(e => String(e))));
    errors.push('startup.log: ' + fs.readFileSync(path.join(profile, 'startup.log'), 'utf8'));
  }
  errors.push(...app.consoleErrors.filter(Boolean));
  await app.stop();
  return { phase: 'integration', passed: !errors.length, count: results.length, checks: results, errors, profile };
}

// ---------- mouse and keyboard ----------
function mouseFixture() {
  const today = new Date(`${Core.localDateKey()}T12:00:00`);
  const key = offset => { const d = new Date(today); d.setDate(d.getDate() - offset); return Core.localDateKey(d); };
  const d1 = key(2), d2 = key(1);
  const day = date => ({ date, slots: Array(48).fill(null), planned: Array(48).fill(false), notes: Array(48).fill(null) });
  const first = day(d1);
  first.slots[0] = 'study';
  first.slots[1] = 'study';
  first.planned[1] = true;
  first.notes[1] = 'Synthetic planned note';
  const payload = Core.normalize({ schemaVersion: 7, year: today.getFullYear(), categories: [{ code: 'rest', name: 'Rest', group: 'Life', color: '#b4a7d6' }, { code: 'study', name: 'Study', group: 'School', color: '#1155cc' }], days: [first, day(d2)], preferences: { startView: 'tracker' } });
  return { payload, d1, d2 };
}

async function mouse() {
  const profile = newProfile('mouse');
  const { payload, d1, d2 } = mouseFixture();
  writeFixture(profile, payload);
  let app = await launch(profile, 9334);
  const { send, run } = app;
  const k = (date, slot) => `${date}|${slot}`;
  const center = async key => run(`(() => { const cell=document.querySelector('.slot[data-key="${key}"]'); if(!cell)return null; cell.scrollIntoView({block:'center',inline:'center'}); const r=cell.getBoundingClientRect(); return {x:r.left+r.width/2,y:r.top+r.height/2}; })()`);
  const move = (p, buttons = 0) => send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: p.x, y: p.y, ...(buttons ? { button: 'left', buttons } : {}) });
  const click = async p => { await move(p); await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: p.x, y: p.y, button: 'left', buttons: 1, clickCount: 1 }); await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: p.x, y: p.y, button: 'left', buttons: 0, clickCount: 1 }); };
  const press = async (key, code, vk, modifiers = 0) => { await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, code, windowsVirtualKeyCode: vk, modifiers }); await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk, modifiers }); };
  const typeChars = async value => { for (const c of value) { const up = c.toUpperCase(); await send('Input.dispatchKeyEvent', { type: 'keyDown', key: c, code: `Key${up}`, windowsVirtualKeyCode: up.charCodeAt(0), text: c, unmodifiedText: c }); await send('Input.dispatchKeyEvent', { type: 'keyUp', key: c, code: `Key${up}`, windowsVirtualKeyCode: up.charCodeAt(0) }); } };
  const type = async value => { await typeChars(value); await press('Enter', 'Enter', 13); };
  const style = key => run(`(c => c ? getComputedStyle(c).getPropertyValue('--cell-color').trim() || null : null)(document.querySelector('.slot[data-key="${key}"]'))`);
  const has = (key, cls) => run(`Boolean(document.querySelector('.slot[data-key="${key}"]')?.classList.contains('${cls}'))`);
  const out = {};

  // Drag-select from a cell to outside the grid, then type while hovering elsewhere.
  const selected = await center(k(d1, 3));
  const outside = await run(`({x:window.innerWidth-8,y:Math.max(80,window.innerHeight/2)})`);
  await move(selected);
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: selected.x, y: selected.y, button: 'left', buttons: 1, clickCount: 1 });
  await move(outside, 1);
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: outside.x, y: outside.y, button: 'left', buttons: 0, clickCount: 1 });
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
  out.pastedColor = await style(k(d1, 5));
  // The fixture is in the past: only future plans get the preplanned CSS class.
  // Check persisted planning metadata, rather than an intentionally expired tint.
  out.pastedPlanned = await run(`Boolean(state.days.find(d => d.date === '${d1}').planned[5])`);
  out.pastedSplit = await has(k(d1, 5), 'split');
  out.pastedTitle = await run(`(c => { c?.dispatchEvent(new PointerEvent('pointerover', { bubbles: true })); return c?.title || ''; })(document.querySelector('.slot[data-key="${k(d1, 5)}"]'))`);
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
  const rail = await run(`(() => { const r=document.querySelector('#rail-resizer')?.getBoundingClientRect(); return r ? {x:r.left+r.width/2,y:r.top+r.height/2,w:parseFloat(getComputedStyle(document.body).getPropertyValue('--chrono-rail-width'))} : null; })()`);
  if (rail) {
    await move(rail);
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: rail.x, y: rail.y, button: 'left', buttons: 1, clickCount: 1 });
    await move({ x: rail.x - 40, y: outside.y }, 1);
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: rail.x - 40, y: outside.y, button: 'left', buttons: 0, clickCount: 1 });
    await wait(600);
    out.railWidthChange = Math.abs(await run(`parseFloat(getComputedStyle(document.body).getPropertyValue('--chrono-rail-width'))`) - rail.w);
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
    copiedTitle: await app.run(`(c => { c?.dispatchEvent(new PointerEvent('pointerover', { bubbles: true })); return c?.title || ''; })(document.querySelector('.slot[data-key="${k(d1, 5)}"]'))`),
    copiedNote: await app.run(`state.days.find(d => d.date === '${d1}').notes[5] || ''`),
    copiedPlanned: await app.run(`Boolean(state.days.find(d => d.date === '${d1}').planned[5])`),
    copiedSplit: await app.run(`Boolean(document.querySelector('.slot[data-key="${k(d1, 5)}"]')?.classList.contains('split'))`),
    tabbedColor: await app.run(`(c => c ? getComputedStyle(c).getPropertyValue('--cell-color').trim() || null : null)(document.querySelector('.slot[data-key="${k(d1, 4)}"]'))`),
    note: await app.run(`state.days.find(d=>d.date==='${d2}').notes[1]`),
  };
  errors.push(...app.consoleErrors.filter(Boolean));
  await app.stop();
  const passed = out.selectedColor === '#b4a7d6' && out.hoveredColor === '#1155cc' && out.tabColor === '#1155cc' && out.splitSource && out.pastedSplit && out.pastedColor === '#1155cc' && out.pastedPlanned && out.pastedNote.includes('Synthetic planned note')
    && out.selectedAfterExternalRelease && !out.hoveredSelectedAfterExternalRelease && out.pasteUndoCleared && out.pasteRedoRestored && out.noteOpened && out.ctrlEnterInsertedNewline && out.enterClosedNote && out.railWidthChange >= 35 && out.closedThroughHandshake
    && reload.copiedNote.includes('Synthetic planned note') && reload.copiedPlanned && reload.copiedSplit && reload.tabbedColor === '#1155cc' && reload.note === 'continued' /* notes are trimmed on save, as in 1.4.6 */ && !errors.length;
  return { phase: 'mouse', passed, out, reload, errors, profile };
}

// ---------- typing latency with a real-sized tracker ----------
async function typing() {
  const data = flag('--data');
  if (!data) throw new Error('Pass --data <copy of time-tracker.json> (and optionally --backups <copy of backups folder>).');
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
  const keys = await run(`[...document.querySelectorAll('.time-grid .slot[data-key]')].slice(-48*3).map(c=>c.dataset.key)`);
  const latencies = [];
  await wait(1500); // let startup settle; startup stalls are reported separately
  await run(`window.__typingStart=performance.now();void 0;`);
  for (let i = 0; i < 60; i++) {
    const key = keys[(i * 7) % keys.length];
    await run(`(()=>{const cell=document.querySelector('.slot[data-key="${key}"]');cell.scrollIntoView({block:'center'});const r=cell.getBoundingClientRect();window.__pt={x:r.left+r.width/2,y:r.top+r.height/2};})()`);
    const p = await run('window.__pt');
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: p.x, y: p.y, button: 'left', buttons: 1, clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: p.x, y: p.y, button: 'left', buttons: 0, clickCount: 1 });
    const t = Date.now();
    for (const c of String(code)) await send('Input.dispatchKeyEvent', { type: 'keyDown', key: c, text: c, unmodifiedText: c });
    await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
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
  const diagnostics = await run(`({slowPings:window.__slow,longTasks:window.__long.filter(t=>t.ms>=50),saves:window.__saves.filter(s=>s.ms>=40)})`);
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
    mainThreadRoundTripMs: { samples: sorted.length, median: pct(0.5), p99: pct(0.99), max: Math.round(sorted.at(-1) * 10) / 10 },
    startupMainThreadMaxMs: startupMax,
    finalSaveState: saveState,
    diagnostics,
    errors,
    passed: sorted.at(-1) < 100 && !errors.length,
    profile,
  };
}

(async () => {
  const phases = { integration, mouse, typing };
  if (!phases[phase]) throw new Error(`Unknown phase ${phase}`);
  const result = await phases[phase]();
  fs.writeFileSync(path.join(resultsDir, `${phase}.json`), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
  process.exit(result.passed ? 0 : 1);
})().catch(error => { console.error(error.stack || error); process.exit(1); });
