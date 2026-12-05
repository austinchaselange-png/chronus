'use strict';

// Things side panel: Today (with This Evening), Upcoming and the Inbox from
// Things Cloud, through the Things 3 app's sync engine on the Rust side.
// It can tick, rename, add notes and deadlines to, schedule (any day, Anytime,
// Someday, Inbox), cancel and delete to-dos, tick and add checklist items, and
// add to-dos to Today, This Evening or the Inbox. Right-click a to-do for its menu.
// It shares the right-hand spot with the calendar (opening one closes the
// other), feeds the sidebar's Things tile, and never touches tracker data.
// Title-bar button, View › Things or Ctrl+Alt+T toggles it.
(function () {
  const tauri = window.__TAURI__;
  const $ = (s, r = document) => r.querySelector(s);
  const esc = v =>
    String(v ?? '').replace(
      /[&<>"']/g,
      ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch],
    );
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

  /* ---------- backend ---------- */
  const call = (cmd, args) => tauri.core.invoke(cmd, args);
  const api = tauri
    ? {
        status: () => call('things_status'),
        connect: (email, password) => call('things_connect', { email, password }),
        connectFromThings3: () => call('things_connect_from_things3'),
        disconnect: () => call('things_disconnect'),
        view: () => call('things_view'),
        refresh: () => call('things_refresh'),
        setDone: (id, done, baseRev) => call('things_set_done', { id, done, baseRev }),
        setChecklist: (id, done, baseRev) => call('things_set_checklist', { id, done, baseRev }),
        schedule: (id, when, baseRev) => call('things_schedule', { id, when, baseRev }),
        create: (title, evening, when) => call('things_create', { title, evening, when: when || null, notes: null }),
        update: (id, baseRev, fields) => call('things_update', { id, baseRev, ...fields }),
        trash: (id, trashed, baseRev) => call('things_set_trashed', { id, trashed, baseRev }),
        cancel: (id, canceled, baseRev) => call('things_set_canceled', { id, canceled, baseRev }),
        addChecklist: (taskId, title) => call('things_add_checklist', { taskId, title }),
        open: id => call('things_open', { id }),
      }
    : sampleApi();

  // Browser preview only: a small made-up account.
  function sampleApi() {
    const d = n => {
      const x = new Date();
      x.setDate(x.getDate() + n);
      return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
    };
    let n = 100;
    const it = (id, title, extra = {}) => ({
      id,
      rev: 1,
      title,
      done: false,
      evening: false,
      startDate: d(0),
      deadline: null,
      reminder: null,
      context: null,
      tags: [],
      checklistDone: 0,
      checklistTotal: 0,
      checklist: [],
      hasNotes: false,
      notes: '',
      repeats: false,
      dueOnly: false,
      ...extra,
      ...(extra.checklist
        ? { checklistTotal: extra.checklist.length, checklistDone: extra.checklist.filter(c => c.done).length }
        : {}),
    });
    const cl = (id, title, done) => ({ id, rev: 1, title, done });
    let connected = true;
    const data = {
      day: [
        it('a', 'Read BIO213 chapter 4', {
          context: 'Classes',
          checklist: [
            cl('a1', 'Sections 4.1–4.3', true),
            cl('a2', 'Practice questions', false),
            cl('a3', 'Flash cards', false),
          ],
          notes: 'Focus on the appendicular skeleton.\nSlides: https://example.com/bio213',
          hasNotes: true,
        }),
        it('b', 'CIS lab write-up', { context: 'Classes', deadline: d(1), tags: ['School'] }),
        it('h', 'Scholarship essay', { startDate: null, deadline: d(0), dueOnly: true, context: 'Admin' }),
        it('c', 'Email advisor', { done: true }),
        it('d', 'Laundry', { repeats: true }),
      ],
      evening: [it('e', 'Call home', { evening: true })],
      upcoming: [
        { date: d(1), items: [it('f', 'ART138 quiz 3 review', { startDate: d(1), context: 'Classes' })] },
        { date: d(3), items: [it('g', 'Pay rent', { startDate: d(3), reminder: '09:00' })] },
        { date: d(12), items: [it('i', 'Dentist', { startDate: d(12) })] },
      ],
      inbox: [
        it('j', 'Look into summer internships', { startDate: null }),
        it('k', 'Buy printer ink', { startDate: null }),
      ],
    };
    const lists = () => [data.day, data.evening, data.inbox, ...data.upcoming.map(g => g.items)];
    const trash = new Map();
    // Puts a to-do where `when` says, like the Things engine would.
    const place = (x, when) => {
      const day = when === 'tomorrow' ? d(1) : /^\d{4}-\d{2}-\d{2}$/.test(when) ? when : null;
      if (when === 'today' || (day && day <= d(0))) data.day.push({ ...x, evening: false, startDate: d(0) });
      else if (when === 'evening') data.evening.push({ ...x, evening: true, startDate: d(0) });
      else if (when === 'inbox') data.inbox.push({ ...x, evening: false, startDate: null });
      else if (day) {
        let g = data.upcoming.find(u => u.date === day);
        if (!g) {
          g = { date: day, items: [] };
          data.upcoming.push(g);
          data.upcoming.sort((a, b) => a.date.localeCompare(b.date));
        }
        g.items.push({ ...x, evening: false, startDate: day });
      }
    };
    const find = id => {
      for (const l of lists()) {
        const i = l.findIndex(x => x.id === id);
        if (i >= 0) return { l, i, x: l[i] };
      }
      return null;
    };
    const status = () => ({
      connected,
      email: connected ? 'sample@example.com' : null,
      things3Email: connected ? null : 'sample@example.com',
      lastSyncAt: Date.now(),
      lastError: null,
      canWrite: true,
    });
    const view = () => ({ status: status(), today: d(0), ...JSON.parse(JSON.stringify(data)), later: 2 });
    return {
      status: async () => status(),
      connect: async () => {
        connected = true;
        return status();
      },
      connectFromThings3: async () => {
        connected = true;
        return status();
      },
      disconnect: async () => {
        connected = false;
        return status();
      },
      view: async () => view(),
      refresh: async () => view(),
      setDone: async (id, done) => {
        const f = find(id);
        if (f) f.x.done = done;
        return view();
      },
      setChecklist: async (id, done) => {
        for (const l of lists())
          for (const x of l)
            for (const c of x.checklist)
              if (c.id === id) {
                c.done = done;
                x.checklistDone = x.checklist.filter(y => y.done).length;
              }
        return view();
      },
      schedule: async (id, when) => {
        const f = find(id);
        if (!f) return view();
        f.l.splice(f.i, 1);
        place(f.x, when);
        return view();
      },
      create: async (title, evening, when) => {
        place(it(`n${n++}`, title), when || (evening ? 'evening' : 'today'));
        return view();
      },
      update: async (id, _rev, fields) => {
        const f = find(id);
        if (f) {
          if (fields.title != null) f.x.title = fields.title;
          if (fields.notes != null) {
            f.x.notes = fields.notes;
            f.x.hasNotes = !!fields.notes.trim();
          }
          if ('deadline' in fields) f.x.deadline = fields.deadline;
        }
        return view();
      },
      trash: async (id, trashed) => {
        if (trashed) {
          const f = find(id);
          if (f) {
            f.l.splice(f.i, 1);
            trash.set(id, f.x);
          }
        } else if (trash.has(id)) {
          const x = trash.get(id);
          trash.delete(id);
          place(
            x,
            x.evening ? 'evening' : x.startDate && x.startDate > d(0) ? x.startDate : x.startDate ? 'today' : 'inbox',
          );
        }
        return view();
      },
      cancel: async (id, canceled) => {
        const f = find(id);
        if (f && canceled) f.l.splice(f.i, 1);
        return view();
      },
      addChecklist: async (taskId, title) => {
        const f = find(taskId);
        if (f) {
          f.x.checklist.push(cl(`c${n++}`, title, false));
          f.x.checklistTotal++;
        }
        return view();
      },
      open: async () => {},
    };
  }

  /* ---------- dates ---------- */
  const parseDay = s => {
    const [y, m, d] = s.split('-').map(Number);
    return new Date(y, m - 1, d);
  };
  const daysFrom = (a, b) => Math.round((parseDay(b) - parseDay(a)) / 86400000);
  function dayTitle(date, today) {
    const n = daysFrom(today, date),
      d = parseDay(date);
    if (n === 1) return { main: 'Tomorrow', sub: d.toLocaleDateString(undefined, { weekday: 'long' }) };
    if (n < 7)
      return {
        main: d.toLocaleDateString(undefined, { weekday: 'long' }),
        sub: d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }),
      };
    return {
      main: d.toLocaleDateString(undefined, { month: 'long', day: 'numeric' }),
      sub: d.toLocaleDateString(undefined, { weekday: 'short' }),
    };
  }
  function deadlineLabel(date, today) {
    const n = daysFrom(today, date);
    if (n < 0) return { text: n === -1 ? 'Due yesterday' : `${-n} days overdue`, tone: 'late' };
    if (n === 0) return { text: 'Due today', tone: 'late' };
    if (n === 1) return { text: 'Due tomorrow', tone: 'soon' };
    return {
      text:
        n < 7
          ? `Due ${parseDay(date).toLocaleDateString(undefined, { weekday: 'short' })}`
          : parseDay(date).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }),
      tone: n <= 3 ? 'soon' : '',
    };
  }
  const reminderLabel = hhmm => {
    const [h, m] = hhmm.split(':').map(Number);
    const x = new Date();
    x.setHours(h, m, 0, 0);
    return x.toLocaleTimeString(undefined, {
      hour: 'numeric',
      minute: '2-digit',
      ...(window.TimeTrackerCore?.hourCycle?.() || {}),
    });
  };
  function ago(ms) {
    if (!ms) return 'not yet';
    const s = Math.round((Date.now() - ms) / 1000);
    if (s < 60) return 'just now';
    if (s < 3600) return `${Math.round(s / 60)} min ago`;
    return new Date(ms).toLocaleTimeString(undefined, {
      hour: 'numeric',
      minute: '2-digit',
      ...(window.TimeTrackerCore?.hourCycle?.() || {}),
    });
  }

  /* ---------- icons ---------- */
  const svg = (size, body, cls = '') =>
    `<svg class="${cls}" width="${size}" height="${size}" viewBox="0 0 16 16" fill="none" aria-hidden="true">${body}</svg>`;
  // A neutral checklist tile, not Things' own app icon (audit 2026-11-14, #11): the panel
  // talks to Things Cloud through an unofficial client, so it doesn't wear their brand.
  const LOGO = (size, cls = '') =>
    `<span class="th-logo ${cls}" style="width:${size}px;height:${size}px"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="4"/><path d="m8.5 12.3 2.6 2.6 4.6-5.2"/></svg></span>`;
  const IC = {
    star: s =>
      svg(
        s,
        '<path d="M8 1.4l2 4.15 4.55.6-3.33 3.14.85 4.51L8 11.6l-3.98 2.2.85-4.51L1.45 6.15 6 5.55z" fill="currentColor"/>',
      ),
    moon: s => svg(s, '<path d="M13.4 10.3A5.7 5.7 0 0 1 5.7 2.6a5.7 5.7 0 1 0 7.7 7.7z" fill="currentColor"/>'),
    cal: s =>
      svg(
        s,
        '<rect x="2" y="2.8" width="12" height="11.2" rx="2.2" fill="currentColor"/><rect x="3.3" y="6.3" width="9.4" height="6.4" rx="1" fill="var(--th-bg)"/><path d="M5.2 1.6v2.6M10.8 1.6v2.6" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>',
      ),
    inbox: s =>
      svg(
        s,
        '<path d="M2 9.2 3.8 3.4A1.4 1.4 0 0 1 5.1 2.5h5.8a1.4 1.4 0 0 1 1.3.9L14 9.2V12a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 12z" fill="currentColor"/><path d="M2.6 9h3l.9 1.6h3l.9-1.6h3" stroke="var(--th-bg)" stroke-width="1.3" stroke-linejoin="round"/>',
      ),
    box: s =>
      svg(
        s,
        '<rect x="2" y="5" width="12" height="9" rx="1.6" stroke="currentColor" stroke-width="1.4"/><path d="M1.5 2.5h13v2.5h-13zM6 8h4" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" stroke-linecap="round"/>',
      ),
    check: () =>
      svg(
        10,
        '<path d="m3.4 8.4 3 3 6.2-6.6" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/>',
      ),
    refresh: spin =>
      `<span class="${spin ? 'th-spin' : ''}">${svg(14, '<path d="M13 8a5 5 0 1 1-1.5-3.6M13 2.5v2.7h-2.7" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>')}</span>`,
    close: () =>
      svg(12, '<path d="m4 4 8 8M12 4l-8 8" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>'),
    more: () =>
      svg(
        14,
        '<circle cx="3.5" cy="8" r="1.3" fill="currentColor"/><circle cx="8" cy="8" r="1.3" fill="currentColor"/><circle cx="12.5" cy="8" r="1.3" fill="currentColor"/>',
      ),
    flag: () =>
      svg(
        10,
        '<path d="M3.5 14V2.5M3.5 2.5h8l-1.8 3 1.8 3h-8" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>',
      ),
    list: () =>
      svg(
        10,
        '<path d="M2.5 4h1M6 4h7.5M2.5 8h1M6 8h7.5M2.5 12h1M6 12h7.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>',
      ),
    note: () =>
      svg(
        10,
        '<path d="M3 2.5h7l3 3v8H3z" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/><path d="M5.5 8h5M5.5 10.8h3.5" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>',
      ),
    repeat: () =>
      svg(
        10,
        '<path d="M2.8 7.2a4.5 4.5 0 0 1 7.7-3.1l1.5 1.4M13.2 8.8a4.5 4.5 0 0 1-7.7 3.1L4 10.5M12 2.5v3h-3M4 13.5v-3h3" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>',
      ),
    bell: () =>
      svg(
        10,
        '<path d="M4 11.5V7.2a4 4 0 0 1 8 0v4.3l1.3 1.2H2.7zM6.5 14h3" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>',
      ),
    plus: () => svg(12, '<path d="M8 3v10M3 8h10" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>'),
    chev: open =>
      svg(
        10,
        open
          ? '<path d="m4 6 4 4 4-4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>'
          : '<path d="m6 4 4 4-4 4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>',
      ),
    out: () =>
      svg(
        11,
        '<path d="M9.5 2.5h4v4M13.5 2.5 8 8M11.5 9.5v3a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1h3" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>',
      ),
    trash: () =>
      svg(
        12,
        '<path d="M2.8 4.3h10.4M6.2 4.3V2.8h3.6v1.5M4.2 4.3l.6 9h6.4l.6-9M6.8 6.8v4.2M9.2 6.8v4.2" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"/>',
      ),
    pencil: () =>
      svg(
        11,
        '<path d="M10.6 2.6 13.4 5.4 5.6 13.2l-3.4.6.6-3.4z" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/>',
      ),
    layers: s =>
      svg(
        s,
        '<path d="M8 2 14 5 8 8 2 5z" fill="currentColor"/><path d="m2 8.2 6 3 6-3M2 11.2l6 3 6-3" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/>',
      ),
    tick: on =>
      `<svg class="th-tick" width="12" height="12" viewBox="0 0 16 16" aria-hidden="true">${on ? '<path d="m3.4 8.4 3 3 6.2-6.6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>' : ''}</svg>`,
  };
  // Things' progress pie: a ring that fills as the day's to-dos get done.
  const pie = (f, size = 16) => {
    const a = Math.max(0, Math.min(1, f)) * 2 * Math.PI,
      r = 5,
      x = 8 + r * Math.sin(a),
      y = 8 - r * Math.cos(a);
    const wedge =
      f >= 1
        ? `<circle cx="8" cy="8" r="${r}" fill="currentColor"/>`
        : f > 0
          ? `<path d="M8 8V3A${r} ${r} 0 ${f > 0.5 ? 1 : 0} 1 ${x.toFixed(2)} ${y.toFixed(2)}Z" fill="currentColor"/>`
          : '';
    return svg(size, `<circle cx="8" cy="8" r="6.6" stroke="currentColor" stroke-width="1.4"/>${wedge}`, 'th-pie');
  };

  /* ---------- state ---------- */
  // Same width limits and saved width as the calendar, so switching panels doesn't jump.
  const MIN_W = 280,
    MAX_W = 560,
    MIN_SHEET = 480;
  let WIDTH = Math.max(MIN_W, Math.min(MAX_W, Number(pref('chrono.calendar.width')) || 340));
  const S = {
    open: false,
    view: null,
    status: null,
    loading: false,
    error: null,
    menu: false,
    pending: new Map(),
    justDone: new Set(),
    expanded: null,
    adding: false,
    draft: '',
    draftEvening: false,
    addingTo: 'today',
    editing: null,
    editValue: '',
    ctx: null,
    clDraft: '',
    showDone: pref('chrono.things.showDone') !== '0',
    days: Number(pref('chrono.things.days')) || 14,
    inboxOpen: pref('chrono.things.inboxOpen') === '1',
    undo: null,
    setup: { email: '', password: '', busy: false, err: null, manual: false },
  };
  const asMessage = e => (e && typeof e === 'object' && 'message' in e ? String(e.message) : String(e));

  const panel = document.createElement('aside');
  panel.className = 'th-panel';
  panel.id = 'things-panel';
  panel.setAttribute('aria-label', 'Things');

  function shownWidth() {
    const side = document.querySelector('.sidebar')?.getBoundingClientRect().width || 0,
      room = Math.floor(innerWidth - side - MIN_SHEET);
    // Too narrow for the grid and the panel side by side: the panel floats over the grid instead.
    panel.classList.toggle('is-overlay', room < MIN_W);
    return room < MIN_W ? Math.max(240, Math.min(WIDTH, Math.floor(innerWidth - side - 24))) : Math.min(WIDTH, room);
  }
  window.addEventListener('resize', () => {
    if (S.open) panel.style.width = `${shownWidth()}px`;
  });

  const panelOn = () => window.ChronoPanels?.isOn('things') === true;
  function setOpen(open) {
    if (open && !panelOn()) return; // switched off in Settings (F-14)
    S.open = open;
    pref('chrono.things.open', open ? '1' : '0');
    document.body.classList.toggle('things-open', open);
    document.getElementById('toggle-things')?.setAttribute('aria-pressed', String(open));
    if (open) {
      window.dispatchEvent(new CustomEvent('chrono:side-panel', { detail: 'things' }));
      WIDTH = Math.max(MIN_W, Math.min(MAX_W, Number(pref('chrono.calendar.width')) || WIDTH));
      (document.querySelector('.shell-body') || document.body).appendChild(panel);
      panel.style.width = `${shownWidth()}px`;
      load();
    } else {
      panel.remove();
      S.justDone.clear();
      S.expanded = null;
      S.adding = false;
      S.menu = false;
    }
    window.dispatchEvent(new Event('resize'));
  }
  window.addEventListener('chrono:side-panel', e => {
    if (e.detail !== 'things' && S.open) setOpen(false);
  });
  document.addEventListener('click', e => {
    if (e.target.closest('#toggle-things')) setOpen(!S.open);
  });
  document.addEventListener('keydown', e => {
    if (e.ctrlKey && e.altKey && !e.shiftKey && (e.key === 't' || e.key === 'T')) {
      e.preventDefault();
      setOpen(!S.open);
    }
  });

  /* ---------- data ---------- */
  // The sidebar's Things tile reads the latest lists from here.
  function publish() {
    window.ChronoThings = {
      view: S.view,
      status: S.status,
      open: () => {
        if (!S.open) setOpen(true);
      },
    };
    window.dispatchEvent(new Event('chrono:things'));
  }
  async function load() {
    try {
      const v = await api.view();
      S.view = v;
      S.status = v.status;
      S.error = null;
    } catch (e) {
      S.error = asMessage(e);
    }
    publish();
    render();
    if (S.status?.connected && wanted()) refresh();
  }
  let refreshing = null;
  function refresh() {
    if (refreshing || !S.status?.connected) return refreshing;
    S.loading = true;
    render();
    refreshing = api
      .refresh()
      .then(
        v => {
          apply(v);
          S.error = null;
        },
        e => {
          S.error = asMessage(e);
        },
      )
      .finally(() => {
        S.loading = false;
        refreshing = null;
        publish();
        render();
      });
    return refreshing;
  }
  // A fresh view from Rust; to-dos still being saved keep what the person chose.
  function apply(v) {
    for (const it of allItems(v)) if (S.pending.has(it.id)) it.done = S.pending.get(it.id);
    S.view = v;
    S.status = v.status;
  }
  const allItems = v => [
    ...(v?.day || []),
    ...(v?.evening || []),
    ...(v?.inbox || []),
    ...(v?.upcoming || []).flatMap(g => g.items),
  ];
  const findItem = id => allItems(S.view).find(x => x.id === id);

  async function write(run, failText) {
    try {
      apply(await run());
      S.error = null;
      publish();
      return true;
    } catch (e) {
      S.error = `${failText}: ${asMessage(e)}`;
      return false;
    } finally {
      render();
    }
  }

  async function toggleDone(id, { fromUndo = false } = {}) {
    const item = findItem(id);
    if (!item || !S.status?.canWrite || S.pending.has(id)) return;
    const done = !item.done;
    item.done = done;
    S.pending.set(id, done);
    if (done) S.justDone.add(id);
    render();
    const ok = await write(() => api.setDone(id, done, item.rev), `Couldn’t update “${item.title}”`);
    S.pending.delete(id);
    if (!ok) {
      const again = findItem(id);
      if (again) again.done = !done;
    }
    if (ok && done && !fromUndo) showUndo(`Completed “${item.title}”`, () => toggleDone(id, { fromUndo: true }));
    render();
  }
  async function toggleChecklist(id) {
    for (const it of allItems(S.view)) {
      const c = it.checklist.find(x => x.id === id);
      if (!c || !S.status?.canWrite) continue;
      c.done = !c.done;
      it.checklistDone += c.done ? 1 : -1;
      render();
      await write(() => api.setChecklist(id, c.done, c.rev), `Couldn’t update “${c.title}”`);
      return;
    }
  }
  const WHEN_LABEL = {
    today: 'Today',
    evening: 'This Evening',
    tomorrow: 'Tomorrow',
    anytime: 'Anytime',
    someday: 'Someday',
    inbox: 'the Inbox',
  };
  const whenLabel = when =>
    WHEN_LABEL[when] ||
    parseDay(when).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
  // Where a to-do sits now, as a value schedule() takes, so a move can be undone.
  function whereIs(id) {
    const v = S.view;
    if (!v) return null;
    if (v.inbox.some(x => x.id === id)) return 'inbox';
    if (v.evening.some(x => x.id === id)) return 'evening';
    const inDay = v.day.find(x => x.id === id);
    if (inDay) return inDay.dueOnly ? null : 'today';
    const g = v.upcoming.find(u => u.items.some(x => x.id === id));
    return g ? g.date : null;
  }
  async function schedule(id, when, { fromUndo = false } = {}) {
    const item = findItem(id);
    if (!item) return;
    const before = whereIs(id);
    if (
      (await write(() => api.schedule(id, when, findItem(id)?.rev ?? item.rev), `Couldn’t move “${item.title}”`)) &&
      !fromUndo
    )
      showUndo(
        `Moved “${item.title}” to ${whenLabel(when)}`,
        before && before !== when ? () => schedule(id, before, { fromUndo: true }) : null,
      );
  }
  async function create() {
    const title = S.draft.trim();
    if (!title) return;
    S.draft = '';
    const when = S.addingTo === 'inbox' ? 'inbox' : S.draftEvening ? 'evening' : 'today';
    if (await write(() => api.create(title, when === 'evening', when), `Couldn’t add “${title}”`)) {
      requestAnimationFrame(() => $('#th-new', panel)?.focus());
    } else S.draft = title;
  }
  async function rename(id, title) {
    const item = findItem(id);
    title = title.trim();
    if (!item || !title || title === item.title) return;
    const old = item.title;
    item.title = title;
    if (await write(() => api.update(id, item.rev, { title }), `Couldn’t rename “${old}”`))
      showUndo(`Renamed to “${title}”`, () => rename(id, old));
  }
  async function saveNotes(id, notes) {
    const item = findItem(id);
    if (!item || notes.trimEnd() === (item.notes || '').trimEnd()) return;
    item.notes = notes;
    item.hasNotes = !!notes.trim();
    await write(() => api.update(id, item.rev, { notes }), `Couldn’t save the notes for “${item.title}”`);
  }
  async function setDeadline(id, deadline) {
    const item = findItem(id);
    if (!item || (item.deadline || null) === (deadline || null)) return;
    const before = item.deadline || null;
    if (
      await write(
        () => api.update(id, item.rev, { deadline: deadline || null }),
        `Couldn’t change the deadline of “${item.title}”`,
      )
    )
      showUndo(deadline ? `Deadline set for ${whenLabel(deadline)}` : 'Deadline removed', () =>
        setDeadline(id, before),
      );
  }
  async function trashItem(id) {
    const item = findItem(id);
    if (!item) return;
    if (S.expanded === id) S.expanded = null;
    if (await write(() => api.trash(id, true, item.rev), `Couldn’t delete “${item.title}”`))
      showUndo(`Moved “${item.title}” to the Trash`, () =>
        write(() => api.trash(id, false, null), `Couldn’t restore “${item.title}”`),
      );
  }
  async function cancelItem(id) {
    const item = findItem(id);
    if (!item) return;
    if (await write(() => api.cancel(id, true, item.rev), `Couldn’t cancel “${item.title}”`))
      showUndo(`Canceled “${item.title}”`, () =>
        write(() => api.cancel(id, false, null), `Couldn’t reopen “${item.title}”`),
      );
  }
  async function addChecklistItem(id) {
    const title = S.clDraft.trim();
    if (!title) return;
    S.clDraft = '';
    if (await write(() => api.addChecklist(id, title), 'Couldn’t add the checklist item'))
      requestAnimationFrame(() => $('#th-cl-new', panel)?.focus());
    else S.clDraft = title;
  }
  // A native date picker, anchored where the click was. Calls back with YYYY-MM-DD.
  function pickDate(x, y, initial, onPick) {
    const input = document.createElement('input');
    input.type = 'date';
    input.className = 'th-date-input';
    input.min = S.view?.today || '';
    input.value = initial || '';
    input.style.left = `${x}px`;
    input.style.top = `${y}px`;
    document.body.appendChild(input);
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      const v = input.value;
      input.remove();
      if (v && /^\d{4}-\d{2}-\d{2}$/.test(v)) onPick(v);
    };
    input.addEventListener('change', finish);
    input.addEventListener('blur', () =>
      setTimeout(() => {
        if (!done) {
          done = true;
          input.remove();
        }
      }, 150),
    );
    input.focus();
    try {
      input.showPicker();
    } catch {}
  }
  let undoTimer = 0;
  function showUndo(text, undo) {
    clearTimeout(undoTimer);
    S.undo = { text, undo };
    render();
    undoTimer = setTimeout(() => {
      S.undo = null;
      render();
    }, 6000);
  }

  /* ---------- rendering ---------- */
  function top() {
    const connected = S.status?.connected;
    const menu = S.menu
      ? `<div class="th-menu" role="menu">
      <div class="th-menu-head">${esc(S.status.email || 'Things Cloud')}</div>
      <button class="th-menu-btn" role="menuitemcheckbox" aria-checked="${S.showDone}" data-act="show-done">${IC.tick(S.showDone)}Show Completed To-Dos</button>
      <button class="th-menu-btn" role="menuitemcheckbox" aria-checked="${S.inboxOpen}" data-act="toggle-inbox">${IC.tick(S.inboxOpen)}Show Inbox</button>
      <div class="th-menu-label">Upcoming</div>
      ${[7, 14, 30].map(n => `<button class="th-menu-btn" role="menuitemradio" aria-checked="${S.days === n}" data-days="${n}">${IC.tick(S.days === n)}Next ${n} days</button>`).join('')}
      <div class="th-menu-sep"></div>
      <button class="th-menu-btn" data-act="open-things">Open Things 3</button>
      <button class="th-menu-btn danger" data-act="disconnect">Sign Out of Things</button>
    </div>`
      : '';
    return `<header class="th-top">
      ${LOGO(20, 'th-brand')}<span class="th-top-title">Things</span>
      <span class="th-grow"></span>
      ${
        connected
          ? `<button class="th-icon-btn" data-act="refresh" aria-label="Sync now" title="Sync now · synced ${esc(ago(S.status.lastSyncAt))}">${IC.refresh(S.loading)}</button>
      <span class="th-menu-wrap"><button class="th-icon-btn" data-act="menu" aria-label="Things options" aria-haspopup="menu" aria-expanded="${S.menu}">${IC.more()}</button>${menu}</span>`
          : ''
      }
      <button class="th-icon-btn" data-act="close" aria-label="Hide Things (Ctrl+Alt+T)" title="Hide Things (Ctrl+Alt+T)">${IC.close()}</button>
    </header>`;
  }

  const visible = items => (S.showDone ? items : items.filter(i => !i.done || S.justDone.has(i.id)));

  function itemHTML(it, today, place) {
    const meta = [];
    if (it.context) meta.push(`<span class="th-ctx">${esc(it.context)}</span>`);
    if (it.checklistTotal) meta.push(`<span class="th-m">${IC.list()} ${it.checklistDone}/${it.checklistTotal}</span>`);
    if (it.hasNotes) meta.push(`<span class="th-m" title="Has notes">${IC.note()}</span>`);
    if (it.repeats) meta.push(`<span class="th-m" title="Repeats">${IC.repeat()}</span>`);
    if (it.reminder) meta.push(`<span class="th-m">${IC.bell()} ${esc(reminderLabel(it.reminder))}</span>`);
    for (const t of it.tags.slice(0, 3)) meta.push(`<span class="th-tag">${esc(t)}</span>`);
    const dl = it.deadline && !it.done ? deadlineLabel(it.deadline, today) : null;
    const can = S.status?.canWrite,
      open = S.expanded === it.id;
    const cls = ['th-item', it.done ? 'done' : '', S.pending.has(it.id) ? 'saving' : '', open ? 'open' : '']
      .filter(Boolean)
      .join(' ');
    return `<div class="${cls}" data-item="${esc(it.id)}">
      <button class="th-check" data-done="${esc(it.id)}" role="checkbox" aria-checked="${it.done}" aria-label="${it.done ? 'Mark not done' : 'Mark done'}: ${esc(it.title)}" ${can ? '' : 'disabled title="Changes are off for this account"'}>${IC.check()}</button>
      ${
        S.editing === `title:${it.id}`
          ? `<input id="th-title-edit" class="th-title-edit" data-title-for="${esc(it.id)}" value="${esc(S.editValue)}" maxlength="500" aria-label="To-do title" autocomplete="off">`
          : `<button class="th-body" data-expand="${esc(it.id)}" aria-expanded="${open}" title="${can && !it.done ? 'Click to open · double-click to rename · right-click for more' : ''}"><span class="th-title">${esc(it.title)}</span>${meta.length ? `<span class="th-meta">${meta.join('')}</span>` : ''}</button>`
      }
      ${dl ? `<span class="th-due ${dl.tone}">${IC.flag()} ${esc(dl.text)}</span>` : ''}
      ${open ? detailHTML(it, place) : ''}
    </div>`;
  }

  // Where a to-do can go from here, with Things' icons.
  function whenOptions(place) {
    return [
      ['today', 'Today', IC.star(11)],
      ['evening', 'This Evening', IC.moon(11)],
      ['tomorrow', 'Tomorrow', IC.cal(11)],
      ['anytime', 'Anytime', IC.layers(11)],
      ['someday', 'Someday', IC.box(11)],
      ['inbox', 'Inbox', IC.inbox(11)],
    ].filter(([w]) => w !== place);
  }
  function linkify(text) {
    return esc(text).replace(
      /(https:\/\/[^\s<>"')\]]+)/g,
      u =>
        `<a href="#" data-url="${u}">${u.replace(/^https:\/\/(www\.)?/, '').slice(0, 40)}${u.length > 48 ? '…' : ''}</a>`,
    );
  }
  function detailHTML(it, place) {
    const can = S.status?.canWrite && !it.done;
    const editingNotes = S.editing === `notes:${it.id}`;
    const notes = editingNotes
      ? `<textarea id="th-notes-edit" class="th-notes-edit" data-notes-for="${esc(it.id)}" rows="4" placeholder="Notes" aria-label="Notes (Ctrl+Enter to save, Esc to cancel)">${esc(S.editValue)}</textarea>`
      : it.notes
        ? `<p class="th-notes${can && !it.notesTruncated ? ' editable' : ''}" ${can && !it.notesTruncated ? `data-edit-notes="${esc(it.id)}" title="Click to edit notes"` : ''}>${linkify(it.notes)}${it.notesTruncated ? '<span class="th-fine-inline"> · long notes: edit them in Things 3</span>' : ''}</p>`
        : can
          ? `<button class="th-ghost" data-edit-notes="${esc(it.id)}">${IC.note()} Add notes</button>`
          : '';
    const checklist =
      it.checklist.length || can
        ? `<div class="th-cl">${it.checklist.map(c => `<button class="th-cl-item${c.done ? ' done' : ''}" data-cl="${esc(c.id)}" role="checkbox" aria-checked="${c.done}" ${S.status?.canWrite ? '' : 'disabled'}><i>${IC.check()}</i><span>${esc(c.title)}</span></button>`).join('')}
      ${can ? `<div class="th-cl-add"><i aria-hidden="true">${IC.plus()}</i><input id="th-cl-new" data-cl-for="${esc(it.id)}" value="${esc(S.clDraft)}" placeholder="${it.checklist.length ? 'Add item' : 'Add checklist'}" maxlength="500" aria-label="New checklist item" autocomplete="off"></div>` : ''}</div>`
        : '';
    const chips = can
      ? `<div class="th-when">${whenOptions(place)
          .map(
            ([w, l, i]) =>
              `<button class="th-chip th-chip-${w}" data-when="${w}" data-id="${esc(it.id)}">${i}${l}</button>`,
          )
          .join('')}
      <button class="th-chip" data-pick-day="${esc(it.id)}">${IC.cal(11)}Pick a Day…</button></div>`
      : '';
    const dl = can
      ? `<div class="th-dl-row">${
          it.deadline
            ? `<button class="th-chip th-chip-deadline" data-pick-deadline="${esc(it.id)}">${IC.flag()} Deadline ${esc(whenLabel(it.deadline))}</button><button class="th-chip th-chip-x" data-clear-deadline="${esc(it.id)}" aria-label="Remove deadline" title="Remove deadline">${IC.close()}</button>`
            : `<button class="th-chip" data-pick-deadline="${esc(it.id)}">${IC.flag()} Add Deadline</button>`
        }</div>`
      : '';
    const foot = `<div class="th-detail-foot"><button class="th-open" data-open="${esc(it.id)}">${IC.out()} Open in Things 3</button><span class="th-grow"></span>
      ${S.status?.canWrite ? `<button class="th-icon-btn sm" data-trash="${esc(it.id)}" aria-label="Delete to-do" title="Move to the Trash (Delete)">${IC.trash()}</button>` : ''}</div>`;
    return `<div class="th-detail">${notes}${checklist}${chips}${dl}${foot}</div>`;
  }

  // Right-click menu for a to-do.
  function ctxMenuHTML() {
    const c = S.ctx,
      it = c && findItem(c.id);
    if (!it) return '';
    const can = S.status?.canWrite,
      open = can && !it.done;
    const b = (act, label, icon = '', extra = '') =>
      `<button class="th-menu-btn" role="menuitem" data-ctx="${act}" ${extra}>${icon ? `<span class="th-ctx-ic">${icon}</span>` : '<span class="th-ctx-ic"></span>'}${label}</button>`;
    const rows = [];
    if (can) rows.push(b('done', it.done ? 'Mark as Not Done' : 'Mark as Done', IC.check()));
    if (open) {
      rows.push('<div class="th-menu-sep"></div><div class="th-menu-label">When</div>');
      for (const [w, l, i] of whenOptions(c.place)) rows.push(b(`when:${w}`, l, i));
      rows.push(b('pick-day', 'Pick a Day…', IC.cal(11)));
      rows.push('<div class="th-menu-sep"></div>');
      rows.push(b('rename', 'Rename', IC.pencil()));
      rows.push(b('notes', it.hasNotes ? 'Edit Notes' : 'Add Notes', IC.note()));
      rows.push(b('deadline', it.deadline ? 'Change Deadline…' : 'Add Deadline…', IC.flag()));
      if (it.deadline) rows.push(b('clear-deadline', 'Remove Deadline', ''));
    }
    rows.push('<div class="th-menu-sep"></div>');
    rows.push(b('open', 'Open in Things 3', IC.out()));
    if (open) rows.push(b('cancel', 'Mark as Canceled', IC.close()));
    if (can)
      rows.push(
        `<button class="th-menu-btn danger" role="menuitem" data-ctx="trash"><span class="th-ctx-ic">${IC.trash()}</span>Delete</button>`,
      );
    return `<div class="th-menu th-ctx-menu" role="menu" aria-label="${esc(it.title)}" style="left:${c.x}px;top:${c.y}px">${rows.join('')}</div>`;
  }

  function addRowHTML(to = 'today') {
    if (!S.status?.canWrite) return '';
    if (!S.adding || S.addingTo !== to)
      return `<button class="th-add" data-act="add" data-to="${to}">${IC.plus()} New To-Do${to === 'inbox' ? ' in Inbox' : ''}</button>`;
    return `<div class="th-add-row">
      <span class="th-check th-check-ghost" aria-hidden="true"></span>
      <input id="th-new" class="th-new" value="${esc(S.draft)}" placeholder="${to === 'inbox' ? 'New To-Do in Inbox' : S.draftEvening ? 'New To-Do for This Evening' : 'New To-Do for Today'}" aria-label="New to-do title" maxlength="500" autocomplete="off">
      ${to === 'today' ? `<button class="th-icon-btn sm${S.draftEvening ? ' on' : ''}" data-act="draft-evening" aria-pressed="${S.draftEvening}" title="${S.draftEvening ? 'Adding to This Evening' : 'Add to This Evening'}">${IC.moon(12)}</button>` : ''}
    </div>`;
  }

  function listHTML() {
    const v = S.view,
      today = v.today;
    const todayAll = [...v.day, ...v.evening];
    const done = todayAll.filter(i => i.done).length,
      total = todayAll.length;
    const section = (items, place) => items.map(i => itemHTML(i, today, place)).join('');
    const day = visible(v.day),
      evening = visible(v.evening);
    let html = `<div class="th-list">
      <h2 class="th-h th-h-today"><span class="th-h-icon">${IC.star(18)}</span>Today
        ${total ? `<span class="th-progress" title="${done} of ${total} done">${pie(done / total)}<span>${done} of ${total}</span></span>` : ''}</h2>
      ${day.length ? section(day, 'today') : !evening.length ? `<p class="th-empty">${total ? 'All done for today.' : 'Nothing in Today.'}</p>` : ''}
      ${addRowHTML()}
      ${evening.length ? `<h3 class="th-sub th-sub-evening">${IC.moon(13)}This Evening</h3>${section(evening, 'evening')}` : ''}`;
    // Upcoming, trimmed to the chosen range
    const groups = v.upcoming.filter(g => daysFrom(today, g.date) <= S.days);
    const beyond =
      v.upcoming.filter(g => daysFrom(today, g.date) > S.days).reduce((n, g) => n + g.items.length, 0) + v.later;
    html += `<h2 class="th-h th-h-upcoming"><span class="th-h-icon">${IC.cal(16)}</span>Upcoming</h2>`;
    if (!groups.length) html += `<p class="th-empty">Nothing scheduled in the next ${S.days} days.</p>`;
    for (const g of groups) {
      const t = dayTitle(g.date, today);
      html += `<h3 class="th-day"><b>${esc(t.main)}</b><span>${esc(t.sub)}</span></h3>${section(g.items, 'upcoming')}`;
    }
    if (beyond) html += `<p class="th-later">${beyond} more scheduled later</p>`;
    // Inbox, folded away unless asked for
    if (v.inbox.length) {
      html += `<button class="th-h th-h-inbox" data-act="toggle-inbox" aria-expanded="${S.inboxOpen}"><span class="th-h-icon">${IC.inbox(16)}</span>Inbox<span class="th-count">${v.inbox.length}</span><span class="th-fold">${IC.chev(S.inboxOpen)}</span></button>`;
      if (S.inboxOpen) html += section(v.inbox, 'inbox') + addRowHTML('inbox');
    } else if (S.inboxOpen || (S.adding && S.addingTo === 'inbox')) {
      html += `<button class="th-h th-h-inbox" data-act="toggle-inbox" aria-expanded="true"><span class="th-h-icon">${IC.inbox(16)}</span>Inbox<span class="th-fold">${IC.chev(true)}</span></button><p class="th-empty">Inbox is empty.</p>${addRowHTML('inbox')}`;
    }
    return html + '</div>';
  }

  function setupHTML() {
    const st = S.status || {},
      u = S.setup;
    const reuse = st.things3Email && !u.manual;
    return `<div class="th-setup">
      ${LOGO(64, 'th-setup-art')}
      <h2>Things</h2>
      <p class="th-lead">See Today, Upcoming and your Inbox beside your time log. Tick, rename, schedule and add to-dos, edit notes, checklists and deadlines. Right-click a to-do for everything it can do.</p>
      ${
        reuse
          ? `
        <button class="th-btn primary wide" data-act="reuse"${u.busy ? ' disabled' : ''}>${u.busy ? 'Connecting…' : 'Use the Things 3 app’s sign-in'}</button>
        <p class="th-fine">${esc(st.things3Email)} · read from Windows Credential Manager</p>
        <button class="th-link" data-act="manual">Sign in with a different account</button>`
          : `
        <label class="th-field"><span>Things Cloud email</span><input id="th-email" type="email" value="${esc(u.email)}" autocomplete="username" spellcheck="false"></label>
        <label class="th-field"><span>Password</span><input id="th-password" type="password" value="${esc(u.password)}" autocomplete="current-password"></label>
        <button class="th-btn primary wide" data-act="connect"${u.busy ? ' disabled' : ''}>${u.busy ? 'Signing in…' : 'Sign In'}</button>
        <p class="th-fine">Saved on this PC, encrypted for your Windows account.</p>
        ${st.things3Email ? '<button class="th-link" data-act="manual-off">Use the Things 3 app’s sign-in instead</button>' : ''}`
      }
      ${u.err ? `<p class="th-error-text">${esc(u.err)}</p>` : ''}
    </div>`;
  }

  let queued = false;
  function render() {
    if (!S.open || queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      paint();
    });
  }
  function paint() {
    if (!S.open) return;
    const list = $('.th-scroll', panel),
      keep = list ? list.scrollTop : 0;
    const active = document.activeElement,
      inPanel = panel.contains(active);
    const focusKey = inPanel
      ? active.id
        ? `#${active.id}`
        : active.dataset?.done
          ? `[data-done="${active.dataset.done}"]`
          : active.dataset?.expand
            ? `[data-expand="${active.dataset.expand}"]`
            : active.dataset?.cl
              ? `[data-cl="${active.dataset.cl}"]`
              : null
      : null;
    const caret = ['th-new', 'th-title-edit', 'th-notes-edit', 'th-cl-new'].includes(active?.id)
      ? active.selectionStart
      : null;
    const connected = S.status?.connected;
    const banner =
      S.error || (connected && S.status.lastError)
        ? `<div class="th-banner" role="status">${esc(S.error || S.status.lastError)}</div>`
        : '';
    const readOnly =
      connected && !S.status.canWrite
        ? '<div class="th-banner">Changes are turned off: this account uses a Things format the connector doesn’t fully understand yet. Lists still update.</div>'
        : '';
    const toast = S.undo
      ? `<div class="th-toast" role="status"><span>${esc(S.undo.text)}</span>${S.undo.undo ? '<button data-act="undo">Undo</button>' : ''}</div>`
      : '';
    const body =
      !S.status && !S.error
        ? '<div class="th-center"><div class="th-spinner"></div></div>'
        : !connected
          ? setupHTML()
          : `${banner}${readOnly}<div class="th-scroll">${S.view ? listHTML() : ''}</div>${toast}<div class="th-foot">${S.loading ? 'Syncing…' : `Synced ${esc(ago(S.status.lastSyncAt))}`}</div>`;
    panel.innerHTML =
      '<div class="cal-resize" role="separator" aria-orientation="vertical" aria-label="Resize Things" tabindex="0"></div>' +
      top() +
      (connected ? '' : banner) +
      body +
      (connected && S.view ? ctxMenuHTML() : '');
    const box = $('.th-scroll', panel);
    if (box) box.scrollTop = keep;
    if (focusKey) {
      const el = panel.querySelector(focusKey);
      if (el) {
        el.focus();
        if (caret != null)
          try {
            el.setSelectionRange(caret, caret);
          } catch {}
      }
    }
    const notesBox = $('#th-notes-edit', panel);
    if (notesBox) {
      notesBox.style.height = 'auto';
      notesBox.style.height = `${Math.min(240, notesBox.scrollHeight + 2)}px`;
    }
    const menu = $('.th-ctx-menu', panel);
    if (menu) {
      // Keep the menu inside the panel.
      const box = panel.getBoundingClientRect(),
        r = menu.getBoundingClientRect();
      if (r.bottom > box.bottom - 6) menu.style.top = `${Math.max(6, S.ctx.y - (r.bottom - box.bottom + 6))}px`;
      if (r.right > box.right - 6) menu.style.left = `${Math.max(6, S.ctx.x - (r.right - box.right + 6))}px`;
    }
  }

  /* ---------- events ---------- */
  panel.addEventListener('input', e => {
    if (e.target.id === 'th-email') S.setup.email = e.target.value;
    if (e.target.id === 'th-password') S.setup.password = e.target.value;
    if (e.target.id === 'th-new') S.draft = e.target.value;
    if (e.target.id === 'th-cl-new') S.clDraft = e.target.value;
    if (e.target.id === 'th-title-edit' || e.target.id === 'th-notes-edit') S.editValue = e.target.value;
    if (e.target.id === 'th-notes-edit') {
      e.target.style.height = 'auto';
      e.target.style.height = `${Math.min(240, e.target.scrollHeight + 2)}px`;
    }
  });
  function startEdit(kind, id) {
    const it = findItem(id);
    if (!it || !S.status?.canWrite || it.done) return;
    if (kind === 'notes' && it.notesTruncated) {
      S.error = 'These notes are long, so edit them in Things 3.';
      render();
      return;
    }
    S.editing = `${kind}:${id}`;
    S.editValue = kind === 'title' ? it.title : it.notes || '';
    if (kind === 'notes') S.expanded = id;
    S.ctx = null;
    render();
    requestAnimationFrame(() => {
      const el = $(kind === 'title' ? '#th-title-edit' : '#th-notes-edit', panel);
      if (el) {
        el.focus();
        if (kind === 'title') el.select();
        else el.setSelectionRange(el.value.length, el.value.length);
      }
    });
  }
  function finishEdit(commit) {
    const [kind, id] = (S.editing || '').split(/:(.*)/s);
    const value = S.editValue;
    S.editing = null;
    S.editValue = '';
    if (commit && kind === 'title') rename(id, value);
    else if (commit && kind === 'notes') saveNotes(id, value);
    render();
  }
  // Leaving an edit box saves it. Ignored when a repaint swaps the box for a fresh copy.
  panel.addEventListener('focusout', e => {
    const id = e.target.id;
    if (id !== 'th-title-edit' && id !== 'th-notes-edit') return;
    setTimeout(() => {
      if (S.editing && !['th-title-edit', 'th-notes-edit'].includes(document.activeElement?.id)) finishEdit(true);
    }, 0);
  });
  panel.addEventListener('keydown', e => {
    if (e.key === 'Enter' && (e.target.id === 'th-email' || e.target.id === 'th-password'))
      $('[data-act=connect]', panel)?.click();
    if (e.target.id === 'th-title-edit') {
      if (e.key === 'Enter') {
        e.preventDefault();
        finishEdit(true);
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        finishEdit(false);
      }
      return;
    }
    if (e.target.id === 'th-notes-edit') {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        finishEdit(true);
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        finishEdit(false);
      }
      return;
    }
    if (e.target.id === 'th-cl-new') {
      if (e.key === 'Enter') {
        e.preventDefault();
        addChecklistItem(e.target.dataset.clFor);
      }
      if (e.key === 'Escape') {
        e.stopPropagation();
        S.clDraft = '';
        e.target.blur();
        render();
      }
      return;
    }
    if (S.ctx && e.key === 'Escape') {
      e.stopPropagation();
      S.ctx = null;
      render();
      return;
    }
    // On a to-do: Delete moves it to the Trash, F2 renames, Shift+F10 / the menu key opens its menu.
    const row = e.target.closest?.('.th-item');
    if (row && !e.target.matches('input, textarea')) {
      if (e.key === 'Delete' && S.status?.canWrite) {
        e.preventDefault();
        trashItem(row.dataset.item);
        return;
      }
      if (e.key === 'F2') {
        e.preventDefault();
        startEdit('title', row.dataset.item);
        return;
      }
      if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) {
        e.preventDefault();
        const r = e.target.getBoundingClientRect(),
          p = panel.getBoundingClientRect();
        openCtx(row, r.left - p.left + 12, r.bottom - p.top);
        return;
      }
    }
    if (e.target.id === 'th-new') {
      if (e.key === 'Enter') {
        e.preventDefault();
        create();
      }
      if (e.key === 'Escape') {
        e.stopPropagation();
        S.adding = false;
        S.draft = '';
        render();
      }
      return;
    }
    // Arrow keys move between to-dos; Space ticks (native button), Enter opens.
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && e.target.closest?.('.th-item')) {
      const rows = [...panel.querySelectorAll('.th-item .th-check')];
      const at = rows.indexOf(e.target.closest('.th-item').querySelector('.th-check'));
      const next = rows[at + (e.key === 'ArrowDown' ? 1 : -1)];
      if (next) {
        e.preventDefault();
        next.focus();
        next.scrollIntoView({ block: 'nearest' });
      }
    }
    if (e.key === 'Escape' && (S.expanded || S.menu)) {
      e.stopPropagation();
      S.expanded = null;
      S.menu = false;
      render();
    }
  });
  async function signIn(f) {
    S.setup.busy = true;
    S.setup.err = null;
    render();
    try {
      S.status = await f();
      S.setup.password = '';
      await load();
    } catch (e) {
      S.setup.err = asMessage(e);
    }
    S.setup.busy = false;
    render();
  }
  panel.addEventListener('click', e => {
    const link = e.target.closest('[data-url]');
    if (link) {
      e.preventDefault();
      tauri?.core.invoke('open_external', { url: link.dataset.url }).catch(() => {});
      return;
    }
    const check = e.target.closest('[data-done]');
    if (check) {
      toggleDone(check.dataset.done);
      return;
    }
    const cl = e.target.closest('[data-cl]');
    if (cl) {
      toggleChecklist(cl.dataset.cl);
      return;
    }
    const when = e.target.closest('[data-when]');
    if (when) {
      schedule(when.dataset.id, when.dataset.when);
      return;
    }
    const ctxBtn = e.target.closest('[data-ctx]');
    if (ctxBtn) {
      ctxAction(ctxBtn.dataset.ctx);
      return;
    }
    if (S.ctx && !e.target.closest('.th-ctx-menu')) {
      S.ctx = null;
      render();
      if (!e.target.closest('[data-done], [data-expand]')) return;
    }
    const editNotes = e.target.closest('[data-edit-notes]');
    if (editNotes && !link) {
      startEdit('notes', editNotes.dataset.editNotes);
      return;
    }
    const pickDay = e.target.closest('[data-pick-day]');
    if (pickDay) {
      const id = pickDay.dataset.pickDay,
        r = pickDay.getBoundingClientRect();
      pickDate(r.left, r.bottom, findItem(id)?.startDate, day => schedule(id, day));
      return;
    }
    const pickDl = e.target.closest('[data-pick-deadline]');
    if (pickDl) {
      const id = pickDl.dataset.pickDeadline,
        r = pickDl.getBoundingClientRect();
      pickDate(r.left, r.bottom, findItem(id)?.deadline, day => setDeadline(id, day));
      return;
    }
    const clearDl = e.target.closest('[data-clear-deadline]');
    if (clearDl) {
      setDeadline(clearDl.dataset.clearDeadline, null);
      return;
    }
    const trashBtn = e.target.closest('[data-trash]');
    if (trashBtn) {
      trashItem(trashBtn.dataset.trash);
      return;
    }
    const openIt = e.target.closest('[data-open]');
    if (openIt) {
      api.open(openIt.dataset.open).catch(err => {
        S.error = `Couldn’t open Things 3: ${asMessage(err)}`;
        render();
      });
      return;
    }
    const expand = e.target.closest('[data-expand]');
    if (expand) {
      S.expanded = S.expanded === expand.dataset.expand ? null : expand.dataset.expand;
      render();
      return;
    }
    const days = e.target.closest('[data-days]');
    if (days) {
      S.days = Number(days.dataset.days);
      pref('chrono.things.days', String(S.days));
      S.menu = false;
      render();
      return;
    }
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (!act) {
      if (S.menu) {
        S.menu = false;
        render();
      }
      return;
    }
    switch (act) {
      case 'close':
        setOpen(false);
        break;
      case 'refresh':
        refresh();
        break;
      case 'menu':
        S.menu = !S.menu;
        render();
        break;
      case 'show-done':
        S.showDone = !S.showDone;
        pref('chrono.things.showDone', S.showDone ? '1' : '0');
        S.menu = false;
        render();
        break;
      case 'toggle-inbox':
        S.inboxOpen = !S.inboxOpen;
        pref('chrono.things.inboxOpen', S.inboxOpen ? '1' : '0');
        S.menu = false;
        render();
        break;
      case 'open-things':
        S.menu = false;
        api.open('today').catch(err => {
          S.error = `Couldn’t open Things 3: ${asMessage(err)}`;
        });
        render();
        break;
      case 'disconnect':
        S.menu = false;
        api.disconnect().then(
          st => {
            S.status = st;
            S.view = null;
            publish();
            render();
          },
          err => {
            S.error = asMessage(err);
            render();
          },
        );
        break;
      case 'undo': {
        const u = S.undo;
        S.undo = null;
        clearTimeout(undoTimer);
        u?.undo?.();
        render();
        break;
      }
      case 'add':
        S.adding = true;
        S.addingTo = e.target.closest('[data-to]')?.dataset.to || 'today';
        S.draft = '';
        render();
        requestAnimationFrame(() => $('#th-new', panel)?.focus());
        break;
      case 'draft-evening':
        S.draftEvening = !S.draftEvening;
        render();
        break;
      case 'reuse':
        signIn(() => api.connectFromThings3());
        break;
      case 'connect':
        signIn(() => api.connect(S.setup.email, S.setup.password));
        break;
      case 'manual':
        S.setup.manual = true;
        S.setup.err = null;
        render();
        break;
      case 'manual-off':
        S.setup.manual = false;
        S.setup.err = null;
        render();
        break;
    }
  });
  document.addEventListener('mousedown', e => {
    if (S.menu && !e.target.closest('.th-menu-wrap')) {
      S.menu = false;
      render();
    }
    if (S.ctx && !e.target.closest('.th-ctx-menu')) {
      S.ctx = null;
      render();
    }
  });
  function placeOfRow(row) {
    const id = row.dataset.item,
      v = S.view;
    if (v.inbox.some(x => x.id === id)) return 'inbox';
    if (v.evening.some(x => x.id === id)) return 'evening';
    if (v.day.some(x => x.id === id)) return 'today';
    return 'upcoming';
  }
  function openCtx(row, x, y) {
    if (!S.view) return;
    S.menu = false;
    S.ctx = { id: row.dataset.item, place: placeOfRow(row), x: Math.round(x), y: Math.round(y) };
    render();
    requestAnimationFrame(() => $('.th-ctx-menu .th-menu-btn', panel)?.focus());
  }
  panel.addEventListener('contextmenu', e => {
    const row = e.target.closest('.th-item');
    if (!row || e.target.matches('input, textarea')) return;
    e.preventDefault();
    e.stopPropagation();
    const p = panel.getBoundingClientRect();
    openCtx(row, e.clientX - p.left, e.clientY - p.top);
  });
  panel.addEventListener('dblclick', e => {
    const body = e.target.closest('.th-body');
    if (body) {
      e.preventDefault();
      startEdit('title', body.dataset.expand);
    }
  });
  function ctxAction(act) {
    const c = S.ctx;
    S.ctx = null;
    if (!c) return render();
    const id = c.id,
      it = findItem(id),
      p = panel.getBoundingClientRect(),
      x = p.left + c.x,
      y = p.top + c.y;
    if (!it) return render();
    if (act.startsWith('when:')) {
      render();
      schedule(id, act.slice(5));
      return;
    }
    switch (act) {
      case 'done':
        render();
        toggleDone(id);
        break;
      case 'pick-day':
        render();
        pickDate(x, y, it.startDate, day => schedule(id, day));
        break;
      case 'deadline':
        render();
        pickDate(x, y, it.deadline, day => setDeadline(id, day));
        break;
      case 'clear-deadline':
        render();
        setDeadline(id, null);
        break;
      case 'rename':
        startEdit('title', id);
        break;
      case 'notes':
        startEdit('notes', id);
        break;
      case 'open':
        render();
        api.open(id).catch(err => {
          S.error = `Couldn’t open Things 3: ${asMessage(err)}`;
          render();
        });
        break;
      case 'cancel':
        render();
        cancelItem(id);
        break;
      case 'trash':
        render();
        trashItem(id);
        break;
      default:
        render();
    }
  }
  // Arrow keys move through the open menu.
  panel.addEventListener('keydown', e => {
    if (!S.ctx || !e.target.closest('.th-ctx-menu') || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return;
    e.preventDefault();
    const items = [...panel.querySelectorAll('.th-ctx-menu .th-menu-btn')],
      at = items.indexOf(e.target);
    items[(at + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
  });

  // Resizable from its left edge, like the calendar; double-click resets.
  function setWidth(w) {
    WIDTH = Math.round(Math.max(MIN_W, Math.min(MAX_W, w)));
    pref('chrono.calendar.width', String(WIDTH));
    panel.style.width = `${shownWidth()}px`;
    window.dispatchEvent(new Event('resize'));
  }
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
  panel.addEventListener('keydown', e => {
    if (e.target.classList?.contains('cal-resize')) {
      if (e.key === 'ArrowLeft') setWidth(WIDTH + 20);
      if (e.key === 'ArrowRight') setWidth(WIDTH - 20);
    }
  });

  // Stay current: every minute while Chronus can be seen (panel open or the
  // sidebar tile showing), and on coming back to the window.
  const wanted = () => S.open || document.querySelector('.sg-things');
  let lastTick = Date.now();
  const tick = () => {
    lastTick = Date.now();
    if (panelOn() && wanted() && S.status?.connected) refresh();
  };
  setInterval(() => {
    if (!document.hidden) tick();
  }, 60000);
  window.addEventListener('focus', () => {
    if (Date.now() - lastTick > 20000) tick();
  });
  // A ChatGPT dot changed a to-do through Chrono.exe --things (things-link.js): show it now.
  window.addEventListener('chrono:things-changed', () => {
    if (tauri) load();
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && Date.now() - lastTick > 20000) tick();
  });

  window.addEventListener('chrono:ready', () => {
    S.showDone = pref('chrono.things.showDone') !== '0';
    S.days = Number(pref('chrono.things.days')) || 14;
    S.inboxOpen = pref('chrono.things.inboxOpen') === '1';
    WIDTH = Math.max(MIN_W, Math.min(MAX_W, Number(pref('chrono.calendar.width')) || WIDTH));
    // Opened only once the tracker says the panel is switched on (F-14).
    if (!panelOn()) return;
    const open = pref('chrono.things.open') === '1';
    if (open !== S.open) setOpen(open);
    else if (S.open) {
      panel.style.width = `${shownWidth()}px`;
      render();
    }
    if (!S.open) load().catch(() => {}); // the sidebar tile can show the lists without the panel
  });
})();
