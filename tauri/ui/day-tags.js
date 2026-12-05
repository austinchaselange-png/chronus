'use strict';

// Day tags (1.2): what kind of day it was: Workday, Rest day, Vacation, Sick, Travel or your
// own. Each tag says how its days count (1.2.1): as usual; with goals and streaks taking the
// day off (a rest day); or left out of averages, goals and streaks too (Core.excludedDates).
// A tag can repeat on weekdays (every Mon–Fri, say), and any one of those days can be untagged.
// Insights compares mood and energy on tagged days with the rest. Tags are in state.dayTags;
// a day's own are in day.tags (ids, and "-id" for a repeating tag it turned off). Tag a day
// from the cell menu (right-click) on the Timeline; manage tags in Settings › Activities.
(function (root) {
  const weekdayOf = date => new Date(`${date}T12:00:00`).getDay();
  const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  /** How a tag's days count: 'usual', 'goals' (goals and streaks take the day off) or 'out'. */
  const countsOf = tag => (tag.exclude ? 'out' : tag.skipGoals ? 'goals' : 'usual');
  const COUNTS = [
    ['usual', 'Counts as usual', 'Counted in averages, goals and streaks like any day.'],
    ['goals', 'Goals take the day off', 'No goal expects anything that day, and it doesn’t break a streak.'],
    ['out', 'Left out of everything', 'Out of averages, goals and streaks: for days that aren’t typical.'],
  ];
  /** `tag` set to count as `value` (one of COUNTS). */
  function withCounts(tag, value) {
    const out = { ...tag, exclude: value === 'out' };
    if (value === 'goals') out.skipGoals = true;
    else delete out.skipGoals;
    return out;
  }

  /**
   * " · 3 tagged days left out (Sick 2, Travel 1)" for a report's excludedDays, or ''. Only
   * tags that leave days out are named; `idsOf(day)` gives a day's tags (repeats included).
   */
  function note(excludedDays, tags, idsOf = day => day.tags || []) {
    if (!excludedDays?.length) return '';
    const names = new Map((tags || []).filter(t => t.exclude !== false).map(t => [t.id, t.name]));
    const counts = new Map();
    for (const day of excludedDays)
      for (const id of idsOf(day)) if (names.has(id)) counts.set(id, (counts.get(id) || 0) + 1);
    const list = [...counts].map(([id, n]) => `${names.get(id)} ${n}`).join(', ');
    const n = excludedDays.length;
    return ` · ${n} tagged day${n === 1 ? '' : 's'} left out${list ? ` (${list})` : ''}`;
  }

  /**
   * Tags every day with `id`, or untags them all when all already have it. `weekdays`: those
   * the tag repeats on; there a day has it unless it says "-id", so untagging adds that.
   */
  function toggle(days, id, weekdays = []) {
    const repeats = day => weekdays.includes(weekdayOf(day.date));
    const has = day => day.tags?.includes(id) || (repeats(day) && !day.tags?.includes(`-${id}`));
    const on = !days.every(has);
    for (const day of days) {
      const tags = (day.tags || []).filter(t => t !== id && t !== `-${id}`);
      if (on && !repeats(day)) tags.push(id);
      if (!on && repeats(day)) tags.push(`-${id}`);
      if (tags.length) day.tags = tags;
      else delete day.tags;
    }
    return on;
  }

  /** "Every weekday", "Every Sat and Sun", "Every Mon, Wed and Fri", or '' for none. */
  function repeatText(weekdays, startsOn = 'monday') {
    const list = [...(weekdays || [])];
    if (!list.length) return '';
    if (list.length === 7) return 'Every day';
    const key = list.join(',');
    if (key === '1,2,3,4,5') return 'Every weekday';
    if (key === '0,6') return 'Every weekend';
    const order = startsOn === 'sunday' ? [0, 1, 2, 3, 4, 5, 6] : [1, 2, 3, 4, 5, 6, 0];
    const names = order.filter(d => list.includes(d)).map(d => WEEKDAY_NAMES[d].slice(0, 3));
    return `Every ${names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0]}`;
  }

  const api = { note, toggle, countsOf, withCounts, repeatText, COUNTS };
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
  /** A day's tag ids, repeating ones included (none while the feature is off). */
  const idsOf = (day, date = day?.date) => (enabled() && S() ? Core.dayTagIds(S(), day, date) : []);
  api.note = list => note(list, tags(), idsOf);
  api.idsOf = idsOf;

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
  const COUNT_NOTES = { goals: ' · goals take the day off', out: ' · left out of averages, goals and streaks' };
  function paintRows() {
    const s = S();
    if (!s) return;
    const byId = new Map(tags().map(t => [t.id, t]));
    for (const row of document.querySelectorAll('[data-grid-date]')) {
      const date = row.dataset.gridDate;
      const day = typeof dayByDate === 'function' ? dayByDate(date) : null;
      const list = idsOf(day, date)
        .map(id => byId.get(id))
        .filter(Boolean);
      const key = list.map(t => `${t.id}${t.color}${countsOf(t)}${t.name}`).join(',');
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
          `<div class="day-tags">${list.map(t => `<i style="--tag:${esc(t.color)}" title="${esc(t.name)}${COUNT_NOTES[countsOf(t)] || ''}"></i>`).join('')}</div>`,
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
        const on = days.every(d => idsOf(d).includes(t.id));
        return `<button type="button" class="cell-menu-item" role="menuitemcheckbox" aria-checked="${on}" data-day-tag="${esc(t.id)}"><span class="cell-menu-icon"><i class="day-tag-swatch" style="--tag:${esc(t.color)}"></i></span><span class="cell-menu-copy">${on ? 'Untag' : 'Tag'} ${days.length === 1 ? 'day' : `${days.length} days`}: ${esc(t.name)}</span>${on ? '<span class="cell-menu-check" aria-hidden="true">✓</span>' : ''}</button>`;
      })
      .join('');
    section.addEventListener('click', event => {
      const button = event.target.closest('[data-day-tag]');
      if (!button) return;
      event.stopPropagation();
      const tag = tags().find(t => t.id === button.dataset.dayTag);
      const on = toggle(days, button.dataset.dayTag, tag?.weekdays);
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

  // ---------- Settings › Activities › Day tags ----------
  const ARROWS = {
    up: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m7 14 5-5 5 5"/></svg>',
    down: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m7 10 5 5 5-5"/></svg>',
  };
  const PALETTE = ['#5e5ce6', '#ff9f0a', '#30d158', '#ff6482', '#64d2ff', '#bf5af2', '#ffd60a', '#ac8e68', '#ff453a'];
  function weekOrder() {
    return S()?.preferences?.weekStartsOn === 'sunday' ? [0, 1, 2, 3, 4, 5, 6] : [1, 2, 3, 4, 5, 6, 0];
  }
  function rowHTML(t, i, all) {
    const name = esc(t.name);
    const counts = countsOf(t);
    const repeat = repeatText(t.weekdays, S()?.preferences?.weekStartsOn);
    const days = weekOrder()
      .map(d => {
        const on = !!t.weekdays?.includes(d);
        return `<button type="button" class="day-tag-day" data-day-tag-weekday="${d}" aria-pressed="${on}" title="${on ? 'Stop tagging' : 'Tag'} every ${WEEKDAY_NAMES[d]}" aria-label="Every ${WEEKDAY_NAMES[d]}">${WEEKDAY_NAMES[d][0]}</button>`;
      })
      .join('');
    return `<div class="form-row day-tag-item" data-day-tag-row="${i}" style="--tag:${esc(t.color)}"><div class="day-tag-row"><label class="color-well" style="--swatch:${esc(t.color)}" title="Colour"><input class="color-field" type="color" data-day-tag-field="color" value="${esc(t.color)}" aria-label="${name} colour"></label><input type="text" class="name-field" data-day-tag-field="name" value="${name}" maxlength="40" aria-label="Tag name"><select data-day-tag-field="counts" aria-label="How ${name} days count" title="${esc(COUNTS.find(c => c[0] === counts)[2])}">${COUNTS.map(([value, label]) => `<option value="${value}" ${value === counts ? 'selected' : ''}>${label}</option>`).join('')}</select><span class="day-tag-tools"><button type="button" class="rv-btn" data-day-tag-move="-1" aria-label="Move ${name} up" title="Move up" ${i === 0 ? 'disabled' : ''}>${ARROWS.up}</button><button type="button" class="rv-btn" data-day-tag-move="1" aria-label="Move ${name} down" title="Move down" ${i === all.length - 1 ? 'disabled' : ''}>${ARROWS.down}</button><button type="button" class="icon-button danger" data-day-tag-remove="${i}" aria-label="Remove ${name}" title="Remove tag">${typeof icon === 'function' ? icon('trash') : '×'}</button></span></div><div class="day-tag-repeat" role="group" aria-label="Tag ${name} automatically"><span class="day-tag-repeat-label">Every</span><span class="day-tag-days">${days}</span><span class="day-tag-repeat-note">${repeat ? `${esc(repeat)}, past ones included.` : 'Only days you tag.'}</span></div></div>`;
  }
  function cardHTML() {
    const list = tags();
    const rows = list.map(rowHTML).join('');
    return `<div class="settings-group" id="day-tags-card"><div class="section-title-row"><h2>Day tags</h2><button class="button small" id="day-tag-add" ${list.length >= 30 ? 'disabled title="30 tags at most"' : ''}>${typeof icon === 'function' ? icon('plus', 14) : '+'} Add Tag</button></div><div class="form-group day-tag-list">${rows || '<div class="rv-empty">No day tags. Add one for the kinds of day you have: workdays, rest days, exam weeks…</div>'}</div><p class="section-foot">What kind of day it was. Tag a day from the Timeline: right-click any half-hour (or a day in Month). Pick weekdays under Every to tag them for you, and untag any one of them the same way. <b>Goals take the day off</b>: no goal expects anything that day and it doesn’t break a streak. <b>Left out of everything</b>: out of averages too. Overview can show only days with one tag, and Insights compares your mood on them with the rest. Saved as you change them.</p></div>`;
  }
  function paintCard() {
    const pane = document.querySelector('.settings-v2 [data-pane="activities"]');
    if (!enabled()) pane?.querySelector('#day-tags-card')?.remove();
    if (!pane || !enabled() || pane.contains(document.activeElement?.closest?.('#day-tags-card'))) return;
    const card = $('#day-tags-card', pane);
    if (card) card.outerHTML = cardHTML();
    else {
      const after = pane.querySelector('.category-list')?.closest('.settings-group');
      if (after) after.insertAdjacentHTML('afterend', cardHTML());
      else pane.insertAdjacentHTML('beforeend', cardHTML());
    }
  }
  /** Draws the card again, and puts focus back on what had it (by selector). */
  function repaint(focus) {
    const card = $('#day-tags-card');
    if (card) card.outerHTML = cardHTML();
    if (focus) $(`#day-tags-card ${focus}`)?.focus();
  }
  function commit(list) {
    state.dayTags = list;
    // A tag removed comes off its days too, "-id" included (core.js does the same on load).
    const known = new Set(list.map(t => t.id));
    for (const day of state.days)
      if (day.tags) {
        day.tags = day.tags.filter(id => known.has(id.replace(/^-/, '')));
        if (!day.tags.length) delete day.tags;
      }
    save();
    paintRows();
    window.ChronoGlance?.refresh();
  }
  const rowOf = el => Number(el.closest('[data-day-tag-row]')?.dataset.dayTagRow);
  document.addEventListener('click', async event => {
    if (!event.target.closest?.('#day-tags-card')) return;
    if (event.target.closest('#day-tag-add')) {
      const list = tags();
      if (list.length >= 30) return;
      const id = 't' + Math.random().toString(36).slice(2, 9);
      const used = new Set(list.map(t => t.color.toLowerCase()));
      const color = PALETTE.find(c => !used.has(c)) || PALETTE[list.length % PALETTE.length];
      commit([...list, { id, name: 'New tag', color, exclude: false }]);
      repaint();
      document.querySelector('#day-tags-card .day-tag-item:last-child [data-day-tag-field="name"]')?.select();
      return;
    }
    const weekday = event.target.closest('[data-day-tag-weekday]');
    if (weekday) {
      const i = rowOf(weekday),
        d = Number(weekday.dataset.dayTagWeekday),
        list = tags().map(t => ({ ...t }));
      if (!list[i]) return;
      const set = new Set(list[i].weekdays || []);
      if (set.has(d)) set.delete(d);
      else set.add(d);
      if (set.size) list[i].weekdays = [...set].sort((a, b) => a - b);
      else delete list[i].weekdays;
      commit(list);
      repaint(`[data-day-tag-row="${i}"] [data-day-tag-weekday="${d}"]`);
      return;
    }
    const move = event.target.closest('[data-day-tag-move]');
    if (move) {
      const i = rowOf(move),
        j = i + Number(move.dataset.dayTagMove),
        list = [...tags()];
      if (!list[i] || !list[j]) return;
      [list[i], list[j]] = [list[j], list[i]];
      commit(list);
      const dir = move.dataset.dayTagMove;
      repaint(`[data-day-tag-row="${j}"] [data-day-tag-move="${dir}"]:not(:disabled)`);
      return;
    }
    const remove = event.target.closest('[data-day-tag-remove]');
    if (remove) {
      const list = [...tags()];
      const [gone] = list.splice(Number(remove.dataset.dayTagRemove), 1);
      const used = state.days.filter(d => d.tags?.includes(gone?.id)).length;
      const repeats = gone?.weekdays?.length
        ? ` It also stops tagging ${repeatText(gone.weekdays).replace(/^Every/, 'every')}.`
        : '';
      if (
        (used || repeats) &&
        typeof showDialog === 'function' &&
        (await showDialog({
          title: `Remove “${gone.name}”?`,
          message:
            `${used ? `It comes off the ${used} day${used === 1 ? '' : 's'} you tagged with it.` : ''}${repeats}`.trim(),
          actions: [
            { label: 'Cancel', value: 'cancel', role: 'cancel' },
            { label: 'Remove', value: 'remove', role: 'default' },
          ],
        })) !== 'remove'
      )
        return;
      commit(list);
      repaint();
    }
  });
  document.addEventListener('change', event => {
    const field = event.target.closest?.('#day-tags-card [data-day-tag-field]');
    if (!field) return;
    const i = rowOf(field),
      list = tags().map(t => ({ ...t }));
    if (!list[i]) return;
    const key = field.dataset.dayTagField;
    if (key === 'counts') list[i] = withCounts(list[i], field.value);
    else if (key === 'color') list[i].color = /^#[0-9a-f]{6}$/i.test(field.value) ? field.value : list[i].color;
    else list[i].name = field.value.trim().slice(0, 40) || list[i].name;
    commit(list);
    if (key === 'color') {
      field.closest('.color-well')?.style.setProperty('--swatch', list[i].color);
      field.closest('[data-day-tag-row]')?.style.setProperty('--tag', list[i].color);
    }
    if (key === 'counts') field.title = COUNTS.find(c => c[0] === field.value)?.[2] || '';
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
