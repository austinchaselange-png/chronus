// ESLint for the page scripts and the tests (audit 2026-11-14, #1 part 2).
//
// The page is classic <script> files that share one global scope (index.html loads them in
// order). For no-undef to catch a misspelt name across files, every script's top-level
// declarations, and the names UMD modules publish (`root.X = api`), are collected here and
// given to each file as globals.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import js from '@eslint/js';
import globals from 'globals';
import * as espree from 'espree';

const here = path.dirname(fileURLToPath(import.meta.url));
const ui = path.join(here, 'tauri', 'ui');

function pageGlobals() {
  const names = new Set();
  const publish = node => {
    // root.X = …, window.X = …, self.X = … at any depth
    if (
      node?.type === 'AssignmentExpression' &&
      node.left.type === 'MemberExpression' &&
      !node.left.computed &&
      node.left.object.type === 'Identifier' &&
      ['root', 'window', 'self', 'globalThis'].includes(node.left.object.name)
    )
      names.add(node.left.property.name);
  };
  // Object.defineProperties(window, { selection: { get, set }, … }) in app.js
  const defined = node => {
    if (
      node.type === 'CallExpression' &&
      node.callee.type === 'MemberExpression' &&
      node.callee.property.name === 'defineProperties' &&
      node.arguments[0]?.type === 'Identifier' &&
      node.arguments[0].name === 'window' &&
      node.arguments[1]?.type === 'ObjectExpression'
    )
      for (const prop of node.arguments[1].properties) if (prop.key?.type === 'Identifier') names.add(prop.key.name);
  };
  const walk = node => {
    if (!node || typeof node.type !== 'string') return;
    publish(node);
    defined(node);
    for (const key of Object.keys(node)) {
      if (key === 'parent') continue;
      const value = node[key];
      if (Array.isArray(value)) value.forEach(walk);
      else if (value && typeof value.type === 'string') walk(value);
    }
  };
  for (const file of fs.readdirSync(ui).filter(f => f.endsWith('.js'))) {
    const ast = espree.parse(fs.readFileSync(path.join(ui, file), 'utf8'), {
      ecmaVersion: 'latest',
      sourceType: 'script',
    });
    for (const node of ast.body) {
      if (node.type === 'FunctionDeclaration' || node.type === 'ClassDeclaration') names.add(node.id.name);
      if (node.type === 'VariableDeclaration')
        for (const d of node.declarations) if (d.id.type === 'Identifier') names.add(d.id.name);
    }
    walk(ast);
  }
  return Object.fromEntries([...names].map(name => [name, 'writable']));
}

const shared = {
  eqeqeq: ['error', 'always', { null: 'ignore' }],
  'no-undef': 'error',
  // `catch {}` is how the page ignores optional failures (storage, clipboard).
  'no-empty': ['error', { allowEmptyCatch: true }],
  // A defensive initial value before a try block is fine.
  'no-useless-assignment': 'off',
};

export default [
  { ignores: ['**/node_modules/**', 'tauri/tests/results/**', 'tauri/src-tauri/**', 'tauri/ui/vendor/**'] },
  js.configs.recommended,
  {
    files: ['tauri/ui/**/*.js'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'script',
      globals: { ...globals.browser, ...pageGlobals(), module: 'readonly' },
    },
    rules: {
      ...shared,
      // A top-level name in one script is often used only by another, so only locals count.
      'no-unused-vars': ['error', { vars: 'local', args: 'none', caughtErrors: 'none' }],
      // Declarations are shared across scripts on purpose; a second script may reassign one.
      'no-redeclare': 'off',
    },
  },
  {
    files: ['tauri/tests/**/*.{js,cjs,mjs}', 'docs/**/*.{js,cjs,mjs}', 'eslint.config.mjs'],
    languageOptions: { ecmaVersion: 'latest', globals: { ...globals.node, ...globals.browser } },
    rules: { ...shared, 'no-unused-vars': ['error', { args: 'none', caughtErrors: 'none' }] },
  },
];
