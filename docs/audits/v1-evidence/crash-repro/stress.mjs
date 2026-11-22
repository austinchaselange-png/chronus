// Crash reproduction for Chronus (audit 2026-11-21, C-01): hammers native paths in a
// built Chrono.exe on a throwaway profile (CHRONO_TEST_USER_DATA). Never touches
// %APPDATA%\Chrono and never writes the system clipboard (reads only).
//
//   node stress.mjs <exe> <emptyProfileDir> <phase> <seconds>
//
// Phases: tray, clipboard, window, events, mixed, trayopen (opens the real tray menu,
// uses traymenu.ps1), and pairs: tw te tc cw ce we, plus controls tcs (tray + one-at-a-time
// clipboard reads) and to (tray + concurrent non-clipboard commands).
// 1.1.0 (241d17f) dies with 0xc0000374 in round 1-2 of `tc`, `ce` and `mixed`; a build that
// serialises clipboard access survives them. Prints one JSON line: alive, exitInfo, stats.
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';

const [exe, profile, phase = 'mixed', secs = '120'] = process.argv.slice(2);
const port = 9300 + Math.floor(Math.random() * 500);
fs.mkdirSync(profile, { recursive: true });
const wait = ms => new Promise(r => setTimeout(r, ms));

const child = spawn(exe, [], {
  env: {
    ...process.env,
    CHRONO_TEST_USER_DATA: profile,
    CHRONO_TEST_WIDTH: '1280',
    CHRONO_TEST_HEIGHT: '800',
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}`,
  },
  stdio: 'ignore',
});
let exitInfo = null;
child.on('exit', (code, signal) => {
  exitInfo = {
    code,
    hex: code != null ? '0x' + (code >>> 0).toString(16) : null,
    signal,
    at: new Date().toISOString(),
  };
});

let target;
for (let i = 0; i < 300 && !target; i++) {
  await wait(100);
  try {
    const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    target = list.find(t => t.type === 'page' && /tauri\.localhost/.test(t.url));
  } catch {}
}
if (!target) {
  console.log(JSON.stringify({ phase, error: 'no CDP page', exitInfo }));
  child.kill();
  process.exit(2);
}
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((res, rej) => ((ws.onopen = res), (ws.onerror = rej)));
let id = 0;
const pending = new Map();
ws.onmessage = e => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) {
    pending.get(m.id)(m);
    pending.delete(m.id);
  }
};
ws.onclose = () => pending.forEach(fn => fn({ error: { message: 'socket closed' } }));
// Once the app has died the socket is closed: answer at once instead of waiting forever,
// so the loop sees exitInfo and reports the crash.
const send = (method, params = {}) =>
  new Promise(res => {
    if (ws.readyState !== WebSocket.OPEN) return res({ error: { message: 'socket closed' } });
    const n = ++id;
    pending.set(n, res);
    ws.send(JSON.stringify({ id: n, method, params }));
  });
// Keeps Node alive until the exit handler and the loop have run.
setInterval(() => {}, 1000);
const run = async code => {
  const r = await send('Runtime.evaluate', { expression: code, awaitPromise: true, returnByValue: true });
  if (r.error) throw new Error(r.error.message);
  if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description);
  return r.result?.result?.value;
};

// Wait for the page to be ready.
for (let i = 0; i < 100; i++) {
  if (await run('typeof state !== "undefined" && !!state?.days').catch(() => false)) break;
  await wait(200);
}

// Posts window messages Windows sends around sleep/resume and display changes to this process's windows.
function postResumeMessages(pid) {
  const ps = `
Add-Type -Namespace W -Name U -MemberDefinition @'
[DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc f, System.IntPtr l);
public delegate bool EnumProc(System.IntPtr h, System.IntPtr l);
[DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(System.IntPtr h, out uint p);
[DllImport("user32.dll")] public static extern bool PostMessageW(System.IntPtr h, uint m, System.IntPtr w, System.IntPtr l);
[DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern uint RegisterWindowMessageW(string s);
'@
$tc = [W.U]::RegisterWindowMessageW('TaskbarCreated'); $n = 0
$cb = [W.U+EnumProc]{ param($h,$l) $p=0; [void][W.U]::GetWindowThreadProcessId($h,[ref]$p); if ($p -eq ${pid}) {
  foreach ($m in @(@(0x218,0x7),@(0x218,0x12),@(0x7E,0x20),@(0x1A,0),@(0x31A,0),@($tc,0))) { [void][W.U]::PostMessageW($h,[uint32]$m[0],[IntPtr]$m[1],[IntPtr]0); $script:n++ } }; $true }
[void][W.U]::EnumWindows($cb,[IntPtr]::Zero); $n`;
  try {
    return Number(execFileSync('powershell', ['-NoProfile', '-Command', ps], { encoding: 'utf8' }).trim());
  } catch {
    return -1;
  }
}

const trayJs = `(async () => { const cats = state.categories.filter(c => c.active); let n = 0;
  for (let i = 0; i < 25; i++) { const k = 1 + Math.floor(Math.random() * 8);
    const items = [...cats].sort(() => Math.random() - 0.5).slice(0, k).map(c => ({ code: c.code, name: c.name + ' ' + Math.random().toString(36).slice(2, 6) }));
    await __TAURI__.core.invoke('tray_set_recent', { items }); n++; } return n; })()`;
// trayopen: traymenu.ps1 opens the real tray menu (as a right-click would) and closes it
// with Esc, again and again, while the page swaps the menu as fast as it can.
if (phase === 'trayopen') {
  const { spawn: sp } = await import('node:child_process');
  const ps = sp(
    'powershell',
    [
      '-NoProfile',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      (await import('node:url')).fileURLToPath(new URL('./traymenu.ps1', import.meta.url)),
      '-ProcId',
      String(child.pid),
      '-Seconds',
      String(secs),
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  );
  let psOut = '';
  ps.stdout.on('data', d => (psOut += d));
  ps.stderr.on('data', d => (psOut += d));
  const psDone = new Promise(r => ps.on('exit', r));
  const st = { swaps: 0, errors: 0 };
  let done = false;
  psDone.then(() => (done = true));
  while (!done && !exitInfo) {
    await run(trayJs)
      .then(n => (st.swaps += Number(n) || 0))
      .catch(() => st.errors++);
  }
  await psDone;
  await wait(1500);
  console.log(
    JSON.stringify({ phase, secs: Number(secs), alive: !exitInfo, exitInfo, st, menu: psOut.trim() }, null, 1),
  );
  if (!exitInfo) child.kill();
  process.exit(0);
}
const deadline = Date.now() + Number(secs) * 1000;
const stats = { rounds: 0, invokes: 0, errors: 0, resumePosts: 0 };
const clipJs = `(async () => { const ps = []; for (let i = 0; i < 40; i++) ps.push(__TAURI__.core.invoke('clipboard_read').catch(() => null));
  await Promise.all(ps); return ps.length; })()`;
const clipSeqJs = `(async () => { let n = 0; for (let i = 0; i < 40; i++) { await __TAURI__.core.invoke("clipboard_read").catch(() => null); n++; } return n; })()`;
const otherJs = `(async () => { const ps = []; for (let i = 0; i < 40; i++) ps.push(__TAURI__.core.invoke("recovery_data_path").catch(() => null), __TAURI__.core.invoke("app_sense_get", { from: "2026-11-01", to: "2026-11-30" }).catch(() => null)); await Promise.all(ps); return ps.length; })()`;
const windowJs = `(async () => { const a = ['zoom','zoom','on-top','on-top','minimize']; let n = 0;
  for (const x of a) { await __TAURI__.core.invoke('window_control', { action: x }); n++; }
  await __TAURI__.window.getCurrentWindow().unminimize(); await __TAURI__.window.getCurrentWindow().show(); return n; })()`;
const eventsJs = `(async () => { let n = 0; const w = __TAURI__.window.getCurrentWindow();

  dispatchEvent(new Event('focus')); document.dispatchEvent(new Event('visibilitychange'));
  await __TAURI__.core.invoke('app_set_appearance', { value: Math.random() < 0.5 ? 'dark' : 'light' }); n++;
  return n; })()`;

const phases = {
  tray: [trayJs],
  clipboard: [clipJs],
  window: [windowJs],
  events: [eventsJs],
  mixed: [trayJs, clipJs, windowJs, eventsJs],
  tw: [trayJs, windowJs],
  te: [trayJs, eventsJs],
  tc: [trayJs, clipJs],
  cw: [clipJs, windowJs],
  ce: [clipJs, eventsJs],
  we: [windowJs, eventsJs],
  tcs: [trayJs, clipSeqJs],
  to: [trayJs, otherJs],
  c1: [clipSeqJs],
};
const list = phases[phase];
while (Date.now() < deadline && !exitInfo) {
  stats.rounds++;
  const jobs = list.map(js =>
    run(js)
      .then(n => (stats.invokes += Number(n) || 0))
      .catch(() => stats.errors++),
  );
  if (['events', 'mixed', 'te', 'ce', 'we'].includes(phase)) {
    const n = postResumeMessages(child.pid);
    if (n > 0) stats.resumePosts += n;
  }
  await Promise.all(jobs);
}
await wait(1500);
const alive = !exitInfo;
const log = fs.existsSync(`${profile}/startup.log`)
  ? fs.readFileSync(`${profile}/startup.log`, 'utf8').split('\n').slice(-6)
  : [];
console.log(JSON.stringify({ phase, secs: Number(secs), alive, exitInfo, stats, logTail: log }, null, 1));
try {
  ws.close();
} catch {}
if (alive) child.kill();
process.exit(0);
