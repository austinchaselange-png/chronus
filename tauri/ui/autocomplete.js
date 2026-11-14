'use strict';

// Shared pieces for the autocomplete menus (activity picker, activity rail search,
// type-a-code entry, note suggestions and the quick-log chooser):
//   rank()    scores a query against an item's fields, best match first
//   mark()    escapes text and wraps the matched letters in <mark>
//   listNav() keyboard and pointer handling for a text field that drives a list,
//             with the text field keeping focus the whole time (a combobox)
(function (root) {
  const esc = value =>
    String(value ?? '').replace(
      /[&<>"']/g,
      ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch],
    );
  const norm = value => String(value ?? '').toLowerCase();

  // Positions of the query's letters, in order, anywhere in the text ("rdg" in "Reading").
  function subsequence(text, query) {
    const hits = [];
    let from = 0;
    for (const ch of query) {
      const at = text.indexOf(ch, from);
      if (at < 0) return null;
      hits.push(at);
      from = at + 1;
    }
    return hits;
  }

  // Index of the first word in text that starts with query, or -1.
  function wordStart(text, query) {
    const re = /[\s/()&+,.-]+/g;
    let match;
    while ((match = re.exec(text))) {
      const at = match.index + match[0].length;
      if (text.startsWith(query, at)) return at;
    }
    return -1;
  }

  // Lower is better; null means no match. Earlier fields win ties, so pass the most
  // specific field (an activity's code) first. An empty query matches everything.
  function score(query, fields) {
    const q = norm(query).trim();
    if (!q) return 0;
    let best = null;
    fields.forEach((field, rank) => {
      const text = norm(field);
      if (!text) return;
      let s = null;
      if (text === q) s = 0;
      else if (text.startsWith(q)) s = 10 + Math.min(9, text.length - q.length) * 0.1;
      else {
        const word = wordStart(text, q);
        if (word >= 0) s = 20 + Math.min(9, word) * 0.1;
        else {
          const at = text.indexOf(q);
          if (at >= 0) s = 30 + Math.min(9, at) * 0.1;
          else if (q.length >= 2) {
            const hits = subsequence(text, q);
            if (hits) s = 40 + Math.min(9, hits.at(-1) - hits[0] - q.length + 1);
          }
        }
      }
      if (s !== null) {
        s += rank;
        best = best === null ? s : Math.min(best, s);
      }
    });
    return best;
  }

  // items: array; fields(item) -> [code, name, ...]. Returns matching items, best first,
  // keeping the original order between equal scores.
  function rank(items, query, fields) {
    const scored = items
      .map((item, order) => ({ item, order, s: score(query, fields(item)) }))
      .filter(entry => entry.s !== null);
    // Scattered-letter matches only show when nothing matches more directly.
    const direct = scored.some(entry => entry.s < 40);
    return scored
      .filter(entry => !direct || entry.s < 40)
      .sort((a, b) => a.s - b.s || a.order - b.order)
      .map(entry => entry.item);
  }

  // Escaped text with the matched part wrapped in <mark>: a contiguous match if there
  // is one (word starts first), otherwise the scattered letters of a fuzzy match.
  function mark(text, query) {
    const raw = String(text ?? ''),
      q = norm(query).trim(),
      low = norm(raw);
    if (!q) return esc(raw);
    let at = low.startsWith(q) ? 0 : wordStart(low, q);
    if (at < 0) at = low.indexOf(q);
    if (at >= 0)
      return `${esc(raw.slice(0, at))}<mark>${esc(raw.slice(at, at + q.length))}</mark>${esc(raw.slice(at + q.length))}`;
    const hits = q.length >= 2 ? subsequence(low, q) : null;
    if (!hits) return esc(raw);
    const set = new Set(hits);
    let out = '';
    for (let i = 0; i < raw.length; i++) out += set.has(i) ? `<mark>${esc(raw[i])}</mark>` : esc(raw[i]);
    return out.replace(/<\/mark><mark>/g, '');
  }

  let uid = 0;
  // Keyboard and pointer behaviour for a text field driving a list of options.
  //   input, list    the field and the element holding the options
  //   option         selector for an option inside list
  //   onPick(el, e)  an option was chosen (Enter, or a click; e tells which and
  //                  carries the modifier keys)
  //   onEscape(e)    Escape pressed (optional; the menu closes itself otherwise)
  //   clicks         false when the options already handle their own clicks
  //   enabled(e)     optional; return false to leave a key to the field
  // Options with aria-disabled="true" or hidden are skipped. The active option gets
  // .is-active and aria-selected, and the field's aria-activedescendant follows it.
  function listNav({
    input,
    list,
    option = '[role="option"]',
    onPick,
    onEscape,
    clicks = true,
    keepFocus = true,
    wrap = true,
    enterWithoutActive = null,
    enabled = null,
    keyHost = null,
  }) {
    let active = null,
      navigated = false,
      lastX = -1,
      lastY = -1;
    const options = () =>
      [...list.querySelectorAll(option)].filter(
        el => !el.hidden && el.getAttribute('aria-disabled') !== 'true' && el.offsetParent !== null,
      );
    function setActive(el, { scroll = true, byKeyboard = false } = {}) {
      if (active && active !== el) {
        active.classList.remove('is-active');
        active.setAttribute('aria-selected', 'false');
      }
      active = el || null;
      if (byKeyboard) navigated = true;
      if (!active) {
        input.removeAttribute('aria-activedescendant');
        return;
      }
      if (!active.id) active.id = `ac-option-${++uid}`;
      active.classList.add('is-active');
      active.setAttribute('aria-selected', 'true');
      input.setAttribute('aria-activedescendant', active.id);
      if (scroll) active.scrollIntoView?.({ block: 'nearest' });
    }
    function move(delta) {
      const all = options();
      if (!all.length) return;
      let index = all.indexOf(active);
      if (index < 0) index = delta > 0 ? -1 : all.length;
      let next = index + delta;
      if (Math.abs(delta) === 1 && wrap) next = (next + all.length) % all.length;
      setActive(all[Math.max(0, Math.min(all.length - 1, next))], { byKeyboard: true });
    }
    // Call after the options are re-rendered: highlights the first one.
    function reset({ keep = false } = {}) {
      const all = options(),
        previous = keep && active?.dataset ? JSON.stringify(active.dataset) : null;
      active = null;
      navigated = false;
      const same = previous ? all.find(el => JSON.stringify(el.dataset) === previous) : null;
      setActive(same || all[0] || null, { scroll: false });
      if (!same) list.scrollTop = 0;
    }
    input.setAttribute('role', input.tagName === 'TEXTAREA' ? 'textbox' : 'combobox');
    input.setAttribute('aria-autocomplete', 'list');
    if (!list.id) list.id = `ac-list-${++uid}`;
    input.setAttribute('aria-controls', list.id);
    // keyHost: listen in the capture phase on an ancestor, so the field's own key
    // handlers (say, Enter to save) only see keys the list did not take.
    (keyHost || input).addEventListener(
      'keydown',
      e => {
        if (keyHost && e.target !== input) return;
        if (e.isComposing || e.altKey || (enabled && !enabled(e))) return;
        let handled = true;
        if (e.key === 'ArrowDown' && !e.ctrlKey && !e.metaKey) move(1);
        else if (e.key === 'ArrowUp' && !e.ctrlKey && !e.metaKey) move(-1);
        else if (e.key === 'PageDown') move(6);
        else if (e.key === 'PageUp') move(-6);
        else if (e.key === 'Enter') {
          if (active && options().includes(active)) onPick(active, e, { navigated });
          else if (enterWithoutActive) enterWithoutActive(e);
          else handled = false;
        } else if (e.key === 'Escape') {
          if (onEscape) onEscape(e);
          else handled = false;
        } else handled = false;
        if (handled) {
          e.preventDefault();
          e.stopPropagation();
        }
      },
      Boolean(keyHost),
    );
    // Only real pointer movement moves the highlight, not the list scrolling under a
    // resting pointer.
    list.addEventListener('pointermove', e => {
      if (e.clientX === lastX && e.clientY === lastY) return;
      lastX = e.clientX;
      lastY = e.clientY;
      const el = e.target.closest(option);
      if (el && list.contains(el) && options().includes(el) && el !== active) setActive(el, { scroll: false });
    });
    if (keepFocus)
      list.addEventListener('mousedown', e => {
        if (e.target.closest(option)) e.preventDefault();
      });
    if (clicks)
      list.addEventListener('click', e => {
        const el = e.target.closest(option);
        if (!el || !list.contains(el)) return;
        e.stopPropagation();
        if (options().includes(el)) onPick(el, e, { navigated: true });
      });
    return {
      reset,
      setActive,
      move,
      options,
      get active() {
        return active;
      },
      get navigated() {
        return navigated;
      },
    };
  }

  const api = { score, rank, mark, listNav, esc };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ChronoAutocomplete = api;
})(typeof window !== 'undefined' ? window : globalThis);
