// Soak test for a release build (final audit, 2026-12-05): runs Chronus on a test profile for
// a while, sends it `--log` and `--things` now and then the way a ChatGPT dot does (handed to
// the running copy: CHRONO_TEST_SINGLE_INSTANCE=1 gives the test profile a one-copy rule of its
// own, so nothing can reach the real Chronus), and records memory at the start and the end.
// At the end every request must have exactly one receipt, the tracker must be whole, and the
// startup log must have no errors.
//
//   node tauri/tests/soak.cjs <profile folder> [--minutes 60] [--exe path]
//
// The profile folder may hold a copy of a real time-tracker.json (never the live one).
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');

const args = process.argv.slice(2);
const flag = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
const profile = path.resolve(args[0] || '');
const minutes = Number(flag('--minutes', 60));
const exe = flag('--exe', path.join(__dirname, '..', 'src-tauri', 'target', 'release', 'Chrono.exe'));
if (!args[0] || !fs.existsSync(profile)) throw new Error('Give a test profile folder.');
if (/\\AppData\\Roaming\\Chrono\b/i.test(profile)) throw new Error('Never the live data folder.');
const env = { ...process.env, CHRONO_TEST_USER_DATA: profile, CHRONO_TEST_SINGLE_INSTANCE: '1' };
const wait = ms => new Promise(r => setTimeout(r, ms));
const stamp = () => new Date().toISOString().slice(11, 19);

/** Working set (MB) of Chrono.exe for this profile and its WebView2 processes. */
function memory(pid) {
  const script = `$p = Get-CimInstance Win32_Process; $ids = @(${pid}); do { $n = $ids.Count; $ids = @($ids + @($p | Where-Object { $ids -contains $_.ParentProcessId } | ForEach-Object { $_.ProcessId }) | Select-Object -Unique) } while ($ids.Count -ne $n); [math]::Round(($p | Where-Object { $ids -contains $_.ProcessId } | Measure-Object WorkingSetSize -Sum).Sum / 1MB, 1)`;
  return Number(execFileSync('powershell', ['-NoProfile', '-Command', script]).toString().trim());
}
const receipts = () => {
  try {
    return fs.readFileSync(path.join(profile, 'assistant', 'receipts.md'), 'utf8');
  } catch {
    return '';
  }
};

(async () => {
  const app = spawn(exe, [], { env, stdio: 'ignore' });
  await wait(15000);
  const start = memory(app.pid);
  console.log(`${stamp()} started pid ${app.pid}, ${start} MB`);
  const tracker = JSON.parse(fs.readFileSync(path.join(profile, 'time-tracker.json'), 'utf8'));
  const name = tracker.categories.find(c => c.active !== false && c.code !== 'X')?.name || 'Work';
  const sent = [];
  const end = Date.now() + minutes * 60000;
  let n = 0;
  while (Date.now() < end) {
    const id = `soak${n}`;
    const hour = 1 + (n % 10);
    const request =
      n % 4 === 3
        ? ['--things', 'add Soak test to-do', '--id', id]
        : ['--log', `yesterday ${hour}-${hour + 1}am ${name}`, '--id', id];
    await new Promise(r => spawn(exe, request, { env, stdio: 'ignore' }).once('exit', r));
    sent.push(id);
    n++;
    if (app.exitCode !== null) break;
    await wait(Math.min(120000, Math.max(5000, end - Date.now())));
  }
  await wait(10000);
  const finish = app.exitCode === null ? memory(app.pid) : null;
  const text = receipts();
  const counts = sent.map(id => text.split('\n').filter(l => l.includes(`[${id}]`)).length);
  const missing = sent.filter((_, i) => counts[i] === 0).filter(id => Number(id.slice(4)) >= n - 40);
  const doubled = sent.filter((_, i) => counts[i] > 1);
  const saved = JSON.parse(fs.readFileSync(path.join(profile, 'time-tracker.json'), 'utf8'));
  const dates = saved.days.map(d => d.date);
  const log = fs.readFileSync(path.join(profile, 'startup.log'), 'utf8');
  const problems = log.split('\n').filter(l => /panic|renderer error|failed|did not exit cleanly/.test(l));
  const result = {
    minutes,
    requests: sent.length,
    alive: app.exitCode === null,
    memoryMB: { start, end: finish },
    receiptsMissing: missing,
    receiptsDoubled: doubled,
    days: dates.length,
    datesUnique: new Set(dates).size === dates.length,
    logProblems: problems.slice(0, 10),
    logBytes: Buffer.byteLength(log),
  };
  result.passed =
    result.alive &&
    !missing.length &&
    !doubled.length &&
    result.datesUnique &&
    !problems.length &&
    finish < start * 2 + 100;
  console.log(JSON.stringify(result, null, 2));
  if (app.exitCode === null) app.kill();
  process.exit(result.passed ? 0 : 1);
})().catch(error => {
  console.error(error);
  process.exit(1);
});
