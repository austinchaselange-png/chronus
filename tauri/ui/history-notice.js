// Older days that couldn't be loaded (audit 2026-11-14, #17). The page opens with recent days
// and loads the rest a moment later. If that fails, Chronus retries once; if the retry fails
// too, pages that add up older days say so, instead of showing partial totals as if they
// were complete. The Timeline only shows recent days, so it has no notice.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.HistoryNotice = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const RETRY_MS = 3000;
  const PAGES = new Set(['monthly', 'range', 'events', 'dashboard', 'analysis', 'notes', 'review']);

  // failed: the load and its retry failed. historyFrom: the first date the page holds, or null
  // once every stored day is loaded.
  function shouldShow({ failed, historyFrom, view }) {
    return Boolean(failed && historyFrom && PAGES.has(view));
  }

  function label(historyFrom) {
    const [y, m, d] = String(historyFrom).split('-').map(Number);
    const date = new Date(y, m - 1, d);
    return Number.isNaN(date.getTime())
      ? String(historyFrom)
      : date.toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' });
  }

  // Built with DOM calls, so nothing from the tracker becomes markup.
  function build(doc, historyFrom, onRetry) {
    const notice = doc.createElement('div');
    notice.className = 'history-notice';
    notice.setAttribute('role', 'status');
    const text = doc.createElement('span');
    text.textContent = `Older days couldn’t be loaded, so totals here leave out everything before ${label(historyFrom)}. Your data is safe on disk.`;
    const retry = doc.createElement('button');
    retry.type = 'button';
    retry.className = 'button small';
    retry.textContent = 'Try again';
    retry.addEventListener('click', () => {
      retry.disabled = true;
      onRetry();
    });
    notice.append(text, retry);
    return notice;
  }

  return { RETRY_MS, PAGES, shouldShow, label, build };
});
