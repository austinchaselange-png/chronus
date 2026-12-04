'use strict';

// Day tags (1.2): Sick, Travel, Vacation or your own. A tag set to "leave out" keeps its days
// out of averages, goals and streaks (Overview, Weekly Review, the sidebar), and Insights
// compares mood and energy on tagged days with the rest. Tags are in state.dayTags; a day's
// are in day.tags (ids). Tag a day from the cell menu (right-click) on the Timeline; manage
// tags in Settings › Goals.
(function (root) {
  /** " · 3 tagged days left out (Sick 2, Travel 1)" for a report's excludedDays, or ''. */
  function note(excludedDays, tags) {
    if (!excludedDays?.length) return '';
    const names = new Map((tags || []).map(t => [t.id, t.name]));
    const counts = new Map();
    for (const day of excludedDays)
      for (const id of day.tags || []) if (names.has(id)) counts.set(id, (counts.get(id) || 0) + 1);
    const list = [...counts].map(([id, n]) => `${names.get(id)} ${n}`).join(', ');
    const n = excludedDays.length;
    return ` · ${n} tagged day${n === 1 ? '' : 's'} left out${list ? ` (${list})` : ''}`;
  }

  /** Adds `id` to every date, or takes it off all of them when all already have it. */
  function toggle(days, id) {
    const on = !days.every(d => d.tags?.includes(id));
    for (const day of days) {
      const tags = (day.tags || []).filter(t => t !== id);
      if (on) tags.push(id);
      if (tags.length) day.tags = tags;
      else delete day.tags;
    }
    return on;
  }

  const api = { note, toggle };
  root.ChronoDayTags = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (typeof document === 'undefined') return;

  const $ = (s, r = document) => r.querySelector(s);
  const esc = v =>
    String(v ?? '').replace(
      /[&<>"']/g,
      ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch],
    );
  const S = () => (typeof state !== 'undefined' && state?.days ? state : null);
  const enabled = () => window.ChronoFeatures?.on('dayTags') !== false;
  const tags = () => (enabled() ? S()?.dayTags || [] : []);
  api.note = list => note(list, tags());

  // ---------- Overview: only the days with one tag ----------
  let viewTagId = null;
  api.viewTag = () => (enabled() && tags().some(t => t.id === viewTagId) ? viewTagId : null);
  api.viewSelect = () =>
    tags().length
      ? `<select id="overview-tag" aria-label="Which days">${[
          ['', 'All days'],
          ...tags().map(t => [t.id, `Only days tagged ${t.name}`]),
        ]
          .map(
            ([id, label]) =>
              `<option value="${esc(id)}" ${(api.viewTag() || '') === id ? 'selected' : ''}>${esc(label)}</option>`,
          )
          .join('')}</select>`
      : '';
  document.addEventListener('change', event => {
    if (event.target.id !== 'overview-tag') return;
    viewTagId = event.target.value || null;
    if (typeof render === 'function') render();
  });

  // ---------- Timeline: a dot per tag beside the date ----------
  function paintRows() {
    const s = S();
    if (!s) return;
    const byId = new Map(tags().map(t => [t.id, t]));
    for (const row of document.querySelectorAll('[data-grid-date]')) {
      const day = typeof dayByDate === 'function' ? dayByDate(row.dataset.gridDate) : null;
      const list = (day?.tags || []).map(id => byId.get(id)).filter(Boolean);
      const key = list.map(t => t.id).join(',');
      if ((row.dataset.dayTags || '') === key) continue;
      row.dataset.dayTags = key;
      row.querySelector('.day-tags')?.remove();
      const head = row.querySelector('[role="rowheader"]');
      if (head) {
        const base = head.getAttribute('aria-label')?.replace(/, tagged .*$/, '') || '';
        head.setAttribute('aria-label', list.length ? `${base}, tagged ${list.map(t => t.name).join(', ')}` : base);
      }
      if (!list.length) continue;
      // A div, not a span: the date number is the cell's span, and its styles (a pill, today's
      // accent, the event dot) applied to the dots too and covered the number (audit 3, E-09).
      row
        .querySelector('.date')
        ?.insertAdjacentHTML(
          'beforeend',
          `<div class="day-tags">${list.map(t => `<i style="--tag:${esc(t.color)}" title="${esc(t.name)}${t.exclude ? ' · left out of averages, goals and streaks' : ''}"></i>`).join('')}</div>`,
        );
    }
  }

  // ---------- Cell menu: tag the selected day(s) ----------
  new MutationObserver(() => {
    const menu = document.getElementById('cell-context-menu');
    if (!menu || menu.dataset.dayTags || !tags().length || typeof selectedCells !== 'function') return;
    menu.dataset.dayTags = '1';
    const days = [...new Map(selectedCells().map(({ day }) => [day.date, day])).values()];
    if (!days.length) return;
    const section = document.createElement('div');
    section.className = 'cell-menu-section day-tag-menu';
    section.innerHTML = tags()
      .map(t => {
        const on = days.every(d => d.tags?.includes(t.id));
        return `<button type="button" class="cell-menu-item" role="menuitemcheckbox" aria-checked="${on}" data-day-tag="${esc(t.id)}"><span class="cell-menu-icon"><i class="day-tag-swatch" style="--tag:${esc(t.color)}"></i></span><span class="cell-menu-copy">${on ? 'Untag' : 'Tag'} ${days.length === 1 ? 'day' : `${days.length} days`}: ${esc(t.name)}</span>${on ? '<span class="cell-menu-check" aria-hidden="true">✓</span>' : ''}</button>`;
      })
      .join('');
    section.addEventListener('click', event => {
      const button = event.target.closest('[data-day-tag]');
      if (!button) return;
      event.stopPropagation();
      const tag = tags().find(t => t.id === button.dataset.dayTag);
      const on = toggle(days, button.dataset.dayTag);
      if (typeof closeCellContextMenu === 'function') closeCellContextMenu();
      save();
      paintRows();
      window.ChronoGlance?.refresh();
      toast(
        `${on ? 'Tagged' : 'Untagged'} ${days.length === 1 ? 'the day' : `${days.length} days`}: ${tag?.name || ''}`,
      );
    });
    const clear = menu.querySelector('[data-context-action="clear"]')?.closest('.cell-menu-section');
    if (clear) clear.before(section);
    else menu.append(section);
  }).observe(document.body, { childList: true });

  // ---------- Settings › Goals › Day tags ----------
  function cardHTML() {
    const rows = tags()
      .map(
        (t, i) =>
          `<div class="form-row day-tag-row" data-day-tag-row="${i}"><label class="color-well" style="--swatch:${esc(t.color)}" title="Colour"><input class="color-field" type="color" data-day-tag-field="color" value="${esc(t.color)}" aria-label="${esc(t.name)} colour"></label><input type="text" class="name-field" data-day-tag-field="name" value="${esc(t.name)}" maxlength="40" aria-label="Tag name"><label class="day-tag-exclude"><input class="switch small" type="checkbox" data-day-tag-field="exclude" ${t.exclude ? 'checked' : ''}><span>Leave out</span></label><button class="icon-button danger" data-day-tag-remove="${i}" aria-label="Remove ${esc(t.name)}" title="Remove tag">${typeof icon === 'function' ? icon('trash') : '×'}</button></div>`,
      )
      .join('');
    return `<div class="settings-group" id="day-tags-card"><div class="section-title-row"><h2>Day tags</h2><button class="button small" id="day-tag-add">${typeof icon === 'function' ? icon('plus', 14) : '+'} Add Tag</button></div><div class="form-group">${rows || '<div class="rv-empty">No day tags.</div>'}</div><p class="section-foot">Tag a day from the Timeline: right-click any half-hour. Days with a tag set to “Leave out” don’t count in averages, goals or streaks. Insights compares your mood on tagged days with the rest. Saved as you change them.</p></div>`;
  }
  function paintCard() {
    const pane = document.querySelector('.settings-v2 [data-pane="goals"]');
    if (!enabled()) pane?.querySelector('#day-tags-card')?.remove();
    if (!pane || !enabled() || pane.contains(document.activeElement?.closest?.('#day-tags-card'))) return;
    const card = $('#day-tags-card', pane);
    if (card) card.outerHTML = cardHTML();
    else pane.insertAdjacentHTML('beforeend', cardHTML());
  }
  function commit(list) {
    state.dayTags = list;
    // A tag removed comes off its days too (core.js does the same on load).
    const known = new Set(list.map(t => t.id));
    for (const day of state.days)
      if (day.tags) {
        day.tags = day.tags.filter(id => known.has(id));
        if (!day.tags.length) delete day.tags;
      }
    save();
    paintRows();
    window.ChronoGlance?.refresh();
  }
  document.addEventListener('click', async event => {
    if (event.target.closest?.('#day-tag-add')) {
      const id = 't' + Math.random().toString(36).slice(2, 9);
      commit([...tags(), { id, name: 'New tag', color: '#bf5af2', exclude: true }]);
      const card = $('#day-tags-card');
      if (card) card.outerHTML = cardHTML();
      document.querySelector('#day-tags-card .day-tag-row:last-child [data-day-tag-field="name"]')?.select();
      return;
    }
    const remove = event.target.closest?.('[data-day-tag-remove]');
    if (remove) {
      const list = [...tags()];
      const [gone] = list.splice(Number(remove.dataset.dayTagRemove), 1);
      const used = state.days.filter(d => d.tags?.includes(gone?.id)).length;
      if (
        used &&
        typeof showDialog === 'function' &&
        (await showDialog({
          title: `Remove “${gone.name}”?`,
          message: `It comes off the ${used} day${used === 1 ? '' : 's'} tagged with it.`,
          actions: [
            { label: 'Cancel', value: 'cancel', role: 'cancel' },
            { label: 'Remove', value: 'remove', role: 'default' },
          ],
        })) !== 'remove'
      )
        return;
      commit(list);
      const card = $('#day-tags-card');
      if (card) card.outerHTML = cardHTML();
    }
  });
  document.addEventListener('change', event => {
    const field = event.target.closest?.('[data-day-tag-field]');
    if (!field) return;
    const i = Number(field.closest('[data-day-tag-row]').dataset.dayTagRow),
      list = tags().map(t => ({ ...t }));
    if (!list[i]) return;
    const key = field.dataset.dayTagField;
    if (key === 'exclude') list[i].exclude = field.checked;
    else if (key === 'color') list[i].color = /^#[0-9a-f]{6}$/i.test(field.value) ? field.value : list[i].color;
    else list[i].name = field.value.trim().slice(0, 40) || list[i].name;
    commit(list);
    if (key === 'color') field.closest('.color-well')?.style.setProperty('--swatch', list[i].color);
  });

  if (typeof onRendered === 'function') {
    onRendered(paintRows);
    onRendered(paintCard);
  }
  root.addEventListener('chrono:rows', paintRows);
  root.addEventListener('chrono:features', () => {
    paintRows();
    paintCard();
  });
  root.addEventListener('chrono:ready', paintRows);
})(typeof window === 'undefined' ? globalThis : window);
