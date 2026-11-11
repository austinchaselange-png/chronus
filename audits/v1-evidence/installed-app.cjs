'use strict';
// Chronus v1 release checks: drives an INSTALLED copy of the app (started from its
// shortcut or its exe, with its normal data folder) over WebView2's DevTools port.
// Meant for the installer test build, whose data folder is %APPDATA%\ChronusInstallerTest.
// It refuses to run against a data folder named "Chrono" (the real tracker).
//
//   node installed-app.cjs --start "<shortcut.lnk or .exe>" --port 9555 --do info,log,shot:<file.png>
//   node installed-app.cjs --port 9555 --do info          (attach to the copy already started that way)
//
// Actions: info   what the page shows (version, days, hours, today's cells, data folder)
//          log    log 09:00–11:00 today as the first activity, with a note, and wait for "Saved"
//          dismiss  press "Got it" on the first-run card and wait for "Saved"
//          shot:<file>  save a picture of the page
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const args = process.argv.slice(2);
const flag = name => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
const port = Number(flag('--port') || 9555);
const startTarget = flag('--start');
const actions = (flag('--do') || 'info').split(',');
const wait = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  if (startTarget) {
    // "start" goes through the Windows shell, exactly like double-clicking the shortcut.
    spawn('cmd', ['/c', 'start', '""', startTarget], { env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}` }, stdio: 'ignore', windowsVerbatimArguments: false, detached: true }).unref();
  }
  let target = null;
  for (let i = 0; i < 300 && !target; i++) {
    await wait(100);
    try { target = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find(t => t.type === 'page' && /tauri\.localhost/.test(t.url)); } catch { /* not up yet */ }
  }
  if (!target) { console.log(JSON.stringify({ error: 'The app did not open a page (is another copy already running without the debugging port?)' })); process.exit(2); }
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  let id = 0; const pending = new Map();
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result); } };
  const send = (method, params = {}) => new Promise((resolve, reject) => { const n = ++id; pending.set(n, { resolve, reject }); ws.send(JSON.stringify({ id: n, method, params })); });
  const run = async code => { const r = await send('Runtime.evaluate', { expression: `(async () => { ${code} })()`, awaitPromise: true, returnByValue: true, userGesture: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; };
  for (let i = 0; i < 150; i++) { if (await run(`return typeof state !== 'undefined' && Boolean(state?.days) && Boolean(document.querySelector('#app').children.length)`).catch(() => false)) break; await wait(100); }
  await wait(800);

  const info = () => run(`const d = dayByDate(localDateKey()); const about = await window.__TAURI__.core.invoke('app_info'); return { version: document.querySelector('.brand-version')?.textContent, dataFolder: about.dataDir, exe: about.exe, days: state.days.length, hoursLogged: Core.hours(state.days), todayCells: d ? d.slots.map((v, i) => v ? i + ':' + v : null).filter(Boolean) : [], todayNote: d?.notes?.[18] || null, saveLabel: document.querySelector('#save-state')?.textContent, activities: state.categories.length, firstRunCard: Boolean(document.querySelector('#first-run-card')), panelButtons: ['toggle-calendar', 'toggle-things', 'toggle-macro'].filter(id => getComputedStyle(document.getElementById(id)).display !== 'none') }`);
  const first = await info();
  if (/[\\/]Chrono$/i.test(first.dataFolder)) { console.log(JSON.stringify({ error: `This copy uses the real data folder (${first.dataFolder}). Nothing was done.` })); process.exit(3); }
  const out = {};
  for (const action of actions) {
    const [verb, arg] = action.split(/:(.*)/s);
    if (verb === 'info') out.info = await info();
    else if (verb === 'log') {
      await run(`const d = dayByDate(localDateKey()); const code = state.categories.find(c => c.code !== 'X' && c.active !== false).code; for (let i = 18; i < 22; i++) d.slots[i] = code; d.notes[18] = 'installer test entry'; save(); render(); return true`);
      for (let t = 0; t < 8000; t += 100) { const s = await run(`return { pending: savePending, text: document.querySelector('#save-state')?.textContent }`); if (!s.pending && /^Saved/.test(s.text)) break; await wait(100); }
      out.afterLog = await info();
    } else if (verb === 'dismiss') {
      // Close the first-run card with its own button, as a person would.
      out.dismissed = await run(`const b = document.querySelector('.first-run-dismiss'); if (!b) return false; b.click(); return true`);
      for (let t = 0; t < 8000; t += 100) { const s = await run(`return { pending: savePending, text: document.querySelector('#save-state')?.textContent }`); if (!s.pending && /^Saved/.test(s.text)) break; await wait(100); }
    } else if (verb === 'shot') {
      const r = await send('Page.captureScreenshot', { format: 'png' });
      fs.mkdirSync(path.dirname(arg), { recursive: true });
      fs.writeFileSync(arg, Buffer.from(r.data, 'base64'));
      out.shot = arg;
    }
  }
  console.log(JSON.stringify(out, null, 1));
  ws.close();
  process.exit(0);
})().catch(e => { console.log(JSON.stringify({ error: String(e).slice(0, 300) })); process.exit(1); });
