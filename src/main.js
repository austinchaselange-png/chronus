const { app, BrowserWindow, clipboard, dialog, ipcMain, nativeTheme, safeStorage, session, shell } = require('electron');
const { pathToFileURL } = require('url');
const fs = require('fs');
const path = require('path');
const Integrity = require('./data-integrity');
const { createDriveSync } = require('./drive-sync');


let windowRef;
let repository;
let driveSync;
// Bumped whenever the stored tracker is replaced from outside the page (a Google Drive
// pull). A save based on an older generation is refused so it cannot undo the pull.
let storeGeneration = 0;
let chronoCellClipboard = null;
let closeApproved = false;
let closeHandshakePending = false;
let captureStage = 'app startup';
app.setName('Chrono');
const isolatedTestData = process.env.CHRONO_TEST_USER_DATA ? path.resolve(process.env.CHRONO_TEST_USER_DATA) : null;
if (isolatedTestData) app.setPath('userData', isolatedTestData);
// Startup diagnostics: a short log beside the app so a launch that never shows a
// window can be explained. Kept tiny and rotated on every start.
const startupLogPath = path.join(app.getPath('userData'), 'startup.log');
function startupLog(message) { try { fs.appendFileSync(startupLogPath, `${new Date().toISOString()} ${message}\n`); } catch {} }
try { fs.mkdirSync(path.dirname(startupLogPath), { recursive: true }); fs.writeFileSync(startupLogPath, ''); } catch {}
startupLog(`launch pid=${process.pid} electron=${process.versions.electron} argv=${JSON.stringify(process.argv.slice(1))}`);
process.on('uncaughtException', error => { startupLog(`uncaughtException ${error && error.stack || error}`); });
process.on('unhandledRejection', error => { startupLog(`unhandledRejection ${error && error.stack || error}`); });

if (process.platform === 'win32') app.setAppUserModelId('com.chasecoyne.chrono');
const hasInstanceLock = app.requestSingleInstanceLock();
startupLog(`instance lock ${hasInstanceLock ? 'acquired' : 'held by another Chrono; quitting'}`);
if (!hasInstanceLock) app.quit();
else app.on('second-instance', () => { if (windowRef) { if (windowRef.isMinimized()) windowRef.restore(); windowRef.show(); windowRef.focus(); } });
const storePath = () => path.join(app.getPath('userData'), 'time-tracker.json');
const backupsPath = () => path.join(app.getPath('userData'), 'backups');

function migrateLegacyStore() {
  if (isolatedTestData) return;
  const target = storePath();
  if (fs.existsSync(target)) return;
  const appData=app.getPath('appData');
  const candidates=['Time Tracker','time-tracker-desktop','com.chasecoyne.timetracker'].map(name=>path.join(appData,name,'time-tracker.json'));
  const source = candidates.find(candidate => candidate !== target && fs.existsSync(candidate));
  if (source) repository.migrateFrom(source);
}

function promptForRecovery(loadError) {
  const available = repository.listRevisions().filter(revision => revision.valid);
  if (!available.length) {
    const choice = dialog.showMessageBoxSync({
      type: 'error',
      title: 'Chrono could not safely open your tracker',
      message: 'Chrono found a tracker file it could not validate. It has left that file untouched.',
      detail: `${loadError.message}\n\nThe backup folder is: ${backupsPath()}`,
      buttons: ['Open recovery folder', 'Exit'],
      defaultId: 0,
      cancelId: 1,
    });
    if (choice === 0) shell.openPath(backupsPath());
    return false;
  }

  const latest = available[0];
  const choice = dialog.showMessageBoxSync({
    type: 'warning',
    title: 'Chrono could not safely open your tracker',
    message: 'The current tracker file failed validation. Chrono has not overwritten it.',
    detail: `${loadError.message}\n\nThe newest valid recovery point is ${new Date(latest.timestamp).toLocaleString()} with ${latest.summary.assignedBlocks} logged half-hours. You can restore it now; the damaged current file will be kept in the recovery folder first.`,
    buttons: ['Restore newest valid recovery point', 'Open recovery folder', 'Exit'],
    defaultId: 1,
    cancelId: 2,
  });
  if (choice === 0) {
    repository.restore(latest.revisionId);
    return true;
  }
  if (choice === 1) shell.openPath(backupsPath());
  return false;
}

