'use strict';
// For the few tests that check how app.js wires modules together. app.js is a classic page
// script and can't be required, so these find one function's text by its name and matching
// braces, rather than by where the next function happens to start. Moving or reordering
// functions can't make a check quietly read the wrong code: a missing name throws.
const fs = require('node:fs');
const path = require('node:path');

const read = file => fs.readFileSync(path.join(__dirname, '../ui', file), 'utf8');

// Skips strings, template literals and comments so braces inside them don't count.
function matchBrace(source, open) {
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    const ch = source[i];
    if (ch === '"' || ch === "'" || ch === '`') {
      for (i++; i < source.length && source[i] !== ch; i++) if (source[i] === '\\') i++;
    } else if (ch === '/' && source[i + 1] === '/') {
      i = source.indexOf('\n', i);
      if (i < 0) break;
    } else if (ch === '/' && source[i + 1] === '*') {
      i = source.indexOf('*/', i + 2) + 1;
    } else if (ch === '{') depth++;
    else if (ch === '}' && --depth === 0) return i;
  }
  throw new Error('Unbalanced braces');
}

// The full text of `function name(...) { ... }` (async or not).
function functionSource(source, name) {
  const match = new RegExp(`(?:async\\s+)?function\\s+${name}\\s*\\(`).exec(source);
  if (!match) throw new Error(`function ${name} not found`);
  const open = source.indexOf('{', source.indexOf(')', match.index));
  return source.slice(match.index, matchBrace(source, open) + 1);
}

// The text of the call `head(...)` starting at its first occurrence, through its closing ')'.
function callSource(source, head) {
  const start = source.indexOf(head);
  if (start < 0) throw new Error(`${head} not found`);
  let depth = 0;
  for (let i = start + head.length - 1; i < source.length; i++) {
    const ch = source[i];
    if (ch === '"' || ch === "'" || ch === '`') {
      for (i++; i < source.length && source[i] !== ch; i++) if (source[i] === '\\') i++;
    } else if (ch === '(') depth++;
    else if (ch === ')' && --depth === 0) return source.slice(start, i + 1);
  }
  throw new Error('Unbalanced parentheses');
}

// The text of the block that starts at the first occurrence of `head` (for example
// "if (typeof x === 'function') {"), through its closing brace.
function blockSource(source, head) {
  const start = source.indexOf(head);
  if (start < 0) throw new Error(`${head} not found`);
  const open = source.indexOf('{', start + head.length - 1);
  return source.slice(start, matchBrace(source, open) + 1);
}

module.exports = { read, functionSource, callSource, blockSource };
