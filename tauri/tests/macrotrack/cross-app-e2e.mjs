// End-to-end: Chronus panel + MacroTrack sharing one TEST copy of macrotrack-data.json.
// Never touches %APPDATA%\MacroTrack or %APPDATA%\Chrono.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
const require = createRequire(import.meta.url);
const T = 'C:\\Users\\WIN11~1\\AppData\\Local\\Temp\\mtx';
const MT_DIR = 'C:\\Users\\Win 11\\Downloads\\projects\\macrotrack';
const CH_EXE = 'C:\\Users\\Win 11\\Downloads\\projects\\chrono-app\\tauri\\src-tauri\\target\\debug\\Chrono.exe';
const REAL = 'G:\\My Drive\\Projects\\MacroTrack\\macrotrack-data.json';
const { validateState } = require(path.join(MT_DIR, 'state-validation.js'));
const MP = 9400 + Math.floor(Math.random() * 300),
  CP = MP + 400;
const RUN = String(Date.now());
const mtProfile = path.join(T, 'mt-profile-' + RUN),
  chProfile = path.join(T, 'ch-profile-' + RUN);
for (const d of [mtProfile, chProfile]) {
  fs.rmSync(d, { recursive: true, force: true });
  fs.mkdirSync(d, { recursive: true });
}
fs.copyFileSync(REAL, path.join(mtProfile, 'macrotrack-data.json'));
fs.writeFileSync(path.join(mtProfile, 'macrotrack-config.json'), JSON.stringify({ deviceId: 'e2e-macrotrack' }));
const originalRaw = fs.readFileSync(REAL, 'utf8');
const original = JSON.parse(originalRaw);
const file = path.join(mtProfile, 'macrotrack-data.json');
const disk = () => JSON.parse(fs.readFileSync(file, 'utf8'));
const wait = ms => new Promise(r => setTimeout(r, ms));
const d0 = new Date();
const day = `${d0.getFullYear()}-${String(d0.getMonth() + 1).padStart(2, '0')}-${String(d0.getDate()).padStart(2, '0')}`;
const J = JSON.stringify;
const results = [];
const check = (label, ok, info = '') => {
  results.push([ok, label]);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${ok ? '' : '  ' + info}`);
};

async function cdp(port, match) {
  let target;
  for (let i = 0; i < 100 && !target; i++) {
    try {
      target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(t => t.type === 'page' && match(t));
    } catch {}
    if (!target) await wait(300);
  }
  if (!target) throw new Error('no page on port ' + port);
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise(r => ws.addEventListener('open', r));
  let id = 0;
  const waits = new Map();
  ws.addEventListener('message', m => {
    const d = JSON.parse(m.data);
    if (d.id && waits.has(d.id)) {
      waits.get(d.id)(d);
      waits.delete(d.id);
    }
  });
  const send = (method, params = {}) =>
    new Promise(r => {
      const i = ++id;
      waits.set(i, r);
      ws.send(J({ id: i, method, params }));
    });
  return {
    eval: async expr => {
      const r = await send('Runtime.evaluate', {
        expression: `(async () => { ${expr} })()`,
        awaitPromise: true,
        returnByValue: true,
      });
      if (r.result?.exceptionDetails)
        throw new Error(r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text);
      return r.result?.result?.value;
    },
    shot: async name => {
      const r = await send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(path.join(T, name + '.png'), Buffer.from(r.result.data, 'base64'));
    },
  };
}
const otherDays = log => J(Object.fromEntries(Object.entries(log).filter(([k]) => k !== day)));

const mt = spawn(
  path.join(MT_DIR, 'node_modules', 'electron', 'dist', 'electron.exe'),
  [MT_DIR, '--remote-debugging-port=' + MP],
  { env: { ...process.env, MACROTRACK_USER_DATA: mtProfile }, stdio: 'ignore' },
);
const ch = spawn(CH_EXE, [], {
  env: {
    ...process.env,
    CHRONO_TEST_USER_DATA: chProfile,
    MACROTRACK_USER_DATA: mtProfile,
    CHRONO_TEST_WIDTH: '1440',
    CHRONO_TEST_HEIGHT: '900',
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-port=' + CP,
  },
  stdio: 'ignore',
});
try {
  const M = await cdp(MP, t => /index\.html/.test(t.url));
  const C = await cdp(CP, t => !/devtools/.test(t.url));
  await wait(6000);
  check('MacroTrack opened the test copy', (await M.eval('return S.onboarded')) === true);

  // 1. Log food from the Chronus panel.
  await C.eval(
    `document.getElementById('toggle-macro').click(); await new Promise(r => setTimeout(r, 1500)); return true`,
  );
  check('Chronus panel shows the test data', await C.eval(`return !!document.querySelector('.mt-summary')`));
  await C.eval(`document.querySelector('[data-act=add]').click(); await new Promise(r => setTimeout(r, 300));
    const q = document.getElementById('mt-q'); q.value = 'banana'; q.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise(r => setTimeout(r, 400)); document.querySelector('[data-food]').click(); await new Promise(r => setTimeout(r, 300));
    document.querySelector('[data-act=log]').click(); await new Promise(r => setTimeout(r, 1500)); return true`);
  await C.shot('chronus-after-log');
  let d = disk();
  const banana = (d.log[day] || []).find(e => !e.quick && /banana/i.test(e.food.name));
  check('Chronus wrote the entry into the file', !!banana);
  check(
    'Chronus kept every earlier entry',
    Object.values(d.log).flat().length === Object.values(original.log).flat().length + 1,
  );

  // 2. MacroTrack notices and merges it in.
  await wait(6000);
  check(
    'MacroTrack picked up the Chronus entry',
    await M.eval(`return (S.log[${J(day)}] || []).some(e => e.id === ${J(banana?.id)})`),
  );
  d = disk();
  check(
    'MacroTrack re-saved it as its own (so it syncs)',
    d.savedBy === 'e2e-macrotrack' && (d.log[day] || []).some(e => e.id === banana?.id),
    `savedBy=${d.savedBy}`,
  );
  await M.shot('macrotrack-after-merge');

  // 3. MacroTrack logs something; Chronus shows it after a reload.
  await M.eval(
    `addEntry(${J(day)}, { id: 'mt-e2e-1', quick: true, name: 'From MacroTrack', kcal: 321, p: 10, f: 10, c: 40, fib: 0, time: '13:00' }); return true`,
  );
  await wait(1500);
  await C.eval(
    `document.querySelector('[data-act=refresh]').click(); await new Promise(r => setTimeout(r, 1500)); return true`,
  );
  check(
    'Chronus shows food logged in MacroTrack',
    await C.eval(
      `return [...document.querySelectorAll('.mt-entry .th-title')].some(e => e.textContent === 'From MacroTrack')`,
    ),
  );

  // 4. Both apps change the file at the same moment.
  await Promise.all([
    M.eval(
      `addEntry(${J(day)}, { id: 'mt-e2e-2', quick: true, name: 'Race MacroTrack', kcal: 100, p: 0, f: 0, c: 25, fib: 0, time: '15:00' }); return true`,
    ),
    C.eval(
      `await window.__TAURI__.core.invoke('macro_apply', { ops: [{ op: 'add', date: ${J(day)}, entry: { id: 'ch-e2e-2', quick: true, name: 'Race Chronus', kcal: 200, p: 0, f: 0, c: 50, fib: 0, time: '15:01' } }] }); return true`,
    ),
  ]);
  await wait(7000);
  d = disk();
  const ids = (d.log[day] || []).map(e => e.id);
  check(
    'Simultaneous writes: nothing lost on disk',
    ['mt-e2e-2', 'ch-e2e-2', 'mt-e2e-1', banana?.id].every(x => ids.includes(x)),
    ids.join(','),
  );
  check(
    'Simultaneous writes: MacroTrack shows both',
    await M.eval(
      `const l = (S.log[${J(day)}] || []).map(e => e.id); return l.includes('mt-e2e-2') && l.includes('ch-e2e-2')`,
    ),
  );

  // 5. Delete from Chronus; MacroTrack follows.
  await C.eval(`document.querySelector('[data-act=refresh]').click(); await new Promise(r => setTimeout(r, 1200));
    const row = [...document.querySelectorAll('.mt-entry')].find(r => /banana/i.test(r.textContent));
    row.querySelector('[data-expand]').click(); await new Promise(r => setTimeout(r, 300));
    document.querySelector('[data-del]').click(); await new Promise(r => setTimeout(r, 1500)); return true`);
  await wait(6000);
  check('Delete in Chronus reaches the file', !(disk().log[day] || []).some(e => e.id === banana?.id));
  check(
    'Delete in Chronus reaches MacroTrack',
    await M.eval(`return !(S.log[${J(day)}] || []).some(e => e.id === ${J(banana?.id)})`),
  );
  await C.shot('chronus-final');
  await M.shot('macrotrack-final');
  let valid = true;
  try {
    validateState(disk());
  } catch (e) {
    valid = false;
    console.log(e.message);
  }
  check('File still passes MacroTrack validation', valid);
  check('Earlier days untouched', otherDays(disk().log) === otherDays(original.log));
  check('Real data file untouched', fs.readFileSync(REAL, 'utf8') === originalRaw);
} catch (e) {
  check('run', false, String(e.stack || e));
} finally {
  mt.kill();
  ch.kill();
}
const failed = results.filter(r => !r[0]).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