const waitFor = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

async function withInputDebugger(run) {
  const debug = windowRef.webContents.debugger;
  if (!debug.isAttached()) debug.attach('1.3');
  try { return await run((command, parameters) => debug.sendCommand(command, parameters)); }
  finally { if (debug.isAttached()) debug.detach(); }
}

async function runMouseKeyboardE2E() {
  return withInputDebugger(async send => {
    captureStage='locate fixture cells';
    const coordinates = await windowRef.webContents.executeJavaScript(`(() => {
      const center = key => { const cell=document.querySelector('.slot[data-key="'+key+'"]'); if(!cell)return null; const r=cell.getBoundingClientRect(); return {x:r.left+r.width/2,y:r.top+r.height/2}; };
      const rail=document.querySelector('#rail-resizer'),r=rail?.getBoundingClientRect();
      return {selected:center('2026-09-14|3'),hovered:center('2026-09-14|0'),copySource:center('2026-09-14|1'),pasteTarget:center('2026-09-14|5'),noteTarget:center('2026-09-15|1'),outside:{x:window.innerWidth-8,y:Math.max(80,window.innerHeight/2)},rail:r?{x:r.left+r.width/2,y:r.top+r.height/2,hit:document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)===rail}:null};
    })()`);
    if (!coordinates.selected||!coordinates.hovered||!coordinates.copySource||!coordinates.pasteTarget||!coordinates.noteTarget||!coordinates.outside||!coordinates.rail?.hit) return { passed: false, reason: 'The synthetic cells or full divider hit area were not available.' };
    const move = (point,buttons=0) => send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: point.x, y: point.y, ...(buttons?{button:'left',buttons}: {}) });
    const click = async point => {
      await move(point);
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: point.x, y: point.y, button: 'left', buttons: 1, clickCount: 1 });
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: point.x, y: point.y, button: 'left', buttons: 0, clickCount: 1 });
    };
    const press = async (key, code, virtualKeyCode, modifiers = 0) => {
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: virtualKeyCode, modifiers });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: virtualKeyCode, modifiers });
    };
    const typeCharacters = async value => {
      for (const character of value) {
        const upper = character.toUpperCase();
        const virtualKeyCode = upper.charCodeAt(0);
        await send('Input.dispatchKeyEvent', { type: 'keyDown', key: character, code: `Key${upper}`, windowsVirtualKeyCode: virtualKeyCode });
        await send('Input.dispatchKeyEvent', { type: 'char', key: character, text: character, unmodifiedText: character, code: `Key${upper}`, windowsVirtualKeyCode: virtualKeyCode });
        await send('Input.dispatchKeyEvent', { type: 'keyUp', key: character, code: `Key${upper}`, windowsVirtualKeyCode: virtualKeyCode });
      }
    };
    const type = async value => {
      await typeCharacters(value);
      await press('Enter', 'Enter', 13);
    };

    captureStage='drag selection outside the grid';
    await move(coordinates.selected);
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: coordinates.selected.x, y: coordinates.selected.y, button: 'left', buttons: 1, clickCount: 1 });
    await move(coordinates.outside,1);
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: coordinates.outside.x, y: coordinates.outside.y, button: 'left', buttons: 0, clickCount: 1 });
    await move(coordinates.hovered);
    const outsideDragCheck=await windowRef.webContents.executeJavaScript(`({selected:Boolean(document.querySelector('.slot[data-key="2026-09-14|3"]')?.classList.contains('selected')),hoveredSelected:Boolean(document.querySelector('.slot[data-key="2026-09-14|0"]')?.classList.contains('selected'))})`);
    captureStage='type into the selected cell while hovering elsewhere';
    await type('rest');
    await press('Tab', 'Tab', 9);
    await type('study');
    captureStage='assign a secondary activity';
    await click(coordinates.copySource);
    await press('s', 'KeyS', 83, 1);
    await type('rest');
    const splitSource=await windowRef.webContents.executeJavaScript(`(() => { const cell=document.querySelector('.slot[data-key="2026-09-14|1"]'); return {split:Boolean(cell?.classList.contains('split')),secondary:cell?.style.getPropertyValue('--secondary-color')||null,title:cell?.title||''}; })()`);
    captureStage='copy and paste a split pre-planned noted cell';
    await press('c', 'KeyC', 67, 2);
    await click(coordinates.pasteTarget);
    await press('v', 'KeyV', 86, 2);
    const pastedBeforeNote=await windowRef.webContents.executeJavaScript(`(() => { const cell=document.querySelector('.slot[data-key="2026-09-14|5"]'); return {title:cell?.title||'',color:cell?.style.getPropertyValue('--cell-color')||null,planned:Boolean(cell?.classList.contains('preplanned'))}; })()`);
    await press('z', 'KeyZ', 90, 2);
    const pasteUndoCleared=await windowRef.webContents.executeJavaScript(`!document.querySelector('.slot[data-key="2026-09-14|5"]')?.classList.contains('filled')&&!document.querySelector('.slot[data-key="2026-09-14|5"]')?.classList.contains('preplanned')`);
    await press('z', 'KeyZ', 90, 10);
    const pasteRedoRestored=await windowRef.webContents.executeJavaScript(`Boolean(document.querySelector('.slot[data-key="2026-09-14|5"]')?.classList.contains('preplanned'))`);
    captureStage='open the selected session note';
    await click(coordinates.noteTarget);
    await press('n', 'KeyN', 78, 1);
    captureStage='confirm note editor opened';
    const noteOpened=await windowRef.webContents.executeJavaScript(`Boolean(document.querySelector('#note-text'))`);
    captureStage='insert a note newline with Ctrl+Enter';
    await press('Enter', 'Enter', 13, 2);
    captureStage='confirm the note newline';
    const ctrlEnterInsertedNewline=await windowRef.webContents.executeJavaScript(`Boolean(document.querySelector('#note-text')?.value.includes('\\n'))`);
    await typeCharacters(' continued');
    captureStage='save the note with Enter';
    await press('Enter', 'Enter', 13);
    captureStage='confirm the note editor closed';
    const enterClosedNote=await windowRef.webContents.executeJavaScript(`!document.querySelector('#note-sheet')`);
    captureStage='resize the activities rail';
    const initialRailWidth=await windowRef.webContents.executeJavaScript(`parseFloat(getComputedStyle(document.body).getPropertyValue('--chrono-rail-width'))`);
    await move(coordinates.rail);
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: coordinates.rail.x, y: coordinates.rail.y, button: 'left', buttons: 1, clickCount: 1 });
    const railTarget={x:Math.max(8,coordinates.rail.x-40),y:coordinates.outside.y};
    await move(railTarget,1);
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: railTarget.x, y: railTarget.y, button: 'left', buttons: 0, clickCount: 1 });
    await waitFor(600);
    return windowRef.webContents.executeJavaScript(`(() => {
      const style = key => document.querySelector('.slot[data-key="'+key+'"]')?.style.getPropertyValue('--cell-color') || null;
      const selected=document.querySelector('.slot[data-key="2026-09-14|3"]');
      const hovered=document.querySelector('.slot[data-key="2026-09-14|0"]');
      const tabbed=document.querySelector('.slot[data-key="2026-09-14|4"]');
      const result={selectedColor:style('2026-09-14|3'),hoveredColor:style('2026-09-14|0'),tabColor:style('2026-09-14|4'),splitSource:${JSON.stringify(splitSource)},pastedSplit:Boolean(document.querySelector('.slot[data-key="2026-09-14|5"]')?.classList.contains('split')),pastedColor:${JSON.stringify(pastedBeforeNote.color)},pastedTitle:${JSON.stringify(pastedBeforeNote.title)},pastedPlanned:${JSON.stringify(pastedBeforeNote.planned)},selectedAfterExternalRelease:${JSON.stringify(outsideDragCheck.selected)},hoveredSelectedAfterExternalRelease:${JSON.stringify(outsideDragCheck.hoveredSelected)},pasteUndoCleared:${JSON.stringify(pasteUndoCleared)},pasteRedoRestored:${JSON.stringify(pasteRedoRestored)},noteOpened:${JSON.stringify(noteOpened)},ctrlEnterInsertedNewline:${JSON.stringify(ctrlEnterInsertedNewline)},enterClosedNote:${JSON.stringify(enterClosedNote)},initialRailWidth:${JSON.stringify(initialRailWidth)},railWidthAfter:parseFloat(getComputedStyle(document.body).getPropertyValue('--chrono-rail-width'))};
      result.passed=result.selectedColor==='#b4a7d6'&&result.hoveredColor==='#1155cc'&&result.tabColor==='#1155cc'&&result.splitSource.split&&result.pastedSplit&&result.pastedColor==='#1155cc'&&result.pastedPlanned&&result.pastedTitle.includes('Synthetic planned note')&&result.selectedAfterExternalRelease&&!result.hoveredSelectedAfterExternalRelease&&result.pasteUndoCleared&&result.pasteRedoRestored&&result.noteOpened&&result.ctrlEnterInsertedNewline&&result.enterClosedNote&&Math.abs(result.railWidthAfter-result.initialRailWidth)>=35;
      return result;
    })()`);
  });
}

