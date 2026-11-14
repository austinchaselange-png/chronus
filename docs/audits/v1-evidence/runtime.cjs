'use strict';
// Chronus v1 audit: runtime checks against a built Chrono.exe, each in a throwaway
// profile (CHRONO_TEST_USER_DATA). Never touches %APPDATA%\Chrono.
//
//   node docs/audits/v1-evidence/runtime.cjs [--exe path\to\Chrono.exe] [--only name,name] [--work dir]
//
// Checks: firstrun, quit, kill, lockedsave, corrupt, hostile, large
// Results: docs/audits/v1-evidence/runtime-results.json (+ screenshots in the work folder)
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');

const repo = path.resolve(__dirname, '..', '..', '..');
const args = process.argv.slice(2);
const flag = name => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
const exe = path.resolve(flag('--exe') || path.join(repo, 'tauri', 'src-tauri', 'target', 'release', 'Chrono.exe'));
const only = (flag('--only') || '').split(',').filter(Boolean);
const work = path.resolve(flag('--work') || fs.mkdtempSync(path.join(os.tmpdir(), 'chronus-audit-')));
const Core = require(path.join(repo, 'tauri', 'ui', 'core.js'));
const starter = require(path.join(repo, 'tauri', 'ui', 'data', 'initial-data.json'));
const wait = ms => new Promise(r => setTimeout(r, ms));
const results = { exe, exeBytes: fs.statSync(exe).size, startedAt: new Date().toISOString(), checks: {} };
let nextPort = 9400 + Math.floor(Math.random() * 300);

function profile(name) {
  const dir = path.join(work, `${name}-${Date.now()}`);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}
const trackerPath = dir => path.join(dir, 'time-tracker.json');
const readTracker = dir => JSON.parse(fs.readFileSync(trackerPath(dir), 'utf8'));
const readLog = dir => { try { return fs.readFileSync(path.join(dir, 'startup.log'), 'utf8'); } catch { return ''; } };

