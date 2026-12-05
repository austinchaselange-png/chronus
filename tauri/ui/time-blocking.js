'use strict';

// Time-blocking (Beta, 1.0.3). Drag a Things to-do or a Google Calendar event
// onto the Timeline to plan it:
//  • a calendar event plans its own times (drop it anywhere on the grid);
//  • a to-do plans from the half-hour you drop it on, for an hour, or for the
//    length in its title ("Essay (45m)", "Reading [2h]").
// You pick the activity (the last one used for that title is ready). Only empty or
// planned cells change; it's one undoable edit. Weekly Review then shows how much
// of what you planned you kept.
(function () {
  const $ = (s, r = document) => r.querySelector(s);
  const esc = v =>
    String(v ?? '').replace(
      /[&<>"']/g,
      ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch],
    );
  const S = () => (typeof state !== 'undefined' && state?.days ? state : null);
  const on = () => S()?.preferences?.beta?.timeBlocking === true;
  const TYPE = 'application/x-chronus-block';
  const LAST = 'chrono.timeblock.last';
  const lastFor = (() => {
    try {
      return JSON.parse(localStorage.getItem(LAST) || '{}') || {};
    } catch {
      return {};
    }
  })();
  const remember = (title, code) => {
    lastFor[title.toLowerCase().slice(0, 80)] = code;
    try {
      localStorage.setItem(LAST, JSON.stringify(Object.fromEntries(Object.entries(lastFor).slice(-300))));
    } catch {}
  };
  const slotTime = i => {
    return (
      window.TimeTrackerCore?.clockText ||
      (n => `${Math.floor(n / 60) % 12 || 12}:${String(n % 60).padStart(2, '0')} ${n % 1440 < 720 ? 'AM' : 'PM'}`)
    )(i * 30);
  };
  let dragging = null;

  /** Minutes in a to-do title: "(45m)", "[1.5h]", "2h", "90 min". Default an hour. */
  function lengthOf(title) {
    const m = /(\d+(?:\.\d+)?)\s*(h|hr|hrs|hours?)\b|(\d+)\s*(m|min|mins|minutes)\b/i.exec(title || '');
    const minutes = m ? (m[1] ? Number(m[1]) * 60 : Number(m[3])) : 60;
    return Math.max(30, Math.min(8 * 60, Math.round(minutes / 30) * 30));
  }

  function calendarEvent(key) {
    const [ids] = String(key).split('@'),
      [calendarId, id] = ids.split('\u001f');
    return (window.ChronoCalendar?.events?.() || []).find(e => e.calendarId === calendarId && e.id === id) || null;
  }

  function thingsItem(id) {
    const v = window.ChronoThings?.view;
    if (!v) return null;
    return (
      [
        ...(v.day || []),
        ...(v.evening || []),
        ...(v.inbox || []),
        ...(v.upcoming || []).flatMap(g => g.items || []),
      ].find(x => x.id === id) || null
    );
  }

  // Cells a block would cover: [{ date, index }].
  function cellsFor(block, dropKey) {
    if (block.kind === 'calendar') {
      if (block.allDay || !window.ChronoCalendar?.slotRanges) return [];
      const s = new Date(block.start),
        e = new Date(block.end),
        out = [];
      for (let d = new Date(s.getFullYear(), s.getMonth(), s.getDate()); d < e; d.setDate(d.getDate() + 1)) {
        const date = localDateKey(d);
        for (const { from, to } of window.ChronoCalendar.slotRanges(date, s, e, true))
          for (let i = from; i <= to; i++) out.push({ date, index: i });
      }
      return out;
    }
    const [date, raw] = String(dropKey).split('|'),
      start = Number(raw),
      n = lengthOf(block.title) / 30,
      out = [];
    for (let k = 0; k < n; k++) {
      const slot = start + k,
        day = typeof addDaysKey === 'function' ? addDaysKey(date, Math.floor(slot / 48)) : date;
      out.push({ date: day, index: slot % 48 });
    }
    return out;
  }

  function highlight(cells) {
    document.querySelectorAll('.slot.tb-drop').forEach(el => el.classList.remove('tb-drop'));
    for (const c of cells) document.querySelector(`.slot[data-key="${c.date}|${c.index}"]`)?.classList.add('tb-drop');
  }

  // Make panel items draggable while the feature is on.
  function arm() {
    const want = on();
    document.querySelectorAll('#things-panel [data-item], .cal-event-main[data-ev]').forEach(el => {
      if (want && el.getAttribute('draggable') !== 'true') {
        el.setAttribute('draggable', 'true');
        el.classList.add('tb-draggable');
      }
      if (!want && el.classList.contains('tb-draggable')) {
        el.removeAttribute('draggable');
        el.classList.remove('tb-draggable');
      }
    });
  }
  new MutationObserver(() => requestAnimationFrame(arm)).observe(document.body, { childList: true, subtree: false });
  setInterval(arm, 3000);
  window.addEventListener('chrono:calendar', arm);
  window.addEventListener('chrono:rendered', arm);

  document.addEventListener('dragstart', e => {
    if (!on()) return;
    const item = e.target.closest?.('#things-panel [data-item]'),
      ev = e.target.closest?.('.cal-event-main[data-ev]');
    let block = null;
    if (item) {
      const it = thingsItem(item.dataset.item);
      if (it) block = { kind: 'things', id: it.id, title: it.title || 'To-do' };
    }
    if (ev) {
      const ce = calendarEvent(ev.dataset.ev);
      if (ce)
        block = {
          kind: 'calendar',
          id: ce.id,
          title: ce.title || 'Event',
          start: ce.start,
          end: ce.end,
          allDay: ce.allDay,
        };
    }
    if (!block) return;
    if (block.kind === 'calendar' && block.allDay) {
      toast('All-day events have no times to plan');
      e.preventDefault();
      return;
    }
    dragging = block;
    e.dataTransfer.setData(TYPE, JSON.stringify(block));
    e.dataTransfer.setData('text/plain', block.title);
    e.dataTransfer.effectAllowed = 'copy';
    document.body.classList.add('tb-dragging');
  });
  document.addEventListener('dragend', () => {
    dragging = null;
    highlight([]);
    document.body.classList.remove('tb-dragging');
  });
  document.addEventListener('dragover', e => {
    if (!dragging) return;
    const cell = e.target.closest?.('.time-grid .slot[data-key]');
    if (!cell) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    highlight(cellsFor(dragging, cell.dataset.key));
  });
  document.addEventListener('drop', e => {
    const cell = e.target.closest?.('.time-grid .slot[data-key]');
    if (!cell || !dragging) return;
    e.preventDefault();
    const block = dragging,
      cells = cellsFor(block, cell.dataset.key);
    dragging = null;
    document.body.classList.remove('tb-dragging');
    if (!cells.length) {
      highlight([]);
      return;
    }
    pick(block, cells, e.clientX, e.clientY);
  });

  function pick(block, cells, x, y) {
    document.querySelector('.tb-pick')?.remove();
    const s = S(),
      suggested = lastFor[block.title.toLowerCase().slice(0, 80)];
    const acts = s.categories.filter(c => c.active && c.code !== 'X');
    const order = [...acts.filter(c => c.code === suggested), ...acts.filter(c => c.code !== suggested)];
    const first = cells[0],
      last = cells[cells.length - 1];
    const box = document.createElement('div');
    box.className = 'ql-modal tb-pick';
    box.innerHTML = `<div class="ql-card"><div class="ql-title">Plan “${esc(block.title)}”</div><div class="ql-sub">${slotTime(first.index)} – ${slotTime(last.index + 1)}${first.date !== localDateKey() ? ` · ${esc(new Date(`${first.date}T12:00:00`).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }))}` : ''}</div><input class="ql-search" placeholder="Activity…" aria-label="Activity"><div class="ql-list">${order.map(c => `<button data-code="${esc(c.code)}" data-name="${esc(c.name)}"><i style="background:${typeof uiColor === 'function' ? uiColor(c.color) : c.color}"></i><span>${esc(c.name)}</span></button>`).join('')}</div></div>`;
    document.body.appendChild(box);
    const search = $('.ql-search', box),
      close = () => {
        box.remove();
        highlight([]);
      };
    search.focus();
    search.addEventListener('input', () => {
      const q = search.value.trim().toLowerCase();
      box.querySelectorAll('[data-code]').forEach(b => {
        b.hidden = !!q && !b.dataset.name.toLowerCase().includes(q) && !b.dataset.code.toLowerCase().startsWith(q);
      });
    });
    box.addEventListener('keydown', e => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        close();
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        box.querySelector('[data-code]:not([hidden])')?.click();
      }
    });
    box.addEventListener('mousedown', e => {
      if (e.target === box) close();
    });
    box.addEventListener('click', e => {
      const b = e.target.closest('[data-code]');
      if (!b) return;
      close();
      place(block, cells, b.dataset.code);
    });
    void x;
    void y;
  }

  function place(block, cells, code) {
    const today = localDateKey(),
      nowSlot = new Date().getHours() * 2 + Math.floor(new Date().getMinutes() / 30);
    for (const c of cells) if (c.date > today && typeof ensureDaysThrough === 'function') ensureDaysThrough(c.date);
    const keys = cells
      .map(c => `${c.date}|${c.index}`)
      .filter(k => {
        const [d, i] = k.split('|'),
          day = dayByDate(d);
        return day && (!day.slots[Number(i)] || day.planned[Number(i)]);
      });
    if (!keys.length) {
      toast('That time is already logged');
      return;
    }
    const note = `${block.kind === 'calendar' ? 'Calendar' : 'Things'}: ${block.title}`.slice(0, 500);
    const changes = performEdit({
      label: `Plan “${block.title}”`,
      affectedKeys: keys,
      apply: items => {
        items.forEach(({ day, index }, n) => {
          const future = day.date > today || (day.date === today && index > nowSlot);
          day.slots[index] = code;
          Core.ensureSecondarySlots(day)[index] = null;
          day.planned[index] = future;
          if (!Array.isArray(day.plan)) day.plan = Array(48).fill(null);
          day.plan[index] = code;
          if (n === 0 && !day.notes[index]) day.notes[index] = note;
        });
      },
    });
    remember(block.title, code);
    toast(
      `Planned ${changes.length / 2} h of ${cat(code)?.name || code}${keys.length < cells.length ? ' (logged time left as is)' : ''}`,
    );
  }

  /* ---------- Weekly Review: plan kept ---------- */
  function planKept(days) {
    const today = localDateKey(),
      nowSlot = new Date().getHours() * 2 + Math.floor(new Date().getMinutes() / 30);
    let plannedCells = 0,
      kept = 0;
    for (const d of days) {
      if (!Array.isArray(d.plan)) continue;
      for (let i = 0; i < 48; i++) {
        if (!d.plan[i] || d.date > today || (d.date === today && i >= nowSlot)) continue;
        plannedCells++;
        if (d.slots[i] === d.plan[i] && !d.planned?.[i]) kept++;
      }
    }
    return { plannedCells, kept };
  }
  if (typeof onRendered === 'function')
    onRendered(() => {
      if (!on() || document.body.dataset.page !== 'review' || typeof reviewPeriod !== 'function') return;
      const host = document.querySelector('.page-overview');
      if (!host || host.querySelector('.tb-kept')) return;
      const { plannedCells, kept } = planKept(reviewPeriod().days || []);
      const body = plannedCells
        ? `<div class="tb-kept-figure"><strong>${Math.round((kept / plannedCells) * 100)}%</strong> of ${(plannedCells / 2).toLocaleString()} h planned went as planned</div>`
        : '<div class="panel-empty">Nothing planned in this period. Drag a Things to-do or a calendar event onto the Timeline to plan it.</div>';
      host.insertAdjacentHTML(
        'beforeend',
        `<section class="panel tb-kept"><div class="panel-head"><h2>Plan kept</h2></div>${body}</section>`,
      );
    });

  window.ChronoTimeBlocking = {
    lengthOf,
    planKept,
    paneRow: () =>
      settingsRow(
        'Time-blocking',
        'Drag a Things to-do or a Google Calendar event onto the Timeline to plan it. Weekly Review shows how much of your plan you kept.',
        `<input class="switch" type="checkbox" id="beta-timeblock" ${S()?.preferences?.beta?.timeBlocking ? 'checked' : ''}>`,
      ),
  };
  document.addEventListener('change', e => {
    if (e.target.id === 'beta-timeblock') {
      state.preferences.beta = { ...(state.preferences.beta || {}), timeBlocking: e.target.checked };
      save();
      arm();
    }
  });
})();