async function runReloadE2E() {
  const result = await windowRef.webContents.executeJavaScript(`(() => {
    const copied=document.querySelector('.slot[data-key="2026-09-14|5"]');
    const tabbed=document.querySelector('.slot[data-key="2026-09-14|4"]');
    return {copiedTitle:copied?.title||'',copiedColor:copied?.style.getPropertyValue('--cell-color')||null,copiedPlanned:Boolean(copied?.classList.contains('preplanned')),copiedSplit:Boolean(copied?.classList.contains('split')),tabbedColor:tabbed?.style.getPropertyValue('--cell-color')||null,passed:Boolean(copied?.title.includes('Synthetic planned note')&&copied?.classList.contains('preplanned')&&copied?.classList.contains('split')&&tabbed?.style.getPropertyValue('--cell-color')==='#1155cc')};
  })()`);
  return result;
}

// The window background follows the resolved appearance so resizing never flashes the
// wrong colour. On Windows and Linux the window is frameless and the page draws
// macOS-style window controls in its title bar (see styles/shell.css).
function windowChrome() {
  const dark = nativeTheme.shouldUseDarkColors;
  return { background: dark ? '#0e0e0f' : '#f5f5f7' };
}
function refreshWindowChrome() {
  if (!windowRef || windowRef.isDestroyed()) return;
  windowRef.setBackgroundColor(windowChrome().background);
}
function sendWindowState() {
  if (!windowRef || windowRef.isDestroyed()) return;
  windowRef.webContents.send('window:state', { focused: windowRef.isFocused(), maximized: windowRef.isMaximized(), fullscreen: windowRef.isFullScreen() });
}

