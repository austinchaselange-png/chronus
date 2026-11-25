// Builds src-tauri/icons/icon.ico from an app-icons.js design (default: dial)
// by drawing it in headless Edge at each Windows size. Also refreshes
// ui/assets/chrono-mark.png. Usage: node tests/make-icon.mjs [icon-id]
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanUpOnExit } from './browser-cleanup.mjs';

const id = process.argv[2] || 'dial';
const here = dirname(fileURLToPath(import.meta.url)),
  root = join(here, '..', 'ui');
const types = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
};
const server = createServer((req, res) => {
  const p = normalize(
    join(
      root,
      new URL(req.url, 'http://x').pathname === '/'
        ? 'index.html'
        : decodeURIComponent(new URL(req.url, 'http://x').pathname),
    ),
  );
  if (!p.startsWith(root) || !existsSync(p)) {
    res.writeHead(404);
    res.end();
    return;
  }
  res.writeHead(200, { 'content-type': types[extname(p)] || 'application/octet-stream' });
  res.end(readFileSync(p));
}).listen(0);
const exe = [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
].find(existsSync);
const port = 9950 + Math.floor(Math.random() * 40);
const profile = mkdtempSync(join(tmpdir(), 'chrono-icon-'));
const browser = spawn(
  exe,
  ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, 'about:blank'],
  { stdio: 'ignore' },
);
cleanUpOnExit(browser, profile);
const sleep = ms => new Promise(r => setTimeout(r, ms));
let target;
for (let i = 0; i < 60 && !target; i++) {
  try {
    target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(t => t.type === 'page');
  } catch {}
  if (!target) await sleep(200);
}
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise(r => ws.addEventListener('open', r));
let n = 0;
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
    const i = ++n;
    waits.set(i, r);
    ws.send(JSON.stringify({ id: i, method, params }));
  });
await send('Page.navigate', { url: `http://localhost:${server.address().port}/` });
await sleep(2500);
const sizes = [16, 20, 24, 32, 40, 48, 64, 128, 256];
const pngs = [];
for (const s of sizes) {
  const r = await send('Runtime.evaluate', {
    expression: `window.ChronoIcons.png(window.ChronoIcons.byId(${JSON.stringify(id)}), ${s})`,
    awaitPromise: true,
    returnByValue: true,
  });
  pngs.push(Buffer.from(r.result.result.value, 'base64'));
}
ws.close();
browser.kill();
server.close();
// ICO with PNG entries.
const head = Buffer.alloc(6);
head.writeUInt16LE(0, 0);
head.writeUInt16LE(1, 2);
head.writeUInt16LE(pngs.length, 4);
let offset = 6 + 16 * pngs.length;
const dir = [];
pngs.forEach((p, i) => {
  const e = Buffer.alloc(16),
    s = sizes[i] >= 256 ? 0 : sizes[i];
  e[0] = s;
  e[1] = s;
  e.writeUInt16LE(1, 4);
  e.writeUInt16LE(32, 6);
  e.writeUInt32LE(p.length, 8);
  e.writeUInt32LE(offset, 12);
  offset += p.length;
  dir.push(e);
});
const ico = join(here, '..', 'src-tauri', 'icons', 'icon.ico');
if (existsSync(ico) && !existsSync(ico + '.old')) copyFileSync(ico, ico + '.old');
writeFileSync(ico, Buffer.concat([head, ...dir, ...pngs]));
writeFileSync(join(root, 'assets', 'chrono-mark.png'), pngs[sizes.indexOf(128)]);
console.log(`icon.ico written from "${id}" (${sizes.join(', ')} px)`);
process.exit(0);
