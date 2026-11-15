// The type-a-code popup's matching (audit 2026-11-14, #1 part 3). "s+r" means primary S with
// secondary R. Pure functions of the activity list, so tests load them with require().
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.QuickEntry = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const LIMIT = 6;
  // X ("excluded") is never offered in the popup.
  const offered = categories => categories.filter(c => c.active && c.code !== 'X');

  // rank(items, query, keys): an optional better ranker (autocomplete.js).
  function matches(categories, query, rank) {
    const q = String(query).trim().toLowerCase();
    if (!q) return [];
    const active = offered(categories);
    if (rank) return rank(active, q, c => [c.code, c.name]).slice(0, LIMIT);
    const score = c =>
      c.code.toLowerCase() === q ? 0 : c.name.toLowerCase() === q ? 1 : c.code.toLowerCase().startsWith(q) ? 2 : 3;
    return active
      .filter(c => c.code.toLowerCase().startsWith(q) || c.name.toLowerCase().includes(q))
      .sort((a, b) => score(a) - score(b) || a.name.localeCompare(b.name))
      .slice(0, LIMIT);
  }

  function parts(buffer) {
    const plus = buffer.indexOf('+');
    return plus < 0
      ? { first: buffer, second: null }
      : { first: buffer.slice(0, plus), second: buffer.slice(plus + 1) };
  }

  // An exact code wins over the best match.
  function primary(categories, buffer, rank) {
    const { first } = parts(buffer),
      q = first.trim().toLowerCase();
    return offered(categories).find(c => c.code.toLowerCase() === q) || matches(categories, first, rank)[0] || null;
  }

  return { matches, parts, primary };
});
