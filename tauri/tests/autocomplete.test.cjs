'use strict';
// Ranking and highlighting shared by the autocomplete menus (ui/autocomplete.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const { rank, mark, score } = require('../ui/autocomplete.js');

const acts = [
  { code: '9', name: 'Leisure' },
  { code: '7a', name: 'Reading' },
  { code: '7c', name: 'Music' },
  { code: '11c', name: 'Commuting' },
  { code: '2b', name: 'Friends / Socialization (Gaming)' },
  { code: '3', name: 'Family' },
];
const fields = a => [a.code, a.name];

test('code and name prefixes beat letters inside a word', () => {
  assert.equal(rank(acts, 're', fields)[0].code, '7a');
  assert.deepEqual(
    rank(acts, 'mu', fields).map(a => a.code),
    ['7c', '11c'],
  );
  assert.equal(rank(acts, '7c', fields)[0].code, '7c');
});

test('word starts match inside longer names', () => {
  assert.equal(rank(acts, 'gam', fields)[0].code, '2b');
});

test('scattered-letter matches only show when nothing matches directly', () => {
  assert.deepEqual(
    rank(acts, 'fam', fields).map(a => a.code),
    ['3'],
  );
  assert.equal(rank(acts, 'rdg', fields)[0].code, '7a');
  assert.equal(score('zz', ['Reading']), null);
});

test('mark escapes text and wraps the match', () => {
  assert.equal(mark('Music', 'mu'), '<mark>Mu</mark>sic');
  assert.equal(mark('Tom & <Jerry>', 'je'), 'Tom &amp; &lt;<mark>Je</mark>rry&gt;');
  assert.equal(mark('Reading', 'rdg'), '<mark>R</mark>ea<mark>d</mark>in<mark>g</mark>');
  assert.equal(mark('Reading', ''), 'Reading');
});
