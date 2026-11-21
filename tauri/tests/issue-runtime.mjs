// Browser regressions for the reported issues. Uses an isolated browser profile,
// local sample/fixture data, a fake clock, and the normally loaded UI scripts.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanUpOnExit } from './browser-cleanup.mjs';

const here = dirname(fileURLToPath(import.meta.url)),
  root = resolve(here, '../ui');
const exeFlag = process.argv.indexOf('--exe'),
  nativeExe = exeFlag < 0 ? null : process.argv[exeFlag + 1];
if (exeFlag >= 0) assert.ok(nativeExe && existsSync(nativeExe), '--exe must identify a built Chronus executable');
const output = join(
  here,
  'results',
  nativeExe ? (/[\\/]debug[\\/]/i.test(nativeExe) ? 'issues-native' : 'issues-native-release') : 'issues',
);
mkdirSync(output, { recursive: true });
const mime = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
};
const server = createServer((req, res) => {
  const name = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  const file = resolve(root, '.' + (name === '/' ? '/index.html' : name));
  if (!file.startsWith(root + sep) || !existsSync(file)) {
    res.writeHead(404);
    res.end();
    return;
  }
  res.writeHead(200, { 'content-type': mime[extname(file)] || 'application/octet-stream' });
  res.end(readFileSync(file));
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const executable =
  nativeExe ||
  [
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
  ].find(existsSync);
assert.ok(executable, 'Edge or Chrome is required');
const debugPort = 9950 + Math.floor(Math.random() * 500);
const profile = mkdtempSync(join(tmpdir(), 'chronus-issues-'));
const nativeEnvironment = {
  ...process.env,
  CHRONO_TEST_USER_DATA: join(profile, 'tracker'),
  APPDATA: join(profile, 'roaming'),
  LOCALAPPDATA: join(profile, 'local'),
  MACROTRACK_USER_DATA: join(profile, 'macrotrack'),
  CHRONO_TEST_WIDTH: '1440',
  CHRONO_TEST_HEIGHT: '900',
  WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${debugPort}`,
};
if (nativeExe)
  for (const key of ['CHRONO_TEST_USER_DATA', 'APPDATA', 'LOCALAPPDATA', 'MACROTRACK_USER_DATA'])
    mkdirSync(nativeEnvironment[key], { recursive: true });
const browser = spawn(
  executable,
  nativeExe
    ? []
    : [
        '--headless=new',
        `--remote-debugging-port=${debugPort}`,
        `--user-data-dir=${profile}`,
        '--window-size=1440,900',
        'about:blank',
      ],
  { stdio: 'ignore', ...(nativeExe ? { env: nativeEnvironment } : {}) },
);
cleanUpOnExit(browser, profile);
let ws, closeNative;
const pause = ms => new Promise(r => setTimeout(r, ms));
try {
  const endpoint = `http://127.0.0.1:${debugPort}`;
  let target;
  for (let i = 0; i < 100 && !target; i++) {
    try {
      target = (await (await fetch(endpoint + '/json')).json()).find(
        t => t.type === 'page' && (!nativeExe || /tauri\.localhost/.test(t.url)),
      );
    } catch {}
    if (!target) await pause(150);
  }
  assert.ok(target, 'Browser page is available');
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r, reject) => {
    ws.addEventListener('open', r);
    ws.addEventListener('error', reject);
  });
  let id = 0;
  const pending = new Map(),
    errors = [],
    results = [];
  ws.addEventListener('message', event => {
    const data = JSON.parse(event.data);
    if (pending.has(data.id)) {
      pending.get(data.id)(data);
      pending.delete(data.id);
    }
    if (data.method === 'Runtime.exceptionThrown')
      errors.push(data.params.exceptionDetails.exception?.description || data.params.exceptionDetails.text);
    if (data.method === 'Runtime.consoleAPICalled' && data.params.type === 'error')
      errors.push(data.params.args.map(a => a.value ?? a.description).join(' '));
  });
  const send = (method, params = {}) =>
    new Promise(resolveReply => {
      const next = ++id;
      pending.set(next, resolveReply);
      ws.send(JSON.stringify({ id: next, method, params }));
    });
  const run = async code => {
    const reply = await send('Runtime.evaluate', {
      expression: `(async () => { ${code} })()`,
      awaitPromise: true,
      returnByValue: true,
    });
    if (reply.error || reply.result?.exceptionDetails)
      throw new Error(JSON.stringify(reply.error || reply.result.exceptionDetails));
    return reply.result.result.value;
  };
  if (nativeExe)
    closeNative = async () => {
      try {
        await run(`return await saveNow('Saving before test close…');`);
      } catch {}
      if (ws?.readyState === WebSocket.OPEN)
        ws.send(
          JSON.stringify({
            id: ++id,
            method: 'Runtime.evaluate',
            params: { expression: `window.desktop.windowControl('quit')` },
          }),
        );
      for (let i = 0; i < 80 && browser.exitCode === null; i++) await pause(100);
      if (browser.exitCode === null) throw new Error('Isolated native app did not close normally');
    };
  const check = async (name, code) => {
    const value = await run(code);
    assert.equal(value, true, `${name}: ${JSON.stringify(value)}`);
    results.push({ name, passed: true });
    console.log('PASS ' + name);
  };
  const shot = async name => {
    const reply = await send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(join(output, name + '.png'), Buffer.from(reply.result.data, 'base64'));
  };
  const verifyNativeAssets = async () => {
    const tree = (await send('Page.getResourceTree')).result.frameTree,
      frameId = tree.frame.id;
    const hashes = [],
      hash = bytes => createHash('sha256').update(bytes).digest('hex');
    for (const relative of readdirSync(root, { recursive: true }).filter(name => /\.(js|css|html|json)$/i.test(name))) {
      const file = relative.replaceAll('\\', '/'),
        expected = readFileSync(join(root, relative));
      if (file === 'data/initial-data.json') {
        const payload = await run(`return await window.desktop.loadInitial();`);
        assert.equal(payload.days?.length, 0, 'Bundled starter must contain zero historical day rows');
        const canonical = value =>
          JSON.stringify(
            value && typeof value === 'object'
              ? Array.isArray(value)
                ? value.map(item => JSON.parse(canonical(item)))
                : Object.fromEntries(
                    Object.keys(value)
                      .sort()
                      .map(key => [key, JSON.parse(canonical(value[key]))]),
                  )
              : value,
          );
        const expectedSha256 = hash(canonical(JSON.parse(expected))),
          embeddedSha256 = hash(canonical(payload));
        hashes.push({
          file,
          expectedSha256,
          embeddedSha256,
          comparison: 'backend starter payload canonical JSON, zero day rows',
          matches: expectedSha256 === embeddedSha256,
        });
        continue;
      }
      const url = file === 'index.html' ? tree.frame.url : new URL(file, tree.frame.url).href;
      let response = await send('Page.getResourceContent', { frameId, url });
      let content;
      if (!response.error)
        content = Buffer.from(response.result.content, response.result.base64Encoded ? 'base64' : 'utf8');
      else {
        response = await send('Network.loadNetworkResource', {
          frameId,
          url,
          options: { disableCache: true, includeCredentials: false },
        });
        const resource = response.result?.resource;
        if (resource?.success && resource.stream) {
          const chunks = [];
          let done = false;
          while (!done) {
            const part = (await send('IO.read', { handle: resource.stream })).result;
            chunks.push(Buffer.from(part.data, part.base64Encoded ? 'base64' : 'utf8'));
            done = part.eof;
          }
          await send('IO.close', { handle: resource.stream });
          content = Buffer.concat(chunks);
        }
      }
      let matches = !!content && expected.equals(content),
        comparison = 'exact bytes';
      if (content && !matches && /\.css$/.test(file)) {
        matches =
          expected.toString('utf8').replaceAll('\r\n', '\n') === content.toString('utf8').replaceAll('\r\n', '\n');
        comparison = 'CSS newlines normalized by DevTools';
        if (!matches) {
          // WebView2 DevTools returns these BOM-free stylesheet resources decoded
          // as Windows-1252; compare that exact decoding of authoritative bytes.
          matches =
            new TextDecoder('windows-1252').decode(expected).replaceAll('\r\n', '\n') ===
            content.toString('utf8').replaceAll('\r\n', '\n');
          comparison = 'CSS DevTools Windows-1252 decoding of source bytes';
        }
        if (!matches) writeFileSync(join(output, file.replaceAll('/', '__') + '.embedded.txt'), content);
      }
      if (content && !matches && file === 'index.html') {
        matches = await run(
          `const canonical = text => { const doc = new DOMParser().parseFromString(text, 'text/html'); doc.querySelectorAll('script[nonce],style[nonce]').forEach(node => node.removeAttribute('nonce')); return doc.documentElement.outerHTML; }; return canonical(${JSON.stringify(expected.toString('utf8'))}) === canonical(${JSON.stringify(content.toString('utf8'))});`,
        );
        comparison = 'HTML DOM normalized, Tauri CSP nonce attributes removed';
      }
      hashes.push({
        file,
        expectedSha256: hash(expected),
        embeddedSha256: content ? hash(content) : null,
        expectedBytes: expected.length,
        embeddedBytes: content?.length,
        comparison,
        matches,
      });
    }
    writeFileSync(join(output, 'embedded-source-check.json'), JSON.stringify({ executable, hashes }, null, 2));
    const mismatch = hashes.filter(item => !item.matches).map(item => item.file);
    assert.deepEqual(mismatch, [], 'Embedded UI must exactly match authoritative source before release verification');
    results.push({
      name: `all ${hashes.length} embedded UI files match source (strict JS, normalized HTML/CSS, backend starter JSON)`,
      passed: true,
    });
    console.log(
      `PASS all ${hashes.length} embedded UI files match source (strict JS, normalized HTML/CSS, backend starter JSON)`,
    );
  };
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Emulation.setTimezoneOverride', { timezoneId: 'America/New_York' });
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await send('Page.addScriptToEvaluateOnNewDocument', {
    source: `
    window.__chronusNow = new Date('2026-11-02T02:00:00-05:00').getTime();
    const NativeDate = Date;
    window.Date = class extends NativeDate { constructor(...args) { super(...(args.length ? args : [window.__chronusNow])); } static now() { return window.__chronusNow; } };
    const nativeInterval = window.setInterval;
    window.setInterval = function (fn, ms, ...args) { if (ms === 60000 && fn.name === 'idleTick') window.__chronusIdleTick = fn; return nativeInterval(fn, ms, ...args); };
  `,
  });
  if (nativeExe) {
    // Let the first native startup finish so reloading to install the test clock
    // does not abort in-flight IPC requests and manufacture startup errors.
    for (let i = 0; i < 100; i++) {
      if (
        await run(`return typeof state !== 'undefined' && !!state?.days && document.body.classList.contains('ready');`)
      )
        break;
      await pause(100);
    }
    await pause(500);
    await verifyNativeAssets();
    await send('Page.reload');
  } else await send('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/` });
  for (let i = 0; i < 100; i++) {
    if (
      await run(
        `return typeof state !== 'undefined' && !!state?.days && !!window.__chronusIdleTick && !!document.querySelector('.time-grid');`,
      )
    )
      break;
    await pause(100);
  }
  if (nativeExe)
    await run(
      `const core = window.__TAURI__.core, invoke = core.invoke; const wrapped = (command, args, options) => command === 'idle_seconds' ? Promise.resolve(0) : invoke(command, args, options); window.__TAURI__.core = { ...core, invoke: wrapped }; if (window.__TAURI__.core.invoke !== wrapped) throw new Error('Cannot isolate the native idle detector');`,
    );
  await check(
    'idle detector and timeline loaded',
    `return typeof window.__chronusIdleTick === 'function' && !!document.querySelector('.time-grid');`,
  );
  await run(`
    state = Core.normalize({ schemaVersion: 7, year: 2026, categories: [
      { code: 's', name: 'Sleep', group: 'Sleep', color: '#64d2ff', active: true },
      { code: 'w', name: 'Work', group: 'Productive', color: '#0a84ff', active: true }
    ], days: ['2026-11-01', '2026-11-02'].map(date => ({ date, slots: Array(48).fill(null) })), preferences: { startView: 'tracker', beta: { idle: true, idleMinutes: 30 } } });
    await switchView('tracker'); render();
    window.__chronusNow = Date.parse('2026-11-02T04:00:00-05:00'); await window.__chronusIdleTick();
    window.__chronusNow += 60000; await window.__chronusIdleTick();
  `);
  await check('away banner appears for an unlogged absence', `return !!document.querySelector('.idle-banner');`);
  await shot('away-before-fill');
  await check(
    'partial manual fill retains prompt and updates remaining hours',
    `await selectSlots('2026-11-02', 4, 4); assignSelection('w'); return !!document.querySelector('.idle-banner') && document.querySelector('.idle-banner b').textContent === '1.5 h';`,
  );
  await check(
    'manual sleep fill immediately dismisses completed away prompt',
    `await selectSlots('2026-11-02', 5, 7); assignSelection('s'); return !document.querySelector('.idle-banner') && dayByDate('2026-11-02').slots[4] === 'w';`,
  );
  await shot('away-after-manual-sleep');
  await run(
    `window.__chronusNow = Date.parse('2026-11-02T06:00:00-05:00'); await window.__chronusIdleTick(); window.__chronusNow += 60000; await window.__chronusIdleTick();`,
  );
  await check('second absence offers remaining empty cells', `return !!document.querySelector('.idle-banner');`);
  await check(
    'away Sleep action preserves earlier manual entries',
    `await selectSlots('2026-11-02', 9, 9); assignSelection('w'); document.querySelector('.idle-banner [data-idle="s"]').click(); await new Promise(r => setTimeout(r, 100)); return !document.querySelector('.idle-banner') && dayByDate('2026-11-02').slots[9] === 'w' && dayByDate('2026-11-02').slots[10] === 's' && dayByDate('2026-11-02').slots[11] === 's';`,
  );
  await check(
    'away action is one undoable edit',
    `undoEdit(); const d = dayByDate('2026-11-02'); const ok = d.slots[9] === 'w' && d.slots[10] === null && d.slots[11] === null; redoEdit(); return ok && d.slots[10] === 's' && d.slots[11] === 's';`,
  );
  await run(
    `window.__chronusNow = Date.parse('2026-11-02T08:00:00-05:00'); await selectSlots('2026-11-02', 12, 15); assignSelection('s'); await window.__chronusIdleTick(); window.__chronusNow += 60000; await window.__chronusIdleTick();`,
  );
  await check(
    'previously logged sleep suppresses a redundant away notification',
    `return !document.querySelector('.idle-banner');`,
  );
  await check(
    'manual fills remain undoable',
    `undoEdit(); return dayByDate('2026-11-02').slots.slice(12, 16).every(x => x === null);`,
  );
  await run(
    `window.__chronusNow = Date.parse('2026-11-02T10:00:00-05:00'); await window.__chronusIdleTick(); window.__chronusNow += 60000; await window.__chronusIdleTick(); await selectSlots('2026-11-02', 18, 18); assignSelection('w');`,
  );
  await check(
    'Choose selects only the first contiguous gap',
    `document.querySelector('.idle-banner [data-idle="pick"]').click(); await new Promise(r => setTimeout(r, 100)); return selection.size === 1 && selection.has('2026-11-02|17') && !document.querySelector('#floating-picker').classList.contains('hidden');`,
  );
  await check(
    'choosing an activity fills the selected gap and retains other gaps',
    `document.querySelector('#floating-picker [data-assign="s"]').click(); return dayByDate('2026-11-02').slots[17] === 's' && dayByDate('2026-11-02').slots[18] === 'w' && dayByDate('2026-11-02').slots[19] === null && !!document.querySelector('.idle-banner');`,
  );
  await check(
    'a second Choose fills the last gap without overwriting existing entries',
    `document.querySelector('.idle-banner [data-idle="pick"]').click(); await new Promise(r => setTimeout(r, 100)); document.querySelector('#floating-picker [data-assign="s"]').click(); return dayByDate('2026-11-02').slots[18] === 'w' && dayByDate('2026-11-02').slots[19] === 's' && !document.querySelector('.idle-banner');`,
  );
  await run(
    `window.__chronusNow = Date.parse('2026-11-02T12:00:00-05:00'); await window.__chronusIdleTick(); window.__chronusNow += 60000; await window.__chronusIdleTick(); render();`,
  );
  await send('Emulation.setDeviceMetricsOverride', { width: 900, height: 680, deviceScaleFactor: 1, mobile: false });
  await pause(300);
  await check(
    'minimum desktop size keeps timeline and away action visible',
    `const banner = document.querySelector('.idle-banner'), r = banner?.getBoundingClientRect(), grid = document.querySelector('.time-grid'); return !!r && r.left >= 0 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1 && r.top >= 0 && grid.clientWidth > 0 && document.documentElement.scrollWidth <= innerWidth + 1;`,
  );
  await shot('away-minimum-900x680');
  await run(`document.querySelector('.idle-banner [data-idle="x"]').click();`);
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  for (const [label, date, offset] of [
    ['fall', '2026-11-01', '-05:00'],
    ['spring', '2026-03-08', '-04:00'],
  ]) {
    await run(`
      window.__chronusNow = Date.parse('${date}T08:00:00${offset}');
      state = Core.normalize({ schemaVersion: 7, year: 2026, categories: [{ code: 'w', name: 'Work', group: 'Productive', color: '#0a84ff', active: true }],
        days: [{ date: '${date}', slots: Array(48).fill(null) }], preferences: { startView: 'tracker', beta: { idle: false }, calendarOnTimeline: true } });
      window.ChronoCalendar.connected = () => true;
      window.ChronoCalendar.ensure = () => Promise.resolve();
      window.ChronoCalendar.events = () => [{ id: 'dst-${label}', calendarId: 'fixture', title: 'DST fixture 9–10 AM', color: '#4285f4', start: '${date}T09:00:00${offset}', end: '${date}T10:00:00${offset}' }];
      await switchView('tracker'); render(); window.ChronoTimelineEvents.refresh(); await new Promise(r => setTimeout(r, 200));
      document.querySelector('.grid-row[data-grid-date="${date}"]').scrollIntoView({ block: 'center' });
    `);
    await check(
      `${label} DST event paints the 9–10 AM tracker cells`,
      `const block = document.querySelector('.cal-block'), row = document.querySelector('.grid-row[data-grid-date="${date}"]'), cell = row.querySelector('.slot[data-slot="18"]'); const r = block?.getBoundingClientRect(), c = cell?.getBoundingClientRect(); return block?.dataset.date === '${date}' && block.dataset.from === '18' && block.dataset.to === '19' && Math.abs(r.left - c.left) < 2;`,
    );
    await shot(`calendar-${label}-dst`);
    await check(
      `${label} DST event click selects exactly its 9–10 AM hour`,
      `document.querySelector('.cal-block').click(); await new Promise(r => setTimeout(r, 100)); return selection.size === 2 && selection.has('${date}|18') && selection.has('${date}|19') && !document.querySelector('#floating-picker').classList.contains('hidden');`,
    );
    await check(
      `${label} DST event logs only the selected hour`,
      `document.querySelector('#floating-picker [data-assign="w"]').click(); const d = dayByDate('${date}'); return d.slots[18] === 'w' && d.slots[19] === 'w' && d.slots[17] === null && d.slots[20] === null;`,
    );
  }
  if (nativeExe) {
    await check('native fixture edits saved successfully', `return await saveNow('Saving test fixture…');`);
    const saved = JSON.parse(readFileSync(join(nativeEnvironment.CHRONO_TEST_USER_DATA, 'time-tracker.json'), 'utf8'));
    const spring = saved.days.find(d => d.date === '2026-03-08');
    assert.ok(
      spring &&
        spring.slots[18] === 'w' &&
        spring.slots[19] === 'w' &&
        spring.slots[17] === null &&
        spring.slots[20] === null,
      'Native fixture persisted with the correct cells',
    );
    results.push({ name: 'native saved fixture verified on disk', passed: true });
    console.log('PASS native saved fixture verified on disk');
    assert.doesNotMatch(
      readFileSync(join(nativeEnvironment.CHRONO_TEST_USER_DATA, 'startup.log'), 'utf8'),
      /renderer error:|panicked at/i,
      'Native startup has no renderer errors or panics',
    );
    results.push({ name: 'native startup log has no renderer errors or panics', passed: true });
    console.log('PASS native startup log has no renderer errors or panics');
  }
  assert.deepEqual(errors, [], 'No browser exceptions or console errors');
  writeFileSync(
    join(output, 'runtime-results.json'),
    JSON.stringify(
      {
        mode: nativeExe ? 'native' : 'browser',
        executable,
        isolatedProfile: profile,
        timezone: 'America/New_York',
        checks: results,
        errors,
      },
      null,
      2,
    ),
  );
  console.log(`${results.length}/${results.length} issue runtime checks passed. Screenshots: ${output}`);
} finally {
  try {
    if (nativeExe && browser.exitCode === null && closeNative) await closeNative();
  } finally {
    ws?.close();
    if (browser.exitCode === null) browser.kill();
    await new Promise(r => server.close(r));
  }
}