function createWindow({ plainFrame = false } = {}) {
  // Every window gets its own close handshake (macOS can reopen after a close).
  closeApproved = false;
  closeHandshakePending = false;
  const width = isolatedTestData ? Math.max(980, Number(process.env.CHRONO_TEST_WIDTH) || 1680) : 1680;
  const height = isolatedTestData ? Math.max(680, Number(process.env.CHRONO_TEST_HEIGHT) || 980) : 980;
  // The page draws the title bar: native traffic lights inset on macOS, page-drawn
  // traffic lights (window:control) on a frameless window elsewhere.
  const chrome = windowChrome();
  windowRef = new BrowserWindow({
    title: 'Chrono', width, height, minWidth: 980, minHeight: 680,
    backgroundColor: chrome.background,
    icon: path.join(__dirname, 'assets', 'chrono.ico'),
    autoHideMenuBar: true,
    show: false,
    ...(plainFrame ? {} : process.platform === 'darwin'
      ? { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 18, y: 18 } }
      : { frame: false, thickFrame: true }),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true, spellcheck: false }
  });
  startupLog(`window created (${plainFrame ? 'standard frame' : 'custom title bar'})`);
  // Pinning a running window uses these details, not the exe's (cached) icon. The
  // shell cannot read inside app.asar, so the icon must be a real file beside the exe.
  if (process.platform === 'win32' && app.isPackaged) {
    const installedIcon = path.join(path.dirname(process.execPath), 'Chrono.ico');
    try {
      windowRef.setAppDetails({
        appId: 'com.chasecoyne.chrono',
        appIconPath: fs.existsSync(installedIcon) ? installedIcon : process.execPath,
        appIconIndex: 0,
        relaunchCommand: `"${process.execPath}"`,
        relaunchDisplayName: 'Chrono',
      });
    } catch (error) { startupLog(`setAppDetails failed ${error.message}`); }
  }
  const reveal = reason => { if (windowRef && !windowRef.isDestroyed() && !windowRef.isVisible()) { startupLog(`showing window: ${reason}`); windowRef.show(); } };
  windowRef.once('ready-to-show', () => reveal('ready-to-show'));
  for (const event of ['focus', 'blur', 'maximize', 'unmaximize', 'enter-full-screen', 'leave-full-screen']) windowRef.on(event, sendWindowState);
  windowRef.webContents.on('did-finish-load', () => windowRef.webContents.executeJavaScript(`document.documentElement.dataset.frame = ${JSON.stringify(plainFrame ? 'native' : process.platform === 'darwin' ? 'darwin' : 'custom')}`).catch(() => {}));
  // Never leave the app running without a visible window.
  setTimeout(() => reveal('timeout fallback'), 4000);
  windowRef.webContents.on('did-fail-load', (_e, code, description) => startupLog(`did-fail-load ${code} ${description}`));
  windowRef.webContents.on('render-process-gone', (_e, details) => startupLog(`render-process-gone ${JSON.stringify(details)}`));
  windowRef.webContents.on('console-message', (_e, level, message) => { if (level >= 2) startupLog(`renderer error: ${message}`); });
  windowRef.on('close', event => {
    if (closeApproved) return;
    if (windowRef.webContents.isLoading()) { closeApproved = true; return; }
    event.preventDefault();
    if (closeHandshakePending) return;
    closeHandshakePending = true;
    windowRef.webContents.send('app:prepare-close');
  });
  if (process.env.CAPTURE_RESULT_PATH) {
    windowRef.webContents.on('console-message', (_event, level, message, line, sourceId) => {
      try { fs.appendFileSync(`${process.env.CAPTURE_RESULT_PATH}.console.log`, `${JSON.stringify({ level, message, line, sourceId })}\n`); } catch { /* Test diagnostics are best-effort. */ }
    });
    windowRef.webContents.on('render-process-gone', (_event, details) => {
      try { fs.appendFileSync(`${process.env.CAPTURE_RESULT_PATH}.console.log`, `${JSON.stringify({ renderProcessGone: details })}\n`); } catch { /* Test diagnostics are best-effort. */ }
    });
  }
  windowRef.loadFile(path.join(__dirname, 'index.html'));
  if (process.env.CAPTURE_PATH) {
    windowRef.webContents.once('did-finish-load', () => setTimeout(async () => {
      let testResult = null;
      try {
        if (process.env.CAPTURE_VERIFY_MOUSE === '1') testResult = await runMouseKeyboardE2E();
        else if (process.env.CAPTURE_VERIFY_RELOAD === '1') testResult = await runReloadE2E();
        if (process.env.CAPTURE_RESULT_PATH && testResult) fs.writeFileSync(process.env.CAPTURE_RESULT_PATH, JSON.stringify(testResult, null, 2));
        const captureView = ['tracker', 'range', 'events', 'dashboard', 'monthly', 'analysis', 'settings'].includes(process.env.CAPTURE_VIEW) ? process.env.CAPTURE_VIEW : null;
        if (captureView) await windowRef.webContents.executeJavaScript(`new Promise(resolve => { document.querySelector('[data-view="${captureView}"]')?.click(); setTimeout(resolve, 450); })`);
        if (process.env.CAPTURE_SELECTION_RANGE === '1') await windowRef.webContents.executeJavaScript(`(() => { const rows=[...document.querySelectorAll('.time-grid [data-grid-date]')]; const keys=rows.slice(0,2).flatMap(row=>[...row.querySelectorAll('.slot')].slice(0,8).map(cell=>cell.dataset.key)); if(!keys.length)return false; window.selection=new Set(keys); window.paintSelection(); window.updateSelectionUI(); return true; })()`);
        if (process.env.CAPTURE_PLANNED_SELECTION === '1') await windowRef.webContents.executeJavaScript(`(() => { const cell=document.querySelector('.slot.preplanned'); if(!cell)return false; window.selection=new Set([cell.dataset.key]); window.paintSelection(); window.updateSelectionUI(); return true; })()`);
        if (process.env.CAPTURE_NOTE_EDITOR === '1') await windowRef.webContents.executeJavaScript(`(() => { const cell=document.querySelector('.slot.filled:not(.slot-x)'); if(!cell)return false; window.selection=new Set([cell.dataset.key]); document.dispatchEvent(new KeyboardEvent('keydown',{key:'n',altKey:true,bubbles:true})); return Boolean(document.querySelector('#note-text')); })()`);
        if (process.env.CAPTURE_CONTEXT_MENU) await windowRef.webContents.executeJavaScript(`(() => { const cell=document.querySelector('.time-grid [data-grid-date]:last-child .slot'); if(!cell)return false; cell.scrollIntoView({block:'center',inline:'center'}); const r=cell.getBoundingClientRect(); cell.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,button:2,clientX:r.left+8,clientY:r.top+8})); return true; })()`);
        const image = await windowRef.webContents.capturePage();
        fs.writeFileSync(process.env.CAPTURE_PATH, image.toPNG());
        app.exit(testResult && !testResult.passed ? 1 : 0);
      } catch (error) {
        const failure = { passed: false, stage: captureStage, error: error.stack || String(error) };
        if (process.env.CAPTURE_RESULT_PATH) fs.writeFileSync(process.env.CAPTURE_RESULT_PATH, JSON.stringify(failure, null, 2));
        app.exit(1);
      }
    }, Math.max(1200, Number(process.env.CAPTURE_DELAY_MS) || 1200)));
  }
}

