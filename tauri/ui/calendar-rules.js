'use strict';

// Calendar → activity rules (Settings › Accounts). A rule matches Google
// Calendar events whose title contains some text, e.g. "Standup" → Work.
//  • Upcoming matching events are planned on the Timeline with that activity.
//  • With "Log when it ends", the event's time is logged once it's over
//    (only empty or planned cells; anything you logged yourself is kept).
(function () {
  const $ = (s, r = document) => r.querySelector(s);
  const esc = v =>
    String(v ?? '').replace(
      /[&<>"']/g,
      ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch],
    );
  const S = () => (typeof state !== 'undefined' && state?.days ? state : null);
  const rules = () => S()?.calendarRules || [];
  const DONE = 'chrono.calrules.done';
  const done = (() => {
    try {
      return new Set(JSON.parse(localStorage.getItem(DONE) || '[]'));
    } catch {
      return new Set();
    }
  })();
  const keepDone = () => {
    try {
      localStorage.setItem(DONE, JSON.stringify([...done].slice(-800)));
    } catch {}
  };
  // Cells a rule planned, per event (calendar|event id): { start, end, code, keys }.
  // When that event moves, is declined or disappears, the plan it left is cleared.
  const PLANNED = 'chrono.calrules.planned';
  const planned = (() => {
    try {
      return JSON.parse(localStorage.getItem(PLANNED) || '{}') || {};
    } catch {
      return {};
    }
  })();
  const keepPlanned = () => {
    try {
      const entries = Object.entries(planned).slice(-400);
      localStorage.setItem(PLANNED, JSON.stringify(Object.fromEntries(entries)));
    } catch {}
  };
  const monthOf = iso => {
    const d = new Date(iso);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  };
  // Clears a stale plan: only cells that are still planned, still that activity and not yet past.
  function clearStalePlan(rec) {
    if (typeof performEdit !== 'function') return 0;
    const now = new Date(),
      today = localDateKey(),
      slot = now.getHours() * 2 + Math.floor(now.getMinutes() / 30);
    const keys = (rec.keys || []).filter(key => {
      const [date, raw] = key.split('|'),
        i = Number(raw),
        day = typeof dayByDate === 'function' ? dayByDate(date) : null;
      return day && (date > today || (date === today && i > slot)) && day.planned?.[i] && day.slots[i] === rec.code;
    });
    if (!keys.length) return 0;
    performEdit({
      label: 'Clear moved event plan',
      affectedKeys: keys,
      recordHistory: false,
      apply: items => {
        for (const { day, index } of items) {
          day.slots[index] = null;
          Core.ensureSecondarySlots(day)[index] = null;
          day.planned[index] = false;
          if (Array.isArray(day.plan)) day.plan[index] = null;
        }
      },
    });
    return keys.length;
  }

  const ruleFor = e => {
    const t = String(e.title || '').toLowerCase();
    return rules().find(r => r.match.trim() && t.includes(r.match.trim().toLowerCase()) && cat(r.code));
  };

  // Half-hour ranges an event covers, per date.
  function ranges(e) {
    const s = new Date(e.start),
      en = new Date(e.end),
      out = [];
    for (let d = new Date(s.getFullYear(), s.getMonth(), s.getDate()); d < en; d.setDate(d.getDate() + 1)) {
      const date = localDateKey(d);
      for (const { from, to } of window.ChronoCalendar.slotRanges(date, s, en, true)) out.push({ date, from, to });
    }
    return out;
  }

  function apply() {
    if (!S() || !rules().length || !window.ChronoCalendar?.connected?.() || typeof logSlots !== 'function') return;
    const now = Date.now(),
      weekAgo = now - 7 * 864e5,
      soon = now + 14 * 864e5;
    let changed = 0;
    const all = window.ChronoCalendar.events() || [];
    // Plans whose event changed: only judged when that event's month was loaded fully.
    {
      const fresh = new Set(window.ChronoCalendar.freshMonths?.() || []),
        byKey = new Map(all.map(e => [`${e.calendarId}|${e.id}`, e]));
      for (const [key, rec] of Object.entries(planned)) {
        if (!fresh.has(monthOf(rec.start))) continue;
        const e = byKey.get(key);
        if (e && !e.declined && e.start === rec.start && e.end === rec.end && ruleFor(e)?.code === rec.code) continue;
        changed += clearStalePlan(rec);
        delete planned[key];
      }
    }
    for (const e of all) {
      if (e.allDay || e.declined) continue;
      const r = ruleFor(e);
      if (!r) continue;
      const end = new Date(e.end).getTime(),
        start = new Date(e.start).getTime();
      if (end < weekAgo || start > soon) continue;
      const id = `${e.calendarId}|${e.id}|${e.start}`;
      if (end <= now && r.autoLog && !done.has('L' + id)) {
        // Undoable (Ctrl+Z) like any other edit.
        for (const g of ranges(e))
          changed += logSlots(g.date, g.from, g.to, r.code, { label: `Log “${e.title}”`, history: true });
        done.add('L' + id);
        delete planned[`${e.calendarId}|${e.id}`];
      } else if (start > now && r.plan !== false && !done.has('P' + id)) {
        const keys = [];
        for (const g of ranges(e)) {
          changed += logSlots(g.date, g.from, g.to, r.code, {
            planned: true,
            label: `Plan “${e.title}”`,
            history: false,
          });
          const day = typeof dayByDate === 'function' ? dayByDate(g.date) : null;
          for (let i = g.from; i <= g.to && day; i++)
            if (day.planned?.[i] && day.slots[i] === r.code) keys.push(`${g.date}|${i}`);
        }
        if (keys.length) planned[`${e.calendarId}|${e.id}`] = { start: e.start, end: e.end, code: r.code, keys };
        done.add('P' + id);
      }
    }
    keepDone();
    keepPlanned();
    if (changed) toast(`Calendar rules filled ${changed / 2} h`);
  }
  setInterval(
    () => {
      if (!document.hidden) apply();
    },
    2 * 60 * 1000,
  );
  window.addEventListener('chrono:calendar', () => setTimeout(apply, 1500));
  window.addEventListener('chrono:ready', () => setTimeout(apply, 15000));

  /* ---------- Settings › Accounts ---------- */
  function groupHTML() {
    const opts = sel =>
      S()
        .categories.filter(c => c.active && c.code !== 'X')
        .map(c => `<option value="${esc(c.code)}" ${c.code === sel ? 'selected' : ''}>${esc(c.name)}</option>`)
        .join('');
    const rows = rules()
      .map(
        (r, i) =>
          `<div class="form-row cr-row" data-cr="${i}"><input class="cr-match" value="${esc(r.match)}" placeholder="Title contains…" aria-label="Event title contains"><span class="cr-arrow">→</span><select class="cr-code">${opts(r.code)}</select><label class="cr-auto" title="Log the time when the event ends"><input type="checkbox" class="cr-log" ${r.autoLog ? 'checked' : ''}> Log when it ends</label><button class="button small cr-del" aria-label="Delete rule">×</button></div>`,
      )
      .join('');
    return `<div class="settings-group" id="cal-rules"><div class="section-title-row"><h2>Calendar → activity rules</h2><button class="button small" id="cr-add">${typeof icon === 'function' ? icon('plus', 14) : '+'} Add Rule</button></div><div class="form-group">${rows || '<div class="form-row"><div class="form-label"><div>No rules yet</div><div class="form-detail">For example “Standup” → Work. Matching events are planned on the Timeline.</div></div></div>'}</div><p class="section-foot">Matches Google Calendar event titles (any part, ignoring case). Upcoming events get planned. With “Log when it ends”, the time is logged after the event, filling only empty or planned cells.</p></div>`;
  }
  function mount() {
    const pane = document.querySelector('[data-pane="accounts"]');
    if (!pane || !S()) return;
    const old = $('#cal-rules', pane);
    if (old && pane.dataset.crBound) return;
    if (old) old.remove();
    pane.insertAdjacentHTML('beforeend', groupHTML());
    if (pane.dataset.crBound) return;
    pane.dataset.crBound = '1';
    const redraw = () => {
      $('#cal-rules', pane)?.remove();
      pane.insertAdjacentHTML('beforeend', groupHTML());
    };
    pane.addEventListener('click', e => {
      if (e.target.closest('#cr-add')) {
        S().calendarRules.push({
          match: '',
          code: S().categories.find(c => c.active && c.code !== 'X')?.code,
          autoLog: false,
          plan: true,
        });
        save();
        redraw();
        pane.querySelector('.cr-row:last-child .cr-match')?.focus();
      }
      const del = e.target.closest('.cr-del');
      if (del) {
        S().calendarRules.splice(Number(del.closest('[data-cr]').dataset.cr), 1);
        save();
        redraw();
      }
    });
    pane.addEventListener('change', e => {
      const row = e.target.closest('[data-cr]'),
        r = row && rules()[Number(row.dataset.cr)];
      if (!r) return;
      r.match = $('.cr-match', row).value.slice(0, 120);
      r.code = $('.cr-code', row).value;
      r.autoLog = $('.cr-log', row).checked;
      save();
      apply();
    });
  }
  onRendered(() => {
    const p = document.querySelector('[data-pane="accounts"]');
    if (p && !$('#cal-rules', p)) {
      delete p.dataset.crBound;
      mount();
    }
  });

  window.ChronoCalendarRules = { apply };
})();
