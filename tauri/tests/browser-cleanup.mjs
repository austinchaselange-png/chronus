// Makes sure a browser (or app) a test script started is gone, with its throwaway folders,
// however the script ends: normally, by process.exit, by an uncaught error or by Ctrl+C.
// Scripts used to call browser.kill() on their last line only, so any run that failed or was
// stopped part-way left the headless browser running, and on Windows its child processes kept
// writing to the profile in %TEMP%. Hundreds piled up and filled the disk (2026-11-21).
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
    // The whole process tree: the browser's renderer and GPU processes outlive a plain kill on Windows.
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