ipcMain.handle('store:load', () => {
  return repository.load();
});
ipcMain.handle('store:load-state', () => ({ payload: repository.load(), generation: storeGeneration }));

ipcMain.on('clipboard:read', event => { event.returnValue = clipboard.readText(); });
ipcMain.on('clipboard:write', (event, value) => { clipboard.writeText(String(value ?? '')); event.returnValue = true; });
ipcMain.on('clipboard:cells-write', (event, value) => { chronoCellClipboard = value || null; event.returnValue = true; });
ipcMain.on('clipboard:cells-read', event => { event.returnValue = chronoCellClipboard; });

ipcMain.handle('store:load-initial', () => {
  const payload = JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'initial-data.json'), 'utf8'));
  const validation = Integrity.validatePayload(payload);
  if (!validation.valid) throw new Error(`The bundled starter tracker is invalid: ${validation.errors.join(' ')}`);
  return payload;
});

ipcMain.handle('store:save', async (_, payload, metadata = {}) => {
  const validation = Integrity.validatePayload(payload);
  if (!validation.valid) throw new Error(`Refusing to save invalid tracker data: ${validation.errors.join(' ')}`);
  const current = repository.load();
  const changes = current ? Integrity.comparePayloads(current, payload) : null;
  const schemaUpgrade = Boolean(current && Number(current.schemaVersion || 1) < Integrity.CURRENT_SCHEMA && Number(payload?.schemaVersion || 1) >= Integrity.CURRENT_SCHEMA);
  if (Number.isInteger(metadata?.generation) && metadata.generation !== storeGeneration) {
    return { cancelled: true, message: 'Chrono loaded newer data from Google Drive, so that edit was not applied.' };
  }
  const source = ['save', 'import'].includes(metadata?.source) ? metadata.source : 'save';
  if (source === 'save' && changes?.requiresConfirmation) {
    const confirmation = await dialog.showMessageBox(windowRef, {
      type: 'warning',
      title: 'Confirm large tracker change',
      message: 'This edit affects an unusually large amount of tracker data.',
      detail: `${changes.warnings.join('\n')}\n\nChrono will create a protected recovery point before saving. Continue?`,
      buttons: ['Save this edit', 'Cancel edit'],
      defaultId: 1,
      cancelId: 1,
    });
    if (confirmation.response !== 0) return { cancelled: true, message: 'Large edit canceled. Your saved tracker was reloaded.' };
  }
  const protectBeforeChange = source === 'import' || schemaUpgrade || Boolean(changes && (changes.requiresConfirmation || changes.categoryChanges || changes.changedValues > 1 || changes.affectedDates > 1));
  const reason = source === 'import' ? 'import'
    : schemaUpgrade ? 'schema-7-upgrade'
      : changes?.requiresConfirmation ? 'confirmed-large-edit'
      : changes?.categoryChanges ? 'activity-definition-change'
        : protectBeforeChange ? 'bulk-edit'
          : 'save';
  return repository.save(payload, { reason, protectedSnapshot: protectBeforeChange });
});