function start(dir, extraEnv = {}) {
  const port = nextPort++;
  const child = spawn(exe, [], { env: { ...process.env, CHRONO_TEST_USER_DATA: dir, MACROTRACK_USER_DATA: path.join(dir, 'macrotrack'), CHRONO_TEST_WIDTH: '1440', CHRONO_TEST_HEIGHT: '900', WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}`, ...extraEnv }, stdio: 'ignore' });
  const exited = new Promise(resolve => child.once('exit', code => resolve(code)));
  return { child, port, exited, spawnedAt: Date.now() };
}

async function launch(dir, extraEnv) {
  const proc = start(dir, extraEnv);
  let target = null;
  for (let i = 0; i < 200 && !target; i++) {
    await wait(100);
    try { target = (await (await fetch(`http://127.0.0.1:${proc.port}/json/list`)).json()).find(t => t.type === 'page' && /tauri\.localhost/.test(t.url)); } catch { /* not listening yet */ }
  }
  if (!target) { proc.child.kill(); throw new Error('Chronus did not expose a page over CDP.'); }
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  let id = 0; const pending = new Map(), errors = [];
  ws.onmessage = event => {
    const m = JSON.parse(event.data);
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result); }
    else if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails?.exception?.description || m.params.exceptionDetails?.text);
    else if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(m.params.args.map(a => a.value ?? a.description).join(' '));
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => { const n = ++id; pending.set(n, { resolve, reject }); ws.send(JSON.stringify({ id: n, method, params })); });
  await send('Runtime.enable');
  const run = async code => {
    const r = await send('Runtime.evaluate', { expression: `(async () => { ${code} })()`, awaitPromise: true, returnByValue: true, userGesture: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };
  for (let i = 0; i < 150; i++) {
    if (await run(`return typeof state !== 'undefined' && Boolean(state?.days) && Boolean(document.querySelector('#app').children.length)`).catch(() => false)) break;
    await wait(100);
  }
  const readyMs = Date.now() - proc.spawnedAt;
  const shot = async name => { const r = await send('Page.captureScreenshot', { format: 'png' }); const file = path.join(work, `${name}.png`); fs.writeFileSync(file, Buffer.from(r.data, 'base64')); return file; };
  const stop = async () => { try { ws.close(); } catch {} if (proc.child.exitCode === null) proc.child.kill(); await proc.exited; };
  return { ...proc, run, send, shot, stop, errors, readyMs };
}

const saveInfo = app => app.run(`return { text: document.querySelector('#save-state')?.textContent || '', status: document.querySelector('#save-state')?.dataset.status || '', pending: savePending }`);
const waitSaved = async (app, ms = 6000) => { for (let t = 0; t < ms; t += 100) { const s = await saveInfo(app); if (!s.pending && s.status === 'saved') return s; await wait(100); } return saveInfo(app); };
const setCell = (app, slot, code, note = null) => app.run(`const d = dayByDate(localDateKey()); d.slots[${slot}] = ${JSON.stringify(code)}; ${note ? `d.notes[${slot}] = ${JSON.stringify(note)};` : ''} save(); return true`);
const today = Core.localDateKey();
const addDays = (k, n) => { const d = new Date(`${k}T12:00:00`); d.setDate(d.getDate() + n); return Core.localDateKey(d); };

function fixture(days = []) {
  return Core.normalize({ schemaVersion: 7, year: Number(today.slice(0, 4)), categories: JSON.parse(JSON.stringify(starter.categories)), days: [{ date: today, slots: Array(48).fill(null) }, ...days], preferences: { startView: 'tracker' } });
}
const todayOf = tracker => tracker.days.find(d => d.date === today);

const checks = {
  // What a brand-new user gets.
  async firstrun() {
    const dir = profile('firstrun');
    const app = await launch(dir);
    await wait(1500);
    const seen = await app.run(`return { view: currentView, days: state.days.length, firstDay: state.days[0]?.date, lastDay: state.days.at(-1)?.date, activities: state.categories.length, activityNames: state.categories.map(c => c.code + ' ' + c.name), logged: Core.hours(state.days), dialog: document.querySelector('#chrono-dialog')?.innerText || null, toast: document.querySelector('.toast')?.innerText || null, title: document.title, version: document.querySelector('.brand-version')?.textContent, save: document.querySelector('#save-state')?.textContent, firstRunCard: document.querySelector('#first-run-card')?.innerText || null, panelButtons: ['toggle-calendar', 'toggle-things', 'toggle-macro'].filter(id => getComputedStyle(document.getElementById(id)).display !== 'none'), helpText: [...document.querySelectorAll('[class*=welcome], [class*=onboard], [class*=empty-state], [class*=hint]')].map(e => e.innerText.slice(0, 120)) }`);
    const shot = await app.shot('firstrun');
    const fileBeforeEdit = fs.existsSync(trackerPath(dir));
    await setCell(app, 18, state_code(starter));
    const saved = await waitSaved(app);
    const fileAfterEdit = fs.existsSync(trackerPath(dir));
    const log = readLog(dir);
    await app.stop();
    return { readyMs: app.readyMs, seen, screenshot: shot, trackerFileBeforeFirstEdit: fileBeforeEdit, trackerFileAfterFirstEdit: fileAfterEdit, saved, pageErrors: app.errors, log: log.split('\n').filter(Boolean).map(l => l.slice(0, 160)), files: fs.readdirSync(dir) };
  },

  // An edit made just before Quit must be on disk after the app exits.
  async quit() {
    const dir = profile('quit');
    fs.writeFileSync(trackerPath(dir), JSON.stringify(fixture()));
    const app = await launch(dir);
    const code = state_code(starter);
    await setCell(app, 10, code, 'typed just before quitting');
    app.run(`window.desktop.windowControl('quit'); return true`).catch(() => {});
    const exitCode = await Promise.race([app.exited, wait(15000).then(() => 'still running after 15 s')]);
    if (exitCode === 'still running after 15 s') await app.stop();
    const stored = todayOf(readTracker(dir));
    return { exitCode, editOnDisk: stored.slots[10] === code, noteOnDisk: stored.notes[10] === 'typed just before quitting', log: readLog(dir).split('\n').filter(l => /close|quit|panic|failed/i.test(l)) };
  },

  // The process is killed at a random moment after an edit. The file must always be a
  // whole, valid tracker, and every edit the page reported as saved must be in it.
  async kill() {
    const dir = profile('kill');
    fs.writeFileSync(trackerPath(dir), JSON.stringify(fixture()));
    const code = state_code(starter), rounds = [];
    for (let round = 0; round < 8; round++) {
      const app = await launch(dir);
      const delay = [0, 40, 90, 150, 200, 260, 400, 900][round];
      await setCell(app, round, code);
      await wait(delay);
      const info = await saveInfo(app).catch(() => ({ text: '?', pending: true }));
      const acknowledged = !info.pending && /^Saved/.test(info.text);
      try { execFileSync('taskkill', ['/F', '/PID', String(app.child.pid)], { stdio: 'ignore' }); } catch {}
      await app.exited;
      await wait(300);
      let parses = true, present = false, error = null;
      try { const t = readTracker(dir); present = todayOf(t).slots[round] === code; if (!Array.isArray(t.days) || !Array.isArray(t.categories)) parses = false; } catch (e) { parses = false; error = String(e).slice(0, 120); }
      rounds.push({ round, killedAfterMs: delay, acknowledged, fileIsValidJson: parses, editOnDisk: present, error });
      // An unacknowledged edit that did not land is re-made by the next round's own slot; nothing to repair.
    }
    const leftovers = fs.readdirSync(dir).filter(n => /\.tmp|\.new|~/.test(n));
    return { rounds, everyFileValid: rounds.every(r => r.fileIsValidJson), everyAcknowledgedEditOnDisk: rounds.every(r => !r.acknowledged || r.editOnDisk), tempFilesLeftBehind: leftovers };
  },

  // Another program holds the tracker file open, so the save cannot replace it.
  async lockedsave() {
    const dir = profile('locked');
    fs.writeFileSync(trackerPath(dir), JSON.stringify(fixture()));
    const app = await launch(dir);
    const code = state_code(starter);
    await setCell(app, 0, code);
    const first = await waitSaved(app);
    const holdSeconds = 7;
    const locker = spawn('powershell', ['-NoProfile', '-Command', `$f=[IO.File]::Open('${trackerPath(dir).replace(/'/g, "''")}','Open','Read','None'); Write-Output locked; Start-Sleep ${holdSeconds}; $f.Close()`], { stdio: ['ignore', 'pipe', 'ignore'] });
    await new Promise(resolve => locker.stdout.once('data', resolve));
    const lockedAt = Date.now();
    await setCell(app, 1, code);
    await wait(2500);
    const whileLocked = await saveInfo(app);
    const visible = await app.run(`return { toast: document.querySelector('.toast')?.innerText || null, dialog: document.querySelector('#chrono-dialog')?.innerText || null }`);
    await new Promise(resolve => locker.once('exit', resolve));
    const unlockedAfterMs = Date.now() - lockedAt;
    await wait(6000); // no further edits: does the app try again by itself?
    const afterUnlockIdle = await saveInfo(app);
    const onDiskAfterIdle = todayOf(readTracker(dir)).slots[1] === code;
    await setCell(app, 2, code);
    const afterNextEdit = await waitSaved(app);
    const stored = todayOf(readTracker(dir));
    const leftovers = fs.readdirSync(dir).filter(n => n !== 'time-tracker.json' && /time-tracker/.test(n));
    await app.stop();
    return { first, whileLocked, visible, unlockedAfterMs, afterUnlockIdle, blockedEditOnDiskWithoutAnotherEdit: onDiskAfterIdle, afterNextEdit, blockedEditOnDiskAfterNextEdit: stored.slots[1] === code, nextEditOnDisk: stored.slots[2] === code, leftoverFiles: leftovers };
  },

  // A damaged tracker file must not be overwritten and must not open as an empty tracker.
  async corrupt() {
    const dir = profile('corrupt');
    const damaged = '{"schemaVersion":7,"year":2026,"categories":[{"code":"a","name":"Study"}],"days":[{"date":"2026-11-0';
    fs.writeFileSync(trackerPath(dir), damaged);
    const proc = start(dir);
    await wait(5000);
    let pageOpen = false;
    try { pageOpen = (await (await fetch(`http://127.0.0.1:${proc.port}/json/list`)).json()).some(t => /tauri\.localhost/.test(t.url)); } catch {}
    const running = proc.child.exitCode === null;
    const dialogs = running ? execFileSync('powershell', ['-NoProfile', '-Command', `Get-Process -Id ${proc.child.pid} | ForEach-Object { $_.MainWindowTitle }`]).toString().trim() : '';
    if (running) { try { execFileSync('taskkill', ['/F', '/PID', String(proc.child.pid)], { stdio: 'ignore' }); } catch {} await proc.exited; }
    return { processWaitedWithDialog: running, dialogTitle: dialogs, mainPageOpened: pageOpen, fileUntouched: fs.readFileSync(trackerPath(dir), 'utf8') === damaged, files: fs.readdirSync(dir), log: readLog(dir).split('\n').filter(Boolean).map(l => l.slice(25, 160)) };
  },

  // Activity names, notes, events and projects containing HTML must show as text.
  async hostile() {
    const dir = profile('hostile');
    const bad = '<img src=x onerror="window.__xss=1" class=xss-probe>', attr = 'G"><i class=xss-probe>';
    const f = fixture();
    f.categories[0].name = bad; f.categories[1].name = `Work ${bad}`; f.categories[1].group = attr; f.categories[2].notes = bad;
    const d = todayOf(f);
    for (let i = 0; i < 8; i++) { d.slots[i] = f.categories[i % 3].code; d.notes[i] = `${bad} note ${i}`; }
    d.secondarySlots[1] = f.categories[0].code;
    f.events = [{ id: 'e1', date: addDays(today, 3), title: bad.slice(0, 110), kind: 'exam', note: bad, pinned: true }];
    f.projects = [{ id: 'p1', name: bad.slice(0, 70), color: '#0a84ff' }];
    d.projects = Array(48).fill(null); d.projects[0] = 'p1';
    f.goals.groupTargets = [{ group: attr, weeklyHours: 5 }];
    f.calendarRules = [{ match: bad, code: f.categories[0].code }];
    fs.writeFileSync(trackerPath(dir), JSON.stringify(f));
    const app = await launch(dir);
    const probe = `return { injected: document.querySelectorAll('.xss-probe, img[src="x"]').length, ran: window.__xss === 1 }`;
    const seen = {};
    for (const view of ['tracker', 'monthly', 'range', 'events', 'dashboard', 'analysis', 'notes', 'review']) {
      await app.run(`await switchView('${view}'); await new Promise(r => setTimeout(r, 350)); return true`);
      seen[view] = await app.run(probe);
    }
    for (const tab of ['general', 'timeline', 'goals', 'activities', 'sidebar', 'data', 'recurring', 'beta', 'about']) {
      await app.run(`await openSettings('${tab}'); await new Promise(r => setTimeout(r, 300)); return true`);
      seen[`settings ${tab}`] = await app.run(probe);
    }
    await app.run(`await switchView('tracker'); window.ChronoQuickFind?.open(); const i = document.getElementById('qf-input'); if (i) { i.value = 'img'; i.dispatchEvent(new Event('input')); } await new Promise(r => setTimeout(r, 300)); return true`);
    seen['quick find'] = await app.run(probe);
    const shown = await app.run(`return document.body.innerText.includes('<img src=x')`);
    await app.stop();
    const leaks = Object.entries(seen).filter(([, v]) => v.injected || v.ran).map(([k, v]) => `${k}: ${v.injected} element(s)${v.ran ? ', script ran' : ''}`);
    return { placesChecked: Object.keys(seen).length, leaks, hostileTextShownAsText: shown, pageErrors: app.errors.slice(0, 5) };
  },

  // Keyboard and screen-reader basics, measured on the live page.
  async a11y() {
    const dir = profile('a11y');
    const f = fixture(); const d = todayOf(f); for (let i = 16; i < 24; i++) d.slots[i] = f.categories[3].code;
    fs.writeFileSync(trackerPath(dir), JSON.stringify(f));
    const app = await launch(dir);
    const probe = `
      const visible = e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden'; };
      const name = e => (e.getAttribute('aria-label') || e.getAttribute('title') || e.textContent || '').trim();
      const controls = [...document.querySelectorAll('button, [role=button], a[href], input, select, textarea')].filter(visible);
      const unnamed = controls.filter(e => !name(e) && !(e.labels && e.labels.length) && !e.getAttribute('placeholder') && !e.getAttribute('aria-labelledby'));
      const slot = document.querySelector('.time-grid .slot');
      const clickableDivs = [...document.querySelectorAll('div[data-view], div[data-action], span[data-action], div[onclick]')].filter(visible).length;
      return { controls: controls.length, unnamed: unnamed.length, unnamedSample: unnamed.slice(0, 6).map(e => e.outerHTML.slice(0, 110)), lang: document.documentElement.lang || null, cell: slot ? { tag: slot.tagName, role: slot.getAttribute('role'), tabindex: slot.getAttribute('tabindex'), label: slot.getAttribute('aria-label') || slot.getAttribute('title') } : null, gridRole: document.querySelector('.time-grid')?.getAttribute('role') || null, clickableDivs, landmarks: document.querySelectorAll('main, nav, [role=main], [role=navigation]').length };`;
    const out = {};
    for (const view of ['tracker', 'monthly', 'dashboard']) { await app.run(`await switchView('${view}'); await new Promise(r => setTimeout(r, 400)); return true`); out[view] = await app.run(probe); }
    await app.run(`await openSettings('general'); await new Promise(r => setTimeout(r, 400)); return true`);
    out.settings = await app.run(probe);
    // Tab from the top of the page: where does focus go, and is it visible?
    await app.run(`await switchView('tracker'); document.activeElement?.blur(); return true`);
    const stops = [];
    for (let i = 0; i < 14; i++) {
      await app.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
      await app.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
      stops.push(await app.run(`const e = document.activeElement; const s = getComputedStyle(e); return (e.tagName + ' ' + (e.getAttribute('aria-label') || e.getAttribute('title') || e.textContent || e.id || '').trim().slice(0, 28) + (s.outlineStyle !== 'none' || s.boxShadow !== 'none' ? '' : ' [no focus ring]'))`));
    }
    // Arrow keys and typing a code in the grid.
    const keyboardEdit = await app.run(`await selectSlots(localDateKey(), 30, 30); return true`).then(async () => {
      for (const key of ['ArrowRight', 'ArrowRight']) { await app.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code: key, windowsVirtualKeyCode: 39 }); await app.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code: key, windowsVirtualKeyCode: 39 }); }
      return app.run(`return { selection: [...(typeof selectedKeys === 'function' ? selectedKeys() : [])].slice(0, 4), active: document.activeElement?.className?.slice?.(0, 60) || document.activeElement?.tagName }`);
    }).catch(e => ({ error: String(e).slice(0, 160) }));
    const contrast = await app.run(`
      const lum = c => { const [r, g, b] = c.match(/[\\d.]+/g).slice(0, 3).map(v => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }); return .2126 * r + .7152 * g + .0722 * b; };
      const bgOf = e => { for (; e; e = e.parentElement) { const b = getComputedStyle(e).backgroundColor; if (b && !/rgba\\(0, 0, 0, 0\\)|transparent/.test(b)) return b; } return 'rgb(30,30,30)'; };
      const ratio = e => { const a = lum(getComputedStyle(e).color), b = lum(bgOf(e)); return Math.round((Math.max(a, b) + .05) / (Math.min(a, b) + .05) * 10) / 10; };
      const pick = sel => [...document.querySelectorAll(sel)].filter(e => e.textContent.trim() && e.getBoundingClientRect().width).slice(0, 1).map(e => ({ sel, text: e.textContent.trim().slice(0, 30), ratio: ratio(e), px: parseFloat(getComputedStyle(e).fontSize) }))[0];
      return ['.nav-button', '.nav-section, .nav-heading, .sidebar h3', '#save-state', '.hour-label, .time-head span, .grid-head span', '.day-label, .row-label', '.rail-hint, .activity-hint, .panel-foot', '.tile-sub, .tile small, .muted'].map(pick).filter(Boolean);`).catch(e => ({ error: String(e).slice(0, 160) }));
    await app.stop();
    return { probes: out, tabStops: stops, keyboardEdit, contrast, pageErrors: app.errors.slice(0, 5) };
  },

  // Five years of fully logged days.
  async large() {
    const dir = profile('large');
    const codes = starter.categories.filter(c => c.code !== 'X').map(c => c.code);
    let seed = 7; const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
    const days = [];
    for (let n = 1; n <= 1825; n++) {
      const slots = [], notes = Array(48).fill(null);
      for (let i = 0; i < 48; i++) slots.push(i < 14 ? codes[0] : codes[Math.floor(rnd() * codes.length)]);
      if (n % 3 === 0) notes[20] = `note for day ${n}: a sentence of ordinary length about what happened.`;
      days.push({ date: addDays(today, -n), slots, notes, mood: n % 5 - 2 });
    }
    const f = fixture(days);
    fs.writeFileSync(trackerPath(dir), JSON.stringify(f));
    const bytes = fs.statSync(trackerPath(dir)).size;
    const app = await launch(dir, { CHRONO_TRACE_MAIN_THREAD: '1' });
    await wait(3000); // older history arrives after the first paint
    const loaded = await app.run(`return { days: state.days.length, hours: Core.hours(state.days), fullHistory: !Storage.historyFrom?.() }`);
    const timings = {};
    for (const view of ['tracker', 'monthly', 'range', 'dashboard', 'analysis', 'notes', 'review']) {
      timings[view] = await app.run(`const t = performance.now(); await switchView('${view}'); await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))); return Math.round(performance.now() - t)`);
    }
    timings['dashboard, All Time'] = await app.run(`await switchView('dashboard'); const t = performance.now(); selectedPeriod = 'All Time'; render(); await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))); return Math.round(performance.now() - t)`);
    const allTime = await app.run(`const b = document.querySelector('.ovd-bars'); return b ? { bars: b.children.length, scrollWidth: b.scrollWidth, clientWidth: b.clientWidth, overflows: b.scrollWidth > b.clientWidth + 1, range: document.querySelector('.page-sub, .ov-range, header small')?.textContent || null } : null`);
    const allTimeShot = await app.shot('large-overview-all-time');
    timings['stringify whole tracker'] = await app.run(`const t = performance.now(); JSON.stringify(state); return Math.round(performance.now() - t)`);
    await app.run(`await switchView('tracker'); return true`);
    const saves = [];
    for (let i = 0; i < 5; i++) { const t = Date.now(); await setCell(app, 30 + i, codes[1]); await waitSaved(app, 15000); saves.push(Date.now() - t); await wait(300); }
    const memory = JSON.parse(execFileSync('powershell', ['-NoProfile', '-Command', `$p=Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -eq ${app.child.pid} -or ($_.Name -eq 'msedgewebview2.exe' -and $_.CommandLine -like '*${path.basename(dir)}*') }; @{ processes=$p.Count; workingSetMB=[math]::Round(($p | Measure-Object WorkingSetSize -Sum).Sum/1MB) } | ConvertTo-Json`]).toString());
    const log = readLog(dir);
    const stamp = re => { const m = log.split('\n').find(l => re.test(l)); return m ? Date.parse(m.slice(0, 24)) : null; };
    const launchAt = stamp(/ launch pid=/), readyAt = stamp(/page ready/);
    const stored = readTracker(dir);
    await app.stop();
    return { trackerBytes: bytes, storedDays: stored.days.length, loaded, cdpReadyMs: app.readyMs, launchToPageReadyMs: launchAt && readyAt ? readyAt - launchAt : null, viewSwitchMs: timings, overviewAllTime: allTime, overviewAllTimeScreenshot: allTimeShot, editToSavedMs: saves, rustSaveMs: log.split('\n').filter(l => /save .* took/.test(l)).map(l => Number(/took (\d+) ms/.exec(l)[1])), mainThreadStallsMs: log.split('\n').filter(l => /stalled/.test(l)).map(l => Number(/stalled (\d+)/.exec(l)[1])), memory, backups: fs.existsSync(path.join(dir, 'backups')) ? fs.readdirSync(path.join(dir, 'backups')).filter(n => !n.endsWith('.manifest.json')).length : 0, pageErrors: app.errors.slice(0, 5) };
  },
};
function state_code(data) { return data.categories.find(c => c.code !== 'X' && c.active !== false).code; }

(async () => {
  console.log(`exe: ${exe}\nwork folder: ${work}`);
  for (const [name, fn] of Object.entries(checks)) {
    if (only.length && !only.includes(name)) continue;
    process.stdout.write(`${name} … `);
    try { results.checks[name] = await fn(); console.log('done'); }
    catch (error) { results.checks[name] = { error: String(error?.stack || error).slice(0, 600) }; console.log('ERROR ' + String(error).slice(0, 200)); }
  }
  const out = path.join(__dirname, flag('--out') || 'runtime-results.json');
  let previous = {};
  if (only.length) { try { previous = JSON.parse(fs.readFileSync(out, 'utf8')).checks || {}; } catch {} }
  results.checks = { ...previous, ...results.checks };
  fs.writeFileSync(out, JSON.stringify(results, null, 2));
  console.log(`results: ${out}`);
  process.exit(0);
})();
