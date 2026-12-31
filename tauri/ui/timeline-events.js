'use strict';

// Google Calendar events on the Timeline: a thin bar in the event's colour along
// the bottom of its day, under the half-hours it covers. Hover names it; click
// selects that time and opens the activity picker, so an event can be logged in
// one step. Settings › Timeline › Cells › Show calendar events turns it off.
(function () {
  const appState = () => (typeof state !== 'undefined' && state?.days ? state : null);
  const GRID_VIEWS = ['tracker', 'monthly', 'range'];
  const time = d =>
    d.toLocaleTimeString(undefined, {
      hour: 'numeric',
      minute: '2-digit',
      ...(window.TimeTrackerCore?.hourCycle?.() || {}),
    });
  // When each month was last asked for. Asking once per launch left a session open for days
  // without new events (audit 2026-12-27, I-08); the panel fetches only what has gone old.
  const asked = new Map(),
    ASK_AGAIN_MS = 15 * 60000;

  function enabled() {
    const s = appState();
    return (
      s &&
      s.preferences.calendarOnTimeline !== false &&
      window.ChronoCalendar?.connected?.() &&
      GRID_VIEWS.includes(document.body.dataset.page)
    );
  }

  // Timed events on one date, as half-hour ranges clipped to that day.
  function blocksFor(date, events) {
    const out = [];
    const dayStart = new Date(`${date}T00:00:00`),
      dayEnd = new Date(dayStart);
    dayEnd.setDate(dayEnd.getDate() + 1);
    for (const e of events) {
      if (e.allDay || e.declined) continue;
      const s = new Date(e.start),
        en = new Date(e.end);
      if (!(s < dayEnd && en > dayStart)) continue;
      if (en <= Date.now()) continue; // finished events disappear
      for (const { from, to } of window.ChronoCalendar.slotRanges(date, s, en)) {
        out.push({ e, from, to, s, en });
      }
    }
    return out.sort((x, y) => x.from - y.from);
  }

  function paint() {
    queued = false;
    document.querySelectorAll('.cal-block').forEach(el => el.remove());
    if (!enabled()) return;
    const rows = [...document.querySelectorAll('.grid-row[data-grid-date]')];
    if (!rows.length) return;
    // Make sure the months on screen are loaded.
    for (const key of new Set(rows.map(r => r.dataset.gridDate.slice(0, 7))))
      if (!(Date.now() - asked.get(key) < ASK_AGAIN_MS)) {
        asked.set(key, Date.now());
        window.ChronoCalendar.ensure?.(key);
      }
    const events = window.ChronoCalendar.events() || [];
    if (!events.length) return;
    for (const row of rows) {
      const date = row.dataset.gridDate;
      for (const { e, from, to, s, en } of blocksFor(date, events)) {
        const el = document.createElement('button');
        el.type = 'button';
        el.className = 'cal-block';
        el.style.setProperty('--c', e.color || 'var(--t-blue)');
        el.style.left = `calc(var(--day-col) + var(--date-col) + var(--slot-w, var(--slot)) * ${from})`;
        el.style.width = `calc(var(--slot-w, var(--slot)) * ${to - from + 1})`;
        el.dataset.date = date;
        el.dataset.from = from;
        el.dataset.to = to;
        el.title = `${e.title}\n${time(s)} – ${time(en)}${e.location ? `\n${e.location}` : ''}\nClick to log this time`;
        // Plain text: setAttribute doesn't parse HTML (escaping it was read out as "&amp;").
        el.setAttribute('aria-label', `${e.title}, ${time(s)} to ${time(en)}. Log this time.`);
        row.appendChild(el);
      }
    }
  }
  let queued = false;
  const queue = () => {
    if (!queued) {
      queued = true;
      requestAnimationFrame(paint);
    }
  };

  document.addEventListener(
    'click',
    e => {
      const b = e.target.closest('.cal-block');
      if (!b) return;
      e.preventDefault();
      e.stopPropagation();
      window.selectSlots?.(b.dataset.date, Number(b.dataset.from), Number(b.dataset.to), { pick: true });
    },
    true,
  );
  window.addEventListener('chrono:calendar', queue);
  const app = document.getElementById('app');
  if (app) new MutationObserver(queue).observe(app, { childList: true });
  new MutationObserver(queue).observe(document.body, { attributes: true, attributeFilter: ['data-page'] });
  // Rows added by "show earlier/more days" and redraws after edits.
  let bodyObserver = null;
  setInterval(() => {
    const body = document.querySelector('.grid-body');
    if (body && bodyObserver?.target !== body) {
      bodyObserver?.disconnect();
      const ob = new MutationObserver(m => {
        if (m.some(x => [...x.addedNodes].some(n => n.classList?.contains('grid-row')))) queue();
      });
      ob.observe(body, { childList: true });
      bodyObserver = { target: body, disconnect: () => ob.disconnect() };
      queue();
    }
  }, 1000);
  setInterval(() => {
    if (!document.hidden) queue();
  }, 60000); // finished events drop off
  window.ChronoTimelineEvents = { refresh: queue, shown: () => Boolean(enabled()) };
})();