// Settings shows the newest 25; only those are verified when the list opens.
ipcMain.handle('recovery:list', () => repository.listRevisions({ verifyLimit: 25 }));
ipcMain.handle('recovery:create', (_, payload) => {
  if (!fs.existsSync(storePath())) {
    const initial = payload || JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'initial-data.json'), 'utf8'));
    repository.save(initial, { reason: 'manual-initial-checkpoint', protectedSnapshot: true });
  }
  return repository.createSnapshot({ reason: 'manual', protected: true });
});
ipcMain.handle('recovery:restore', (_, revisionId) => repository.restore(revisionId));
ipcMain.handle('recovery:protect', (_, revisionId, isProtected) => repository.setProtected(revisionId, isProtected));
ipcMain.handle('recovery:open-folder', async () => {
  fs.mkdirSync(backupsPath(), { recursive: true });
  return shell.openPath(backupsPath());
});
ipcMain.handle('recovery:data-path', () => storePath());
ipcMain.handle('app:version', () => app.getVersion());

// Google Drive sync (see drive-sync.js). Errors reach the page as rejected promises.
ipcMain.handle('drive:status', () => driveSync.status());
ipcMain.handle('drive:set-credentials', (_, value) => driveSync.setCredentials(value || {}));
ipcMain.handle('drive:set-auto', (_, enabled) => driveSync.setAutoSync(enabled));
ipcMain.handle('drive:connect', () => driveSync.connect());
ipcMain.handle('drive:disconnect', () => driveSync.disconnect());
ipcMain.handle('drive:sync', (_, options = {}) => driveSync.sync({ interactive: Boolean(options?.interactive), pushOnly: Boolean(options?.pushOnly) }));
ipcMain.handle('drive:open-conflicts', async () => {
  fs.mkdirSync(driveSync.conflictsPath, { recursive: true });
  return shell.openPath(driveSync.conflictsPath);
});
function sendToPage(channel, value) {
  if (windowRef && !windowRef.isDestroyed()) windowRef.webContents.send(channel, value);
}
function createDrive() {
  const requireEncryption = () => { if (!safeStorage.isEncryptionAvailable()) throw new Error('This computer cannot encrypt the Google sign-in, so Chrono will not store it.'); };
  return createDriveSync({
    userDataPath: app.getPath('userData'),
    bundledCredentialsPath: path.join(__dirname, 'google-oauth.json'),
    Integrity,
    getRepository: () => repository,
    getWindow: () => windowRef,
    openExternal: url => shell.openExternal(url),
    showMessageBox: (win, options) => win ? dialog.showMessageBox(win, options) : dialog.showMessageBox(options),
    encrypt: value => { requireEncryption(); return safeStorage.encryptString(String(value)).toString('base64'); },
    decrypt: value => { requireEncryption(); return safeStorage.decryptString(Buffer.from(String(value), 'base64')); },
    onApplied: () => { storeGeneration++; sendToPage('drive:applied', { generation: storeGeneration }); },
    onStatus: value => sendToPage('drive:status', value),
    log: startupLog,
    appVersion: app.getVersion(),
  });
}
ipcMain.on('window:control', (event, action) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) return;
  if (action === 'close') win.close(); // goes through the save-before-close handshake
  else if (action === 'minimize') win.minimize();
  else if (action === 'zoom') {
    if (win.isFullScreen()) win.setFullScreen(false);
    else if (win.isMaximized()) win.unmaximize();
    else win.maximize();
  }
});
// Appearance preference from Settings: 'system', 'light' or 'dark'. Anything else is ignored.
ipcMain.handle('app:set-appearance', (_, value) => {
  const source = ['system', 'light', 'dark'].includes(value) ? value : 'system';
  if (nativeTheme.themeSource !== source) nativeTheme.themeSource = source;
  refreshWindowChrome();
  return source;
});
ipcMain.handle('recovery:export-revision', async (_, revisionId) => {
  const result = await dialog.showSaveDialog(windowRef, {
    title: 'Export recovery point',
    defaultPath: `chrono-recovery-${new Date().toISOString().slice(0, 10)}.json`,
    filters: [{ name: 'Chrono tracker backup', extensions: ['json'] }],
  });
  if (result.canceled || !result.filePath) return { canceled: true };
  repository.exportRevision(revisionId, result.filePath);
  return { canceled: false, filePath: result.filePath };
});
ipcMain.handle('app:close-ready', async (_, result) => {
  if (result?.cancelled) { closeHandshakePending = false; return false; }
  if (!windowRef) return false;
  if (result?.saved) {
    closeApproved = true;
    closeHandshakePending = false;
    windowRef.close();
    return true;
  }
  const choice = await dialog.showMessageBox(windowRef, {
    type: 'error',
    title: 'Chrono could not finish saving',
    message: 'Your latest changes may not be saved.',
    detail: 'Keep Chrono open to retry the save, or close without saving those changes.',
    buttons: ['Keep Chrono open', 'Close without saving'],
    defaultId: 0,
    cancelId: 0,
  });
  if (choice.response === 1) {
    closeApproved = true;
    closeHandshakePending = false;
    windowRef.close();
  } else {
    closeHandshakePending = false;
  }
  return true;
});

