'use strict';
// The feature modules reach app.js through its global functions, guarded so a module still
// loads in tests and in the browser: `typeof save === 'function'`, `commitActiveNote?.()`. A
// guard also hides a rename: the feature quietly turns off and nothing fails (audit
// 2026-12-01, C-04). This test fails instead: every name a guard looks for must be declared
// by one of the page's scripts.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ui = path.join(__dirname, '../ui');
const html = fs.readFileSync(path.join(ui, 'index.html'), 'utf8');
const scripts = [...html.matchAll(/<script src="([^"]+)"/g)].map(m => m[1]);
const sources = Object.fromEntries(scripts.map(file => [file, fs.readFileSync(path.join(ui, file), 'utf8')]));
// Strings and comments out, so a name in a message or a note doesn't count.
const code = text =>
  text
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/(^|[^:\\])\/\/.*$/gm, '$1')
    .replace(/'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"/g, '""');

// Names a script declares at its top level (app.js and the other classic scripts share them).
const declared = new Set();
for (const text of Object.values(sources)) {
  for (const m of code(text).matchAll(/^(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/gm)) declared.add(m[1]);
  for (const m of code(text).matchAll(/^(?:const|let|var)\s+([A-Za-z_$][\w$]*)/gm)) declared.add(m[1]);
  for (const m of code(text).matchAll(/^(?:const|let|var)\s+\{([^}]+)\}/gm))
    for (const name of m[1].split(',')) declared.add(name.split(':').pop().trim());
  for (const m of text.matchAll(/^\s*(?:const|let|var)\s*$|^([A-Za-z_$][\w$]*)\s*(?:,|;|=)/gm))
    if (m[1]) declared.add(m[1]);
  for (const m of text.matchAll(/window\.([A-Za-z_$][\w$]*)\s*=/g)) declared.add(m[1]);
}
const BUILT_IN = new Set(['structuredClone', 'requestIdleCallback', 'queueMicrotask', 'require']);

test('every app.js function a module checks for still exists (C-04)', () => {
  const missing = [];
  for (const [file, text] of Object.entries(sources)) {
    const body = code(text);
    const guarded = new Set([...body.matchAll(/(?<![\w$.])([A-Za-z_$][\w$]*)\?\.\(/g)].map(m => m[1]));
    // window.name?.() as well (the Ctrl+K actions call app.js this way: audit 2026-12-01 #2, D-05).
    for (const m of body.matchAll(/(?<![\w$.])window\.([A-Za-z_$][\w$]*)\?\.\(/g)) guarded.add(m[1]);
    // typeof checks against 'function' were blanked with the other strings above; read them raw.
    for (const m of text.matchAll(/typeof\s+([A-Za-z_$][\w$]*)\s*[!=]==?\s*'function'/g)) guarded.add(m[1]);
    for (const name of guarded) {
      if (declared.has(name) || BUILT_IN.has(name) || name in globalThis) continue;
      // A name the module declares itself (a parameter or a local) is its own business.
      if (new RegExp(`(?:const|let|var|function)\\s+${name}\\b|[({,]\\s*${name}\\s*[,)}=]`).test(body)) continue;
      missing.push(`${file}: ${name}`);
    }
  }
  assert.deepEqual(missing, []);
});

test('no module replaces an app.js function (C-04: how B-01 stayed hidden)', () => {
  const replaced = [];
  for (const [file, text] of Object.entries(sources)) {
    if (file === 'app.js') continue;
    for (const m of code(text).matchAll(/^\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s+)?function\b/gm))
      if (declared.has(m[1])) replaced.push(`${file}: ${m[1]}`);
  }
  assert.deepEqual(replaced, []);
});
