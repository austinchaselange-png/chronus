// Makes sure a browser (or app) a test script started is gone, with its throwaway folders,
// however the script ends: normally, by process.exit, by an uncaught error or by Ctrl+C.
// Scripts used to leave their browser profile in %TEMP%: some never deleted it, others only on
// the happy path and often while the browser still held its files. At roughly 130 MB each,
// 90 of them filled the disk (2026-11-21). Stray headless browser processes were found too.
//
//   const cleanUp = cleanUpOnExit(browser, profile, otherScratchDir);
//
// The returned function can also be called early; it only runs once.
import { spawnSync } from 'node:child_process';
import { rmSync } from 'node:fs';

const pause = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

export function cleanUpOnExit(child, ...dirs) {
  let done = false;
  const cleanUp = () => {
    if (done) return;
    done = true;
    // The whole process tree, not just the process the script started, so nothing is left
    // holding the profile open.
    if (child?.pid && child.exitCode === null) {
      if (process.platform === 'win32')
        spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
      else
        try {
          child.kill('SIGKILL');
        } catch {}
    }
    // Windows keeps the profile's files locked for a moment after the processes end.
    for (const dir of dirs.filter(Boolean))
      for (let attempt = 0; attempt < 20; attempt++)
        try {
          rmSync(dir, { recursive: true, force: true });
          break;
        } catch {
          pause(250);
        }
  };
  process.on('exit', cleanUp);
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK'])
    process.on(signal, () => {
      cleanUp();
      process.exit(130);
    });
  return cleanUp;
}