ipcMain.handle('file:export', async (_, payload) => {
  const validation = Integrity.validatePayload(payload);
  if (!validation.valid) throw new Error(`Cannot export invalid tracker data: ${validation.errors.join(' ')}`);
  const result = await dialog.showSaveDialog(windowRef, { title: 'Export time tracker backup', defaultPath: `time-tracker-${new Date().toISOString().slice(0, 10)}.json`, filters: [{ name: 'Time Tracker backup', extensions: ['json'] }] });
  if (result.canceled || !result.filePath) return { canceled: true };
  Integrity.atomicWriteVerified(result.filePath, payload);
  return { canceled: false, filePath: result.filePath };
});

ipcMain.handle('file:import', async () => {
  const result = await dialog.showOpenDialog(windowRef, { title: 'Restore time tracker backup', properties: ['openFile'], filters: [{ name: 'Time Tracker backup', extensions: ['json'] }] });
  if (result.canceled || !result.filePaths[0]) return { canceled: true };
  const imported = Integrity.parseFile(result.filePaths[0]);
  return { canceled: false, filePath: result.filePaths[0], payload: imported.payload, validation: imported.validation };
});

// Renderer hardening. The window only ever shows the bundled index.html: links
// to the web open in the system browser, and nothing can navigate the app
// window away, open new windows, attach webviews or request device permissions.
const indexUrl = () => pathToFileURL(path.join(__dirname, 'index.html')).href;
const isAppPage = url => { try { const parsed = new URL(url); parsed.hash = ''; parsed.search = ''; return parsed.href === indexUrl(); } catch { return false; } };
app.on('web-contents-created', (_event, contents) => {
  contents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  contents.on('will-navigate', (event, url) => { if (!isAppPage(url)) event.preventDefault(); });
  contents.on('will-attach-webview', event => event.preventDefault());
});

app.whenReady().then(() => {
  if (!hasInstanceLock) return;
  startupLog('app ready');
  try { nativeTheme.on('updated', refreshWindowChrome); } catch (error) { startupLog(`nativeTheme listener failed ${error.message}`); }
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  repository = Integrity.createRepository({ filePath: storePath(), backupsPath: backupsPath(), appVersion: app.getVersion() });
  driveSync = createDrive();
  try {
    migrateLegacyStore();
    repository.load();
  } catch (error) {
    try {
      if (!promptForRecovery(error)) {
        app.quit();
        return;
      }
    } catch (recoveryError) {
      dialog.showErrorBox('Chrono could not restore a recovery point', recoveryError.message);
      app.quit();
      return;
    }
  }
  startupLog('store loaded; creating window');
  try { createWindow(); }
  catch (error) {
    // Fall back to a plain framed window rather than leaving an invisible process.
    startupLog(`createWindow failed, retrying with a standard frame: ${error && error.stack || error}`);
    createWindow({ plainFrame: true });
  }
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
