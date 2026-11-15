// Names for settings controls (audit 2026-11-14, #16). A settings row shows its label beside
// the control (`.form-row > .form-label` and `.form-control`), but nothing tied the two
// together, so a screen reader announced "checkbox, checked" with no name. This links every
// unnamed control to its row's label with aria-labelledby, and to the row's detail line with
// aria-describedby. It runs after each render and whenever rows are added (dialogs, panes).
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FormLabels = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const CONTROLS = 'input:not([type="hidden"]), select, textarea, [role="radiogroup"], [role="switch"]';
  let counter = 0;

  function idFor(el, prefix) {
    if (!el.id) el.id = `${prefix}-${++counter}`;
    return el.id;
  }

  // A control already has a name if it has its own label, or sits inside one.
  function named(control, doc) {
    if (control.hasAttribute('aria-label') || control.hasAttribute('aria-labelledby')) return true;
    if (control.closest('label')) return true;
    return Boolean(control.id && doc.querySelector(`label[for="${control.id}"]`));
  }

  // Returns how many controls were given a name.
  function label(scope, doc = scope.ownerDocument || scope) {
    let count = 0;
    for (const row of scope.querySelectorAll('.form-row')) {
      const text = row.querySelector('.form-label > :first-child');
      if (!text || !text.textContent.trim()) continue;
      const detail = row.querySelector('.form-label .form-detail');
      for (const control of row.querySelectorAll(`.form-control ${CONTROLS}`)) {
        if (named(control, doc)) continue;
        control.setAttribute('aria-labelledby', idFor(text, 'form-label'));
        if (detail && !control.hasAttribute('aria-describedby'))
          control.setAttribute('aria-describedby', idFor(detail, 'form-detail'));
        count++;
      }
    }
    return count;
  }

  // Labels the page now, after every render, and in rows added later.
  function watch(win) {
    const doc = win.document;
    const run = () => label(doc.body, doc);
    win.addEventListener('chrono:rendered', run);
    if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', run, { once: true });
    else run();
    let queued = false;
    new win.MutationObserver(records => {
      if (queued) return;
      const hasRow = records.some(record =>
        [...record.addedNodes].some(
          node => node.nodeType === 1 && (node.matches?.('.form-row') || node.querySelector?.('.form-row')),
        ),
      );
      if (!hasRow) return;
      queued = true;
      win.requestAnimationFrame(() => {
        queued = false;
        run();
      });
    }).observe(doc.body || doc.documentElement, { childList: true, subtree: true });
  }

  if (typeof window !== 'undefined' && window.document) watch(window);
  return { label, watch };
});
