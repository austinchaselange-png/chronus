'use strict';

// Google Calendar side panel: a month grid over a scrolling agenda, read-only.
// Ported from the Things 3 Windows client. Self-contained: it never reads or
// writes tracker data. Ctrl+Alt+C or the title-bar button toggles it.
(function () {
  const tauri = window.__TAURI__;
  const $ = (s, r = document) => r.querySelector(s);
  const esc = v =>
    String(v ?? '').replace(
      /[&<>"']/g,
      ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch],
    );

  /* ---------- backend ---------- */
  const api = tauri
    ? {
        status: () => tauri.core.invoke('gcal_status'),
        setClient: (clientId, clientSecret) => tauri.core.invoke('gcal_set_client', { clientId, clientSecret }),
        connect: () => tauri.core.invoke('gcal_connect'),
        disconnect: () => tauri.core.invoke('gcal_disconnect'),
        calendars: () => tauri.core.invoke('gcal_calendars'),
        setVisible: (id, visible) => tauri.core.invoke('gcal_set_visible', { id, visible }),
        events: (timeMin, timeMax) => tauri.core.invoke('gcal_events', { timeMin, timeMax }),
        openUrl: url => tauri.core.invoke('open_external', { url }),
      }
    : sampleApi();

  function sampleApi() {
    const cals = [
      { id: 'me', name: 'Personal', color: '#039be5', primary: true, visible: true },
      { id: 'school', name: 'Classes', color: '#33b679', primary: false, visible: true },
    ];
    const at = (d, h, m = 0) => {
      const x = new Date();
      x.setDate(x.getDate() + d);
      x.setHours(h, m, 0, 0);
      return x.toISOString();
    };
    const dk = d => {
      const x = new Date();
      x.setDate(x.getDate() + d);
      return dayKey(x);
    };
    const ev = (id, cal, title, start, end, extra = {}) => ({
      id,
      calendarId: cal,
      title,
      start,
      end,
      allDay: false,
      location: null,
      description: null,
      link: 'https://calendar.google.com/',
      meet: null,
      color: cals.find(c => c.id === cal).color,
      declined: false,
      free: false,
      organizer: null,
      attendees: 0,
      ...extra,
    });
    const events = [
      ev('1', 'school', 'BIO213 lecture', at(0, 9), at(0, 10, 15), {
        location: 'Science Hall 104',
        color: '#4285f4',
        label: 'Classes',
      }),
      ev('6', 'school', 'CIS', at(0, 13), at(0, 14, 15), { color: '#4285f4', label: 'Classes' }),
      ev('2', 'me', 'Gym', at(0, 17), at(0, 18)),
      ev('3', 'school', 'ART138 quiz 3', at(1, 11), at(1, 12)),
      ev('4', 'me', 'Study group', at(2, 19), at(2, 21), { meet: 'https://meet.google.com/abc', attendees: 4 }),
      { ...ev('5', 'me', 'Midterm week', dk(5), dk(8)), allDay: true },
    ];
    return {
      status: async () => ({
        configured: true,
        connected: true,
        email: 'sample@example.com',
        lastSyncAt: Date.now(),
        lastError: null,
      }),
      setClient: async () => ({ configured: true, connected: false }),
      connect: async () => ({ configured: true, connected: true }),
      disconnect: async () => ({ configured: true, connected: false }),
      calendars: async () => cals,
      setVisible: async (id, v) => {
        cals.find(c => c.id === id).visible = v;
        return cals;
      },
      events: async () => ({ events, stale: false, fetchedAt: Date.now() }),
      openUrl: async url => window.open(url, '_blank'),
    };
  }

  /* ---------- dates ---------- */
  function dayKey(d) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
  function parseDay(s) {
    const [y, m, d] = s.split('-').map(Number);
    return new Date(y, m - 1, d);
  }
  function addDay(s, n) {
    const d = parseDay(s);
    d.setDate(d.getDate() + n);
    return dayKey(d);
  }
  function monthKey(d) {
    const date = typeof d === 'string' ? parseDay(d.length === 7 ? `${d}-01` : d) : d;
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
  }
  function addMonth(key, n) {
    const [y, m] = key.split('-').map(Number);
    return monthKey(new Date(y, m - 1 + n, 1));
  }
  function monthRange(key) {
    const [y, m] = key.split('-').map(Number);
    return { start: new Date(y, m - 1, 1), end: new Date(y, m, 1) };
  }
  function monthDays(key) {
    const { start } = monthRange(key);
    const first = new Date(start);
    first.setDate(1 - start.getDay());
    return Array.from({ length: 42 }, (_, i) =>
      dayKey(new Date(first.getFullYear(), first.getMonth(), first.getDate() + i)),
    );
  }
  function weekOf(day) {
    const sunday = addDay(day, -parseDay(day).getDay());
    return Array.from({ length: 7 }, (_, i) => addDay(sunday, i));
  }
  const MONTHS = [
    'January',
    'February',
    'March',
    'April',
    'May',
    'June',
    'July',
    'August',
    'September',
    'October',
    'November',
    'December',
  ];
  const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const WEEKDAY_INITIALS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
  function agendaDayTitle(day, today) {
    const d = parseDay(day),
      t = parseDay(today);
    const diff = Math.round((d - t) / 86400000);
    const relative = diff === 0 ? 'Today' : diff === 1 ? 'Tomorrow' : diff === -1 ? 'Yesterday' : null;
    const date = d.toLocaleDateString(
      undefined,
      d.getFullYear() === t.getFullYear()
        ? { month: 'short', day: 'numeric' }
        : { month: 'short', day: 'numeric', year: 'numeric' },
    );
    return { weekday: WEEKDAYS[d.getDay()], date, relative };
  }
  const timeLabel = d =>
    d.toLocaleTimeString(undefined, {
      hour: 'numeric',
      minute: '2-digit',
      ...(window.TimeTrackerCore?.hourCycle?.() || {}),
    });
  // The tracker has 48 wall-clock cells, even on a 23/25-hour DST day.
  // Check each cell's actual occurrences: a repeated hour shares its two cells;
  // a skipped hour has none. Elapsed time since midnight is not a cell index.
  function slotRanges(date, start, end, midpoint = false) {
    const dayStart = parseDay(date),
      dayEnd = parseDay(addDay(date, 1));
    const a = Math.max(+start, +dayStart),
      b = Math.min(+end, +dayEnd);
    if (!(a < b)) return [];
    const offsets = new Set([dayStart.getTimezoneOffset(), new Date(+dayEnd - 1).getTimezoneOffset()]);
    const [y, m, d] = date.split('-').map(Number);
    const midnight = Date.UTC(y, m - 1, d),
      ranges = [];
    for (let slot = 0; slot < 48; slot++) {
      let covered = false;
      for (const offset of offsets) {
        const cellStart = midnight + (slot * 30 + offset) * 60000;
        const middle = new Date(cellStart + 15 * 60000);
        if (dayKey(middle) !== date || middle.getHours() * 60 + middle.getMinutes() !== slot * 30 + 15) continue;
        if (midpoint ? +middle > a && +middle < b : cellStart < b && cellStart + 30 * 60000 > a) {
          covered = true;
          break;
        }
      }
      if (!covered) continue;
      const last = ranges[ranges.length - 1];
      if (last && last.to === slot - 1) last.to = slot;
      else ranges.push({ from: slot, to: slot });
    }
    return ranges;
  }
  function eventBounds(e) {
    return e.allDay
      ? { start: parseDay(e.start), end: parseDay(e.end) }
      : { start: new Date(e.start), end: new Date(e.end) };
  }
  function eventDays(e) {
    const { start, end } = eventBounds(e);
    const days = [];
    let day = dayKey(start);
    const last = dayKey(new Date(Math.max(start.getTime(), end.getTime() - 1)));
    for (let i = 0; i < 400 && day <= last; i++) {
      days.push(day);
      day = addDay(day, 1);
    }
    return days;
  }
  function timeOn(e, day) {
    if (e.allDay) return { label: 'All day', allDay: true };
    const { start, end } = eventBounds(e);
    if (dayKey(start) === day) return { label: timeLabel(start), allDay: false };
    if (dayKey(new Date(end.getTime() - 1)) === day) return { label: `Until ${timeLabel(end)}`, allDay: false };
    return { label: 'All day', allDay: true };
  }
  function rangeLabel(e) {
    const { start, end } = eventBounds(e);
    const f = { weekday: 'short', month: 'short', day: 'numeric' };
    if (e.allDay) {
      // The end date is exclusive: step back one calendar day (not 24 hours, which is wrong across DST changes).
      const lastDay = new Date(end.getFullYear(), end.getMonth(), end.getDate() - 1);
      if (dayKey(lastDay) <= dayKey(start)) return `${start.toLocaleDateString(undefined, f)} · All day`;
      return `${start.toLocaleDateString(undefined, f)} – ${lastDay.toLocaleDateString(undefined, f)}`;
    }
    if (dayKey(start) === dayKey(new Date(end.getTime() - 1)))
      return `${start.toLocaleDateString(undefined, f)} · ${timeLabel(start)} – ${timeLabel(end)}`;
    return `${start.toLocaleDateString(undefined, f)} ${timeLabel(start)} – ${end.toLocaleDateString(undefined, f)} ${timeLabel(end)}`;
  }
  function durationLabel(e) {
    if (e.allDay) return null;
    const { start, end } = eventBounds(e);
    const mins = Math.round((end - start) / 60000);
    if (mins <= 0) return null;
    if (mins < 60) return `${mins} min`;
    const h = Math.floor(mins / 60),
      m = mins % 60;
    return m ? `${h} hr ${m} min` : `${h} hr`;
  }
  function byDay(events) {
    const map = new Map();
    for (const e of events)
      for (const d of eventDays(e)) {
        const list = map.get(d);
        if (list) list.push(e);
        else map.set(d, [e]);
      }
    for (const [d, list] of map)
      list.sort((a, b) => {
        const ta = timeOn(a, d),
          tb = timeOn(b, d);
        if (ta.allDay !== tb.allDay) return ta.allDay ? -1 : 1;
        return eventBounds(a).start - eventBounds(b).start || a.title.localeCompare(b.title);
      });
    return map;
  }
  function plainText(html) {
    if (!/[<&]/.test(html)) return html;
    const withBreaks = html
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|li|h\d)>/gi, '\n')
      .replace(/<li[^>]*>/gi, '• ');
    const doc = new DOMParser().parseFromString(withBreaks, 'text/html');
    return (doc.body.textContent || '').replace(/\n{3,}/g, '\n\n').trim();
  }
  function ago(ms) {
    if (!ms) return 'never';
    const s = Math.round((Date.now() - ms) / 1000);
    if (s < 60) return 'just now';
    if (s < 3600) return `${Math.round(s / 60)} min ago`;
    if (s < 86400) return `${Math.round(s / 3600)} hr ago`;
    return new Date(ms).toLocaleDateString();
  }

  /* ---------- icons ---------- */
  const svg = (size, body) =>
    `<svg width="${size}" height="${size}" viewBox="0 0 16 16" fill="none" aria-hidden="true">${body}</svg>`;
  const IC = {
    cal: s =>
      svg(
        s,
        '<rect x="2" y="2.8" width="12" height="11.2" rx="2.2" fill="currentColor"/><rect x="3.3" y="6.3" width="9.4" height="6.4" rx="1" fill="var(--cal-bg)"/><path d="M5.2 1.6v2.6M10.8 1.6v2.6" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>',
      ),
    search: () =>
      svg(
        15,
        '<circle cx="7" cy="7" r="4.3" stroke="currentColor" stroke-width="1.5"/><path d="m10.3 10.3 3.2 3.2" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>',
      ),
    refresh: spin =>
      `<span class="${spin ? 'cal-spin' : ''}">${svg(14, '<path d="M13 8a5 5 0 1 1-1.5-3.6M13 2.5v2.7h-2.7" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>')}</span>`,
    chev: dir =>
      svg(
        12,
        `<path d="${dir === 'left' ? 'M10 3 5 8l5 5' : dir === 'right' ? 'm6 3 5 5-5 5' : 'm3.5 6 4.5 4.5L12.5 6'}" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>`,
      ),
    plus: () =>
      svg(18, '<path d="M8 3.2v9.6M3.2 8h9.6" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>'),
    check: () =>
      svg(
        10,
        '<path d="m3.6 8.3 2.9 2.9 5.9-6.2" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
      ),
    close: () =>
      svg(12, '<path d="m4 4 8 8M12 4l-8 8" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>'),
    pin: () =>
      svg(
        12,
        '<path d="M8 14s4.5-4.2 4.5-7.5a4.5 4.5 0 0 0-9 0C3.5 9.8 8 14 8 14Z" stroke="currentColor" stroke-width="1.3"/><circle cx="8" cy="6.5" r="1.5" fill="currentColor"/>',
      ),
    people: () =>
      svg(
        12,
        '<circle cx="6" cy="5.5" r="2.2" stroke="currentColor" stroke-width="1.3"/><path d="M2 13c.4-2.2 2-3.4 4-3.4s3.6 1.2 4 3.4M10.5 3.6a2 2 0 0 1 0 3.8M12 9.9c1 .5 1.7 1.5 2 3.1" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/>',
      ),
    video: () =>
      svg(
        13,
        '<rect x="1.8" y="4" width="8.5" height="8" rx="1.6" stroke="currentColor" stroke-width="1.3"/><path d="m10.3 7 3.9-2.2v6.4L10.3 9" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/>',
      ),
  };

  /* ---------- state ---------- */
  // Panel settings are kept in the tracker (preferences.panels: backed up and synced)
  // and mirrored in localStorage, which is all there is before the tracker loads.
  const trackerPrefs = () =>
    typeof state !== 'undefined' && state?.preferences ? (state.preferences.panels ||= {}) : null;
  const pref = (k, v) => {
    const t = trackerPrefs();
    if (v === undefined) {
      const saved = t?.[k];
      if (saved != null) return saved;
      try {
        return localStorage.getItem(k);
      } catch {
        return null;
      }
    }
    try {
      localStorage.setItem(k, v);
    } catch {}
    if (t && t[k] !== v) {
      t[k] = v;
      clearTimeout(prefSaveTimer);
      prefSaveTimer = setTimeout(() => {
        if (typeof save === 'function') save();
      }, 1500);
    }
  };
  let prefSaveTimer = 0;
  const MIN_W = 280,
    MAX_W = 560,
    MIN_SHEET = 480,
    FRESH_MS = 5 * 60000,
    REOPEN_REFRESH_MS = 60000,
    CLOSED_REFRESH_MS = 14.5 * 60000;
  // Months asked to reload while already loading: reloaded when that load finishes.
  const reloadAfter = new Set();
  let refreshing = null,
    refreshAgain = false,
    lastRefreshAt = 0,
    visibilitySeq = 0;
  const clampW = w => Math.round(Math.min(MAX_W, Math.max(MIN_W, w)));
  const now0 = new Date();
  const S = {
    open: pref('chrono.calendar.open') === '1',
    width: clampW(Number(pref('chrono.calendar.width')) || 340),
    collapsed: pref('chrono.calendar.collapsed') === '1',
    status: null,
    calendars: [],
    months: {},
    loading: {},
    error: null,
    month: monthKey(now0),
    agendaFrom: monthKey(now0),
    agendaTo: addMonth(monthKey(now0), 1),
    selectedDay: dayKey(now0),
    scrollToSel: true,
    query: '',
    searching: false,
    menu: false,
    expanded: null,
    setup: { clientId: '', secret: '', busy: false, err: null, edit: false },
  };
  const asError = e =>
    e && typeof e === 'object' && 'message' in e
      ? { code: String(e.code || 'sync'), message: String(e.message) }
      : { code: 'sync', message: String(e) };

  const panel = document.createElement('aside');
  panel.className = 'cal-panel';
  panel.id = 'cal-panel';
  panel.setAttribute('aria-label', 'Google Calendar');

  // The calendar button sits in the Timeline/Range toolbar beside "Fit day" (app.js draws it);
  // clicks reach it here, since the toolbar is redrawn often.
  document.addEventListener('click', e => {
    if (e.target.closest('#toggle-calendar')) setOpen(!S.open);
  });
  // One panel on the right at a time (the Things panel is the other).
  window.addEventListener('chrono:side-panel', e => {
    if (e.detail !== 'calendar' && S.open) setOpen(false);
  });
  // The activities pane keeps its own show/hide setting while the calendar is open
  // (titlebar.js owns that button), so the two panes never fight over it.

  function setOpen(open) {
    S.open = open;
    pref('chrono.calendar.open', open ? '1' : '0');
    document.body.classList.toggle('cal-open', open);
    const btn = document.getElementById('toggle-calendar');
    if (btn) btn.setAttribute('aria-pressed', String(open));
    if (open) {
      window.dispatchEvent(new CustomEvent('chrono:side-panel', { detail: 'calendar' }));
      S.width = clampW(Number(pref('chrono.calendar.width')) || S.width); // shared with the Things panel
      // Every time it opens, the calendar starts on today, at the top of the list.
      const today = dayKey(new Date());
      if (S.status?.connected) showMonth(monthKey(today), today);
      else {
        S.selectedDay = today;
        S.month = S.agendaFrom = monthKey(today);
        S.agendaTo = addMonth(S.month, 1);
        S.scrollToSel = true;
        S.expanded = null;
      }
      (document.querySelector('.shell-body') || document.body).appendChild(panel);
      if (!S.status) init();
      // Coming back to the panel after a while: show what's current.
      else if (S.status.connected && Date.now() - lastRefreshAt > REOPEN_REFRESH_MS) refresh();
      render();
    } else {
      panel.remove();
    }
    window.dispatchEvent(new Event('resize'));
  }

  async function init() {
    try {
      adoptStatus(await api.status());
      S.error = null;
      render();
      if (S.status.connected) await refresh();
    } catch (e) {
      S.error = asError(e);
      render();
    }
  }
  // Everything that learns the sign-in's state goes through here, so the notice beside the
  // save indicator (sync-health.js) follows it with the panel closed too (I-08).
  function adoptStatus(status) {
    S.status = status;
    window.dispatchEvent(new Event('chrono:calendar-status'));
  }
  function setStatus(status) {
    adoptStatus(status);
    if (!status.connected) {
      S.calendars = [];
      S.months = {};
    }
    render();
  }
  // Refreshes asked for while one is running are merged into one follow-up
  // run, so a burst of changes (e.g. "Show all calendars") costs at most two
  // refreshes and the last one always sees the latest settings.
  function refresh() {
    if (refreshing) {
      refreshAgain = true;
      return refreshing;
    }
    refreshing = (async () => {
      do {
        refreshAgain = false;
        lastRefreshAt = Date.now();
        await refreshOnce();
      } while (refreshAgain);
    })().finally(() => {
      refreshing = null;
    });
    return refreshing;
  }
  // One refresh: the calendar list (names, colours, new calendars), then every month in view.
  async function refreshOnce() {
    try {
      S.calendars = await api.calendars();
      S.error = null;
    } catch (e) {
      S.error = asError(e);
      if (S.error.code === 'noAccount') {
        api.status().then(setStatus, () => {});
        return;
      }
    }
    const keys = new Set([addMonth(S.month, -1), S.month, addMonth(S.month, 1)]);
    for (let k = S.agendaFrom; k <= S.agendaTo; k = addMonth(k, 1)) keys.add(k);
    render();
    await Promise.all([...keys].map(k => loadMonth(k, true)));
    api.status().then(
      s => {
        adoptStatus(s);
        render();
      },
      () => {},
    );
  }
  async function loadMonth(key, force = false) {
    if (!S.status?.connected) return;
    // Already loading, maybe with calendars that were just switched on or off: load again after.
    if (S.loading[key]) {
      if (force) reloadAfter.add(key);
      return;
    }
    const have = S.months[key];
    if (have && !force && Date.now() - have.at < FRESH_MS) return;
    S.loading[key] = true;
    render();
    const { start, end } = monthRange(key);
    try {
      const r = await api.events(start.toISOString(), end.toISOString());
      S.months[key] = { events: r.events, at: Date.now(), stale: r.stale, partial: !!r.partial };
      window.dispatchEvent(new Event('chrono:calendar'));
      if (!r.stale && !r.partial) S.error = null;
    } catch (e) {
      S.error = asError(e);
      if (S.error.code === 'noAccount') api.status().then(setStatus, () => {});
    } finally {
      delete S.loading[key];
      render();
      if (reloadAfter.delete(key)) loadMonth(key, true);
    }
  }
  function showMonth(key, day) {
    S.month = key;
    S.agendaFrom = key;
    S.agendaTo = addMonth(key, 1);
    S.selectedDay = day || (key === monthKey(new Date()) ? dayKey(new Date()) : `${key}-01`);
    S.scrollToSel = true;
    S.expanded = null;
    for (const k of [addMonth(key, -1), key, addMonth(key, 1)]) loadMonth(k);
    render();
  }
  const goToday = () => showMonth(monthKey(new Date()), dayKey(new Date()));
  function pickDay(day) {
    const key = monthKey(day);
    if (key < S.agendaFrom || key > S.agendaTo) return showMonth(key, day);
    S.selectedDay = day;
    S.month = key;
    S.scrollToSel = true;
    for (const k of [addMonth(key, -1), key, addMonth(key, 1)]) loadMonth(k);
    render();
  }
  function followDay(day) {
    if (day === S.selectedDay) return;
    const key = monthKey(day);
    const changed = key !== S.month;
    S.selectedDay = day;
    S.month = key;
    if (changed) for (const k of [addMonth(key, -1), key, addMonth(key, 1)]) loadMonth(k);
    renderGrid();
  }
  function extendAgenda() {
    const next = addMonth(S.agendaTo, 1);
    if (next > addMonth(S.agendaFrom, 11)) return;
    S.agendaTo = next;
    loadMonth(next);
  }
  async function setVisible(id, visible) {
    // Shown or hidden at once; hiding needs nothing from Google.
    S.calendars = S.calendars.map(c => (c.id === id ? { ...c, visible } : c));
    render();
    const seq = ++visibilitySeq;
    try {
      const list = await api.setVisible(id, visible);
      // An older answer arriving after a newer toggle mustn't undo it.
      if (seq === visibilitySeq) {
        S.calendars = list;
        render();
      }
      if (visible) await refresh();
    } catch (e) {
      S.error = asError(e);
      S.calendars = S.calendars.map(c => (c.id === id ? { ...c, visible: !visible } : c));
      render();
    }
  }
  const openUrl = url => {
    api.openUrl(url).catch(() => {});
  };

  function loadedEvents() {
    const seen = new Map();
    for (const m of Object.values(S.months)) for (const e of m.events) seen.set(`${e.calendarId}\u001f${e.id}`, e);
    const visible = new Set(S.calendars.filter(c => c.visible).map(c => c.id));
    return [...seen.values()].filter(e => !S.calendars.length || visible.has(e.calendarId));
  }

  /* ---------- rendering ---------- */
  // Same header as the Things panel: icon and title on the left, actions on the right.
  function top(actions = '') {
    return `<header class="cal-top">
      <span class="cal-brand" title="Google Calendar"><img class="cal-gicon" src="assets/gcal-icon@2x.png" width="20" height="20" alt="" draggable="false"></span><span class="cal-top-title">Calendar</span>
      <span class="cal-grow"></span>
      ${actions}
      <button class="cal-icon-btn" data-act="close" aria-label="Hide calendar (Ctrl+Alt+C)" title="Hide Calendar (Ctrl+Alt+C)">${IC.close()}</button>
      <span class="cal-wc-slot"></span>
    </header>`;
  }

  function setupHTML() {
    const st = S.status,
      u = S.setup;
    const form =
      !st.configured || u.edit
        ? `
      <ol class="cal-steps">
        <li>In Google Cloud, use the project you made for Things 3 (or Drive sync), and <a href="#" data-url="https://console.cloud.google.com/apis/library/calendar-json.googleapis.com">enable the Google Calendar API</a>.</li>
        <li>Under <a href="#" data-url="https://console.cloud.google.com/apis/credentials">Credentials</a>, open your <b>Desktop app</b> OAuth client (the Things 3 one works).</li>
        <li>Paste its client ID and secret here.</li>
        <li>Under <a href="#" data-url="https://console.cloud.google.com/auth/audience">Audience</a>, choose <b>Publish app</b>. While it says “Testing”, Google signs you out after 7 days.</li>
      </ol>
      <label class="cal-field"><span>Client ID</span><input id="cal-cid" value="${esc(u.clientId)}" placeholder="1234-abc.apps.googleusercontent.com" spellcheck="false" autocomplete="off"></label>
      <label class="cal-field"><span>Client secret</span><input id="cal-secret" type="password" value="${esc(u.secret)}" placeholder="GOCSPX-…" autocomplete="off"></label>
      <div class="cal-row">${u.edit ? `<button class="cal-btn" data-act="cancel-edit"${u.busy ? ' disabled' : ''}>Cancel</button>` : ''}<button class="cal-btn primary" data-act="save-client"${u.busy ? ' disabled' : ''}>Save</button></div>`
        : '';
    const connect =
      st.configured && !u.edit
        ? `
      <button class="cal-btn primary wide" data-act="connect"${u.busy ? ' disabled' : ''}>${u.busy ? 'Waiting for Google…' : 'Connect Google Calendar'}</button>
      <p class="cal-fine">${u.busy ? 'Finish signing in in your browser, then come back here.' : 'Your browser opens Google’s sign-in page. Only “See your calendars” is requested.'}</p>
      <button class="cal-link" data-act="edit-client"${u.busy ? ' disabled' : ''}>Use a different client ID</button>${st.needsReconnect ? `<button class="cal-link" data-act="forget"${u.busy ? ' disabled' : ''}>Don’t use Google Calendar</button>` : ''}`
        : '';
    const e =
      u.err ||
      st.lastError ||
      (st.needsReconnect
        ? `Google stopped accepting the sign-in for ${st.email}, so Calendar can’t update. Connect again to see new events.`
        : '');
    return `<div class="cal-setup">
      <div class="cal-setup-art"><img class="cal-gicon" src="assets/gcal-icon@2x.png" width="40" height="40" alt="" draggable="false"></div>
      <h2>Google Calendar</h2>
      <p class="cal-lead">See your schedule beside your time log. Read-only: Chronus can look at your events but can never change them.</p>
      ${form}${connect}
      ${e ? `<p class="cal-error-text">${esc(e)}</p>` : ''}
    </div>`;
  }

  function gridHTML(days) {
    const today = dayKey(new Date());
    const cells = S.collapsed ? weekOf(S.selectedDay) : monthDays(S.month);
    const [y, m] = S.month.split('-').map(Number);
    const name = MONTHS[m - 1];
    const week = weekOf(S.selectedDay);
    const cellHTML = d => {
      const evs = days.get(d) || [];
      const colors = [...new Set(evs.filter(e => !e.declined).map(e => e.color))].slice(0, 3);
      const cls = [
        'cal-day',
        S.collapsed || d.startsWith(S.month) ? '' : 'out',
        d === today ? 'today' : '',
        d === S.selectedDay ? 'sel' : '',
        !S.collapsed && week.includes(d) ? 'week' : '',
        d < today ? 'past' : '',
      ]
        .filter(Boolean)
        .join(' ');
      const label = `${parseDay(d).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}${evs.length ? `, ${evs.length} event${evs.length === 1 ? '' : 's'}` : ''}`;
      return `<button class="${cls}" role="gridcell" data-day="${d}" aria-selected="${d === S.selectedDay}" aria-label="${esc(label)}"><span class="cal-num">${Number(d.slice(8))}</span><span class="cal-dots">${colors.map(c => `<i style="background:${esc(c)}"></i>`).join('')}</span></button>`;
    };
    const showToday = S.month !== monthKey(new Date()) || S.selectedDay !== today;
    return `<section class="cal-grid-wrap">
      <div class="cal-month-row">
        <button class="cal-month-title" data-act="today" title="Go to today"><b>${name}</b><span class="cal-year">${y}</span></button>
        <span class="cal-grow"></span>
        ${showToday ? '<button class="cal-today-btn" data-act="today">Today</button>' : ''}
        <button class="cal-icon-btn" data-act="prev" aria-label="${S.collapsed ? 'Previous week' : 'Previous month'}">${IC.chev('left')}</button>
        <button class="cal-icon-btn" data-act="next" aria-label="${S.collapsed ? 'Next week' : 'Next month'}">${IC.chev('right')}</button>
      </div>
      <div class="cal-card">
        <div class="cal-grid" role="grid" aria-label="${name} ${y}">
          ${WEEKDAY_INITIALS.map((d, i) => `<span class="cal-wd" role="columnheader" aria-label="${WEEKDAYS[i]}">${d}</span>`).join('')}
          ${cells.map(cellHTML).join('')}
        </div>
        <button class="cal-grabber" data-act="collapse" aria-label="${S.collapsed ? 'Show the whole month' : 'Show one week'}" title="${S.collapsed ? 'Show month' : 'Show week'}"><span></span></button>
      </div>
    </section>`;
  }

  function eventHTML(e, day, now, calName) {
    const key = `${e.calendarId}\u001f${e.id}@${day}`;
    const open = S.expanded === key;
    const t = timeOn(e, day);
    const past = eventBounds(e).end <= now;
    const sub = e.location || (e.organizer ? `Organized by ${e.organizer}` : null);
    const tag = e.label ? `<span class="cal-label">${esc(e.label)}</span>` : '';
    const main = `<i class="cal-chip" aria-hidden="true"></i><span class="cal-body"><span class="cal-title">${esc(e.title)}</span>${sub || tag ? `<span class="cal-sub">${tag}${sub ? `<span>${esc(sub)}</span>` : ''}</span>` : ''}</span><span class="cal-time">${esc(t.label)}</span>`;
    let detail = '';
    if (open) {
      const desc = e.description ? plainText(e.description) : '';
      const linked = desc
        ? esc(desc).replace(
            /(https:\/\/[^\s<>"')\]]+)/g,
            u =>
              `<a href="#" data-url="${u}">${u.replace(/^https:\/\/(www\.)?/, '').slice(0, 48)}${u.length > 56 ? '…' : ''}</a>`,
          )
        : '';
      const dur = durationLabel(e);
      detail = `<div class="cal-detail">
        <div class="cal-detail-line strong">${esc(rangeLabel(e))}</div>
        ${dur ? `<div class="cal-detail-line">${dur}</div>` : ''}
        ${e.location ? `<button class="cal-detail-line link" data-url="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(e.location)}">${IC.pin()} ${esc(e.location)}</button>` : ''}
        ${e.meet ? `<button class="cal-btn primary small" data-url="${esc(e.meet)}">${IC.video()} Join video call</button>` : ''}
        ${e.attendees > 0 || e.organizer ? `<div class="cal-detail-line">${IC.people()} ${e.attendees > 0 ? `${e.attendees} guest${e.attendees === 1 ? '' : 's'}` : ''}${e.organizer ? `${e.attendees > 0 ? ' · ' : ''}Organizer: ${esc(e.organizer)}` : ''}</div>` : ''}
        ${e.declined ? '<div class="cal-detail-line warn">You declined this event.</div>' : ''}
        ${linked ? `<p class="cal-desc">${linked}</p>` : ''}
        <div class="cal-detail-foot"><span class="cal-detail-cal"><i class="cal-swatch" style="background:${esc(e.color)}"></i> ${esc(calName || 'Calendar')}${e.label ? ` · ${esc(e.label)}` : ''}${e.free ? ' · Free' : ''}</span>${e.link ? `<button class="cal-link" data-url="${esc(e.link)}">Open in Google Calendar</button>` : ''}</div>
      </div>`;
    }
    const cls = [
      'cal-event',
      t.allDay ? 'all-day' : '',
      past ? 'past' : '',
      e.declined ? 'declined' : '',
      open ? 'open' : '',
    ]
      .filter(Boolean)
      .join(' ');
    return `<div class="${cls}"><button class="cal-event-main" data-ev="${esc(key)}" aria-expanded="${open}" style="--ev:${esc(e.color)}">${main}</button>${detail}</div>`;
  }

  function agendaHTML(days, events) {
    const now = new Date(),
      today = dayKey(now);
    const calName = new Map(S.calendars.map(c => [c.id, c.name]));
    const q = S.query.trim().toLowerCase();
    let list;
    if (q) {
      const hits = events.filter(e =>
        [e.title, e.location || '', e.description || '', e.organizer || '', calName.get(e.calendarId) || ''].some(f =>
          f.toLowerCase().includes(q),
        ),
      );
      const m = byDay(hits);
      list = [...m.keys()].sort().map(d => ({ day: d, events: m.get(d) }));
    } else {
      list = [];
      const from = dayKey(monthRange(S.agendaFrom).start),
        to = dayKey(monthRange(S.agendaTo).end);
      for (let d = from; d < to; d = addDay(d, 1)) {
        const evs = days.get(d);
        if (evs?.length || d === today || d === S.selectedDay) list.push({ day: d, events: evs || [] });
      }
    }
    const nowLine = `<div class="cal-now" aria-label="Now, ${esc(timeLabel(now))}"><i></i></div>`;
    const loading = Object.keys(S.loading).length > 0;
    return `<div class="cal-agenda">
      ${q ? `<div class="cal-search-note">${list.length ? `${list.reduce((n, d) => n + d.events.length, 0)} matches in loaded months` : 'No matching events in the loaded months.'}</div>` : ''}
      ${list
        .map(({ day, events: evs }) => {
          const t = agendaDayTitle(day, today);
          const nowIndex =
            day === today ? evs.findIndex(e => !timeOn(e, day).allDay && eventBounds(e).start > now) : -1;
          const rows = evs
            .map((e, i) => (i === nowIndex ? nowLine : '') + eventHTML(e, day, now, calName.get(e.calendarId)))
            .join('');
          const tail = day === today && nowIndex === -1 && evs.some(e => !timeOn(e, day).allDay) ? nowLine : '';
          return `<section class="cal-day-sec${day === today ? ' is-today' : ''}${day === S.selectedDay && !q ? ' is-sel' : ''}" data-agenda-day="${day}">
          <h3 class="cal-day-title"><span class="cal-wday">${t.weekday}</span><span class="cal-date">${esc(t.date)}</span>${t.relative ? `<em class="cal-tag">${t.relative}</em>` : ''}</h3>
          ${evs.length === 0 ? '<p class="cal-none">No events</p>' : ''}${rows}${tail}
        </section>`;
        })
        .join('')}
      ${q ? '' : `<button class="cal-more" data-act="more"${loading ? ' disabled' : ''}>${loading ? 'Loading…' : 'Show more'}</button>`}
    </div>`;
  }

  function connectedHTML() {
    const events = loadedEvents();
    const days = byDay(events);
    const shown = S.calendars.filter(c => c.visible);
    const label = !S.calendars.length
      ? 'Calendars'
      : shown.length === S.calendars.length
        ? 'All Calendars'
        : shown.length === 1
          ? shown[0].name
          : shown.length === 0
            ? 'No Calendars'
            : `${shown.length} Calendars`;
    const all = S.calendars.every(c => c.visible);
    const menu = S.menu
      ? `<div class="cal-menu" role="menu">
      <div class="cal-menu-head">${esc(S.status.email || 'Google Calendar')}</div>
      ${S.calendars.map(c => `<label class="cal-menu-item" role="menuitemcheckbox" aria-checked="${c.visible}"><input class="cal-check-input" type="checkbox" data-cal="${esc(c.id)}"${c.visible ? ' checked' : ''}><i class="cal-check" style="--c:${esc(c.color)}">${IC.check()}</i><span class="cal-grow">${esc(c.name)}</span>${c.primary ? '<span class="cal-menu-tag">Primary</span>' : ''}</label>`).join('')}
      ${S.calendars.length > 1 ? `<button class="cal-menu-btn" data-act="toggle-all">${all ? 'Show only primary' : 'Show all calendars'}</button>` : ''}
      <div class="cal-menu-sep"></div>
      <button class="cal-menu-btn" data-act="open-gcal">Open Google Calendar</button>
      <button class="cal-menu-btn danger" data-act="disconnect">Disconnect</button>
    </div>`
      : '';
    const loading = Object.keys(S.loading).length > 0;
    const stale = Object.values(S.months).some(m => m.stale);
    const partial = !stale && Object.values(S.months).some(m => m.partial);
    const partialText = `Some calendars couldn’t be updated — showing their last saved events.${S.status.lastError ? ` ${S.status.lastError.replace(/^Some calendars couldn't be updated: /, '')}` : ''}`;
    const head = `<div class="cal-set-wrap">
        <button class="cal-set" data-act="menu" aria-haspopup="menu" aria-expanded="${S.menu}"><span class="cal-set-dots" aria-hidden="true">${shown
          .slice(0, 3)
          .map(c => `<i style="background:${esc(c.color)}"></i>`)
          .join('')}</span><span class="cal-set-label">${esc(label)}</span>${IC.chev('down')}</button>
        ${menu}
      </div>
      <button class="cal-icon-btn" data-act="new-event" aria-label="New event in Google Calendar" title="New event (opens Google Calendar)">${IC.plus()}</button>
      <button class="cal-icon-btn${S.searching ? ' on' : ''}" data-act="search" aria-label="Search events" title="Search">${IC.search()}</button>
      <button class="cal-icon-btn" data-act="refresh" aria-label="Refresh" title="Refresh · updated ${esc(ago(S.status.lastSyncAt))}">${IC.refresh(loading)}</button>`;
    return `${top(head)}
      ${S.searching ? `<div class="cal-search">${IC.search()}<input id="cal-q" value="${esc(S.query)}" placeholder="Search loaded events" aria-label="Search events"></div>` : ''}
      ${S.query ? '' : gridHTML(days)}
      ${stale || partial || (S.error && S.error.code !== 'noAccount') ? `<div class="cal-banner${stale || partial ? '' : ' error'}" role="status">${esc(stale ? `Offline — showing events saved ${ago(S.status.lastSyncAt)}.` : partial ? partialText : S.error.message)}</div>` : ''}
      ${agendaHTML(days, events)}`;
  }

  let renderQueued = false,
    tailPad = 0;
  function render() {
    if (!S.open || renderQueued) return;
    renderQueued = true;
    requestAnimationFrame(() => {
      renderQueued = false;
      paint();
    });
  }
  function paint() {
    if (!S.open) return;
    const agenda = $('.cal-agenda', panel);
    // Remember which day is at the top (not a pixel offset): events loading later
    // add days above it, and the same day must stay in view.
    let keep = null;
    if (agenda && !S.scrollToSel) {
      const secs = [...agenda.querySelectorAll('[data-agenda-day]')];
      const top = secs.filter(el => el.offsetTop <= agenda.scrollTop + 1).pop();
      keep = top ? { day: top.dataset.agendaDay, delta: agenda.scrollTop - top.offsetTop } : { px: agenda.scrollTop };
    }
    const focusId = document.activeElement && panel.contains(document.activeElement) ? document.activeElement.id : null;
    const caret = focusId && document.activeElement.selectionStart;
    panel.style.width = `${shownWidth()}px`;
    const body = !S.status
      ? `${top()}<div class="cal-center">${S.error ? `<p class="cal-error-text">${esc(S.error.message)}</p>` : '<div class="cal-spinner"></div>'}</div>`
      : !S.status.connected
        ? `${top()}${setupHTML()}`
        : connectedHTML();
    panel.innerHTML = `<div class="cal-resize" role="separator" aria-orientation="vertical" aria-label="Resize calendar" tabindex="0"></div>${body}`;
    $('.cal-wc-slot', panel)?.remove();
    if (focusId) {
      const el = document.getElementById(focusId);
      if (el) {
        el.focus();
        if (caret != null && el.setSelectionRange)
          try {
            el.setSelectionRange(caret, caret);
          } catch {}
      }
    }
    const box = $('.cal-agenda', panel);
    if (box) {
      if (S.scrollToSel && !S.query) {
        const target = [...box.querySelectorAll('[data-agenda-day]')].find(el => el.dataset.agendaDay >= S.selectedDay);
        programmatic = Date.now();
        // The agenda is the days' offset parent, so offsetTop is already measured from its top.
        // With few events after the day, add room at the end so it can still reach the top.
        // Kept for later redraws (more events loading), so the scroll isn't clamped back.
        tailPad = 0;
        if (target) {
          const base = parseFloat(getComputedStyle(box).paddingBottom) || 0;
          const short = box.clientHeight - (box.scrollHeight - base - target.offsetTop);
          if (short > base) tailPad = Math.ceil(short);
        }
        if (tailPad) box.style.paddingBottom = `${tailPad}px`;
        box.scrollTop = target ? target.offsetTop : 0;
        S.scrollToSel = false;
      } else if (keep) {
        if (tailPad) box.style.paddingBottom = `${tailPad}px`;
        const sec =
          keep.day && [...box.querySelectorAll('[data-agenda-day]')].find(el => el.dataset.agendaDay >= keep.day);
        programmatic = Date.now();
        box.scrollTop = sec ? sec.offsetTop + (sec.dataset.agendaDay === keep.day ? keep.delta : 0) : (keep.px ?? 0);
      }
      box.addEventListener('scroll', onAgendaScroll, { passive: true });
    }
  }
  // Repaints only the grid, so scrolling the agenda doesn't rebuild it.
  function renderGrid() {
    const wrap = $('.cal-grid-wrap', panel);
    if (!wrap) return;
    const tmp = document.createElement('div');
    tmp.innerHTML = gridHTML(byDay(loadedEvents()));
    wrap.replaceWith(tmp.firstElementChild);
  }
  let programmatic = 0;
  function onAgendaScroll(event) {
    const box = event.currentTarget;
    if (box.scrollTop + box.clientHeight > box.scrollHeight - 400 && !S.query) extendAgenda();
    if (Date.now() - programmatic < 400 || S.query) return;
    const topY = box.scrollTop + 8;
    let current = null;
    for (const el of box.querySelectorAll('[data-agenda-day]')) {
      if (el.offsetTop <= topY) current = el.dataset.agendaDay;
      else break;
    }
    if (current) followDay(current);
  }

  /* ---------- events ---------- */
  async function runSetup(f) {
    S.setup.busy = true;
    S.setup.err = null;
    render();
    try {
      await f();
    } catch (e) {
      S.setup.err = asError(e).message;
    } finally {
      S.setup.busy = false;
      render();
    }
  }
  panel.addEventListener('input', e => {
    if (e.target.id === 'cal-q') {
      S.query = e.target.value;
      render();
    }
    if (e.target.id === 'cal-cid') S.setup.clientId = e.target.value;
    if (e.target.id === 'cal-secret') S.setup.secret = e.target.value;
  });
  panel.addEventListener('change', e => {
    const id = e.target.dataset?.cal;
    if (id) setVisible(id, e.target.checked);
  });
  panel.addEventListener('keydown', e => {
    if (e.target.id === 'cal-q' && e.key === 'Escape') {
      e.stopPropagation();
      S.query = '';
      S.searching = false;
      render();
    }
    if (e.target.classList?.contains('cal-resize')) {
      if (e.key === 'ArrowLeft') setWidth(S.width + 20);
      if (e.key === 'ArrowRight') setWidth(S.width - 20);
    }
  });
  panel.addEventListener('click', e => {
    const link = e.target.closest('[data-url]');
    if (link) {
      e.preventDefault();
      openUrl(link.dataset.url);
      return;
    }
    const day = e.target.closest('.cal-day');
    if (day) {
      pickDay(day.dataset.day);
      return;
    }
    const ev = e.target.closest('[data-ev]');
    if (ev) {
      S.expanded = S.expanded === ev.dataset.ev ? null : ev.dataset.ev;
      render();
      return;
    }
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (!act) {
      if (S.menu && !e.target.closest('.cal-menu')) {
        S.menu = false;
        render();
      }
      return;
    }
    const step = n => (S.collapsed ? pickDay(addDay(S.selectedDay, n * 7)) : showMonth(addMonth(S.month, n)));
    switch (act) {
      case 'close':
        setOpen(false);
        break;
      case 'today':
        goToday();
        break;
      case 'prev':
        step(-1);
        break;
      case 'next':
        step(1);
        break;
      case 'collapse':
        S.collapsed = !S.collapsed;
        pref('chrono.calendar.collapsed', S.collapsed ? '1' : '0');
        render();
        break;
      case 'more':
        extendAgenda();
        break;
      case 'menu':
        S.menu = !S.menu;
        render();
        break;
      case 'search':
        S.searching = !S.searching;
        if (!S.searching) S.query = '';
        render();
        if (S.searching) requestAnimationFrame(() => $('#cal-q')?.focus());
        break;
      case 'refresh':
        refresh();
        break;
      case 'toggle-all': {
        const all = S.calendars.every(c => c.visible);
        for (const c of S.calendars) if (c.visible === all && !(all && c.primary)) setVisible(c.id, !all);
        break;
      }
      case 'open-gcal':
        S.menu = false;
        openUrl('https://calendar.google.com/');
        render();
        break;
      case 'disconnect':
        S.menu = false;
        api.disconnect().then(setStatus, err => {
          S.error = asError(err);
          render();
        });
        break;
      case 'new-event': {
        const d = S.selectedDay.replace(/-/g, '');
        openUrl(`https://calendar.google.com/calendar/r/eventedit?dates=${d}T090000/${d}T100000`);
        break;
      }
      case 'save-client':
        runSetup(async () => {
          setStatus(await api.setClient(S.setup.clientId, S.setup.secret));
          S.setup.edit = false;
          S.setup.secret = '';
        });
        break;
      case 'edit-client':
        S.setup.edit = true;
        render();
        break;
      case 'cancel-edit':
        S.setup.edit = false;
        render();
        break;
      case 'forget':
        runSetup(async () => setStatus(await api.disconnect()));
        break;
      case 'connect':
        runSetup(async () => {
          const s = await api.connect();
          setStatus(s);
          if (s.connected) await refresh();
        });
        break;
    }
  });
  document.addEventListener('mousedown', e => {
    if (S.menu && !e.target.closest('.cal-set-wrap')) {
      S.menu = false;
      render();
    }
  });
  panel.addEventListener(
    'wheel',
    e => {
      if (!e.target.closest('.cal-grid-wrap')) return;
      if (Math.abs(e.deltaX) > 30 && Math.abs(e.deltaX) > Math.abs(e.deltaY) * 2)
        S.collapsed
          ? pickDay(addDay(S.selectedDay, (e.deltaX > 0 ? 1 : -1) * 7))
          : showMonth(addMonth(S.month, e.deltaX > 0 ? 1 : -1));
    },
    { passive: true },
  );

  function setWidth(w) {
    S.width = clampW(w);
    pref('chrono.calendar.width', String(S.width));
    panel.style.width = `${shownWidth()}px`;
    window.dispatchEvent(new Event('resize'));
  }
  // In a narrow window the panel gives way so the sheet keeps MIN_SHEET px;
  // the saved width comes back when the window grows again.
  function shownWidth() {
    const side = document.querySelector('.sidebar')?.getBoundingClientRect().width || 0,
      room = Math.floor(innerWidth - side - MIN_SHEET);
    // Too narrow for the grid and the panel side by side: the panel floats over the grid instead.
    panel.classList.toggle('is-overlay', room < MIN_W);
    return room < MIN_W
      ? Math.max(240, Math.min(S.width, Math.floor(innerWidth - side - 24)))
      : Math.min(S.width, room);
  }
  window.addEventListener('resize', () => {
    if (S.open) {
      const w = `${shownWidth()}px`;
      if (panel.style.width !== w) panel.style.width = w;
    }
  });
  panel.addEventListener('pointerdown', e => {
    const handle = e.target.closest('.cal-resize');
    if (!handle) return;
    e.preventDefault();
    const startX = e.clientX,
      startW = panel.offsetWidth;
    handle.setPointerCapture(e.pointerId);
    document.body.classList.add('cal-resizing');
    const move = ev => setWidth(startW + (startX - ev.clientX));
    const up = () => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', up);
      document.body.classList.remove('cal-resizing');
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', up);
  });
  panel.addEventListener('dblclick', e => {
    if (e.target.closest('.cal-resize')) setWidth(340);
  });

  document.addEventListener('keydown', e => {
    if (e.ctrlKey && e.altKey && !e.shiftKey && (e.key === 'c' || e.key === 'C')) {
      e.preventDefault();
      setOpen(!S.open);
    }
  });

  // Keep it current: every 5 minutes while the window can be seen, and as soon
  // as it comes back (focus or un-minimize) after a couple of minutes away.
  // Nothing is fetched or redrawn while Chronus is minimized or hidden.
  // With the panel closed, events on the Timeline are refreshed every 15 minutes (I-08).
  let lastTick = Date.now();
  const tick = () => {
    lastTick = Date.now();
    if (!S.status?.connected) return;
    if (S.open || (window.ChronoTimelineEvents?.shown?.() && Date.now() - lastRefreshAt >= CLOSED_REFRESH_MS))
      refresh();
  };
  const onBack = () => {
    if (!document.hidden && Date.now() - lastTick > 2 * 60000) tick();
  };
  setInterval(() => {
    if (!document.hidden) tick();
  }, 5 * 60000);
  window.addEventListener('focus', onBack);
  document.addEventListener('visibilitychange', onBack);
  // Moves the "now" line and past/future shading along.
  setInterval(() => {
    if (!document.hidden && S.open && S.status?.connected) render();
  }, 60000);

  // Shared with Quick Find and the Timeline's calendar blocks (timeline-events.js).
  window.ChronoCalendar = {
    slotRanges,
    connected: () => !!S.status?.connected,
    // Google stopped accepting the sign-in, and nobody has said to stop using it.
    signedOut: () => !!S.status && !S.status.connected && !!S.status.needsReconnect,
    open: () => {
      if (!S.open) setOpen(true);
    },
    events: () => loadedEvents(),
    // Months loaded completely (not offline or partly failed): safe to judge an event as gone.
    freshMonths: () =>
      Object.entries(S.months)
        .filter(([, m]) => !m.stale && !m.partial)
        .map(([k]) => k),
    show: e => {
      if (!S.open) setOpen(true);
      const day = e.allDay ? e.start.slice(0, 10) : dayKey(new Date(e.start));
      pickDay(day);
    },
    ensure: key => {
      if (S.status?.connected) loadMonth(key);
    },
  };
  // Once the tracker has loaded, its saved panel settings win.
  window.addEventListener('chrono:ready', () => {
    const open = pref('chrono.calendar.open') === '1';
    S.width = clampW(Number(pref('chrono.calendar.width')) || S.width);
    S.collapsed = pref('chrono.calendar.collapsed') === '1';
    if (open !== S.open) setOpen(open);
    else if (S.open) render();
  });
  setOpen(S.open);
  // Without the panel open, still load this month so the Timeline can show events.
  if (!S.open)
    api.status().then(
      st => {
        adoptStatus(st);
        if (st.connected) refresh();
      },
      () => {},
    );
})();
