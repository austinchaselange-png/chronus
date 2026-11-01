'use strict';

// Things side panel: Today (with This Evening), Upcoming and the Inbox from
// Things Cloud, through the Things 3 app's sync engine on the Rust side.
// It can tick to-dos and checklist items, move a to-do to Today / This
// Evening / Tomorrow / Someday, and add a to-do to Today; nothing else.
// It shares the right-hand spot with the calendar (opening one closes the
// other), feeds the sidebar's Things tile, and never touches tracker data.
// Title-bar button, View › Things or Ctrl+Alt+T toggles it.
(function () {
  const tauri = window.__TAURI__;
  const $ = (s, r = document) => r.querySelector(s);
  const esc = v => String(v ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
  // Panel settings are kept in the tracker (preferences.panels: backed up and synced)
  // and mirrored in localStorage, which is all there is before the tracker loads.
  const trackerPrefs = () => (typeof state !== 'undefined' && state?.preferences ? (state.preferences.panels ||= {}) : null);
  const pref = (k, v) => {
    const t = trackerPrefs();
    if (v === undefined) { const saved = t?.[k]; if (saved != null) return saved; try { return localStorage.getItem(k); } catch { return null; } }
    try { localStorage.setItem(k, v); } catch { }
    if (t && t[k] !== v) { t[k] = v; clearTimeout(prefSaveTimer); prefSaveTimer = setTimeout(() => { if (typeof save === 'function') save(); }, 1500); }
  };
  let prefSaveTimer = 0;

  /* ---------- backend ---------- */
  const call = (cmd, args) => tauri.core.invoke(cmd, args);
  const api = tauri ? {
    status: () => call('things_status'),
    connect: (email, password) => call('things_connect', { email, password }),
    connectFromThings3: () => call('things_connect_from_things3'),
    disconnect: () => call('things_disconnect'),
    view: () => call('things_view'),
    refresh: () => call('things_refresh'),
    setDone: (id, done, baseRev) => call('things_set_done', { id, done, baseRev }),
    setChecklist: (id, done, baseRev) => call('things_set_checklist', { id, done, baseRev }),
    schedule: (id, when, baseRev) => call('things_schedule', { id, when, baseRev }),
    create: (title, evening) => call('things_create', { title, evening }),
    open: id => call('things_open', { id }),
  } : sampleApi();

  // Browser preview only: a small made-up account.
  function sampleApi() {
    const d = n => { const x = new Date(); x.setDate(x.getDate() + n); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };
    let n = 100;
    const it = (id, title, extra = {}) => ({ id, rev: 1, title, done: false, evening: false, startDate: d(0), deadline: null, reminder: null, context: null, tags: [], checklistDone: 0, checklistTotal: 0, checklist: [], hasNotes: false, notes: '', repeats: false, dueOnly: false, ...extra, ...(extra.checklist ? { checklistTotal: extra.checklist.length, checklistDone: extra.checklist.filter(c => c.done).length } : {}) });
    const cl = (id, title, done) => ({ id, rev: 1, title, done });
    let connected = true;
    const data = {
      day: [
        it('a', 'Read BIO213 chapter 4', { context: 'Classes', checklist: [cl('a1', 'Sections 4.1–4.3', true), cl('a2', 'Practice questions', false), cl('a3', 'Flash cards', false)], notes: 'Focus on the appendicular skeleton.\nSlides: https://example.com/bio213', hasNotes: true }),
        it('b', 'CIS lab write-up', { context: 'Classes', deadline: d(1), tags: ['School'] }),
        it('h', 'Scholarship essay', { startDate: null, deadline: d(0), dueOnly: true, context: 'Admin' }),
        it('c', 'Email advisor', { done: true }),
        it('d', 'Laundry', { repeats: true }),
      ],
      evening: [it('e', 'Call home', { evening: true })],
      upcoming: [{ date: d(1), items: [it('f', 'ART138 quiz 3 review', { startDate: d(1), context: 'Classes' })] }, { date: d(3), items: [it('g', 'Pay rent', { startDate: d(3), reminder: '09:00' })] }, { date: d(12), items: [it('i', 'Dentist', { startDate: d(12) })] }],
      inbox: [it('j', 'Look into summer internships', { startDate: null }), it('k', 'Buy printer ink', { startDate: null })],
    };
    const lists = () => [data.day, data.evening, data.inbox, ...data.upcoming.map(g => g.items)];
    const find = id => { for (const l of lists()) { const i = l.findIndex(x => x.id === id); if (i >= 0) return { l, i, x: l[i] }; } return null; };
    const status = () => ({ connected, email: connected ? 'sample@example.com' : null, things3Email: connected ? null : 'sample@example.com', lastSyncAt: Date.now(), lastError: null, canWrite: true });
    const view = () => ({ status: status(), today: d(0), ...JSON.parse(JSON.stringify(data)), later: 2 });
    return {
      status: async () => status(),
      connect: async () => { connected = true; return status(); },
      connectFromThings3: async () => { connected = true; return status(); },
      disconnect: async () => { connected = false; return status(); },
      view: async () => view(),
      refresh: async () => view(),
      setDone: async (id, done) => { const f = find(id); if (f) f.x.done = done; return view(); },
      setChecklist: async (id, done) => { for (const l of lists()) for (const x of l) for (const c of x.checklist) if (c.id === id) { c.done = done; x.checklistDone = x.checklist.filter(y => y.done).length; } return view(); },
      schedule: async (id, when) => { const f = find(id); if (!f) return view(); f.l.splice(f.i, 1); const x = { ...f.x, evening: when === 'evening' }; if (when === 'today') data.day.push(x); else if (when === 'evening') data.evening.push(x); else if (when === 'tomorrow') data.upcoming[0].items.push({ ...x, startDate: d(1) }); return view(); },
      create: async (title, evening) => { (evening ? data.evening : data.day).push(it(`n${n++}`, title, { evening })); return view(); },
      open: async () => {},
    };
  }

  /* ---------- dates ---------- */
  const parseDay = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
  const daysFrom = (a, b) => Math.round((parseDay(b) - parseDay(a)) / 86400000);
  function dayTitle(date, today) {
    const n = daysFrom(today, date), d = parseDay(date);
    if (n === 1) return { main: 'Tomorrow', sub: d.toLocaleDateString(undefined, { weekday: 'long' }) };
    if (n < 7) return { main: d.toLocaleDateString(undefined, { weekday: 'long' }), sub: d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) };
    return { main: d.toLocaleDateString(undefined, { month: 'long', day: 'numeric' }), sub: d.toLocaleDateString(undefined, { weekday: 'short' }) };
  }
  function deadlineLabel(date, today) {
    const n = daysFrom(today, date);
    if (n < 0) return { text: n === -1 ? 'Due yesterday' : `${-n} days overdue`, tone: 'late' };
    if (n === 0) return { text: 'Due today', tone: 'late' };
    if (n === 1) return { text: 'Due tomorrow', tone: 'soon' };
    return { text: n < 7 ? `Due ${parseDay(date).toLocaleDateString(undefined, { weekday: 'short' })}` : parseDay(date).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }), tone: n <= 3 ? 'soon' : '' };
  }
  const reminderLabel = hhmm => { const [h, m] = hhmm.split(':').map(Number); const x = new Date(); x.setHours(h, m, 0, 0); return x.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }); };
  function ago(ms) {
    if (!ms) return 'not yet';
    const s = Math.round((Date.now() - ms) / 1000);
    if (s < 60) return 'just now';
    if (s < 3600) return `${Math.round(s / 60)} min ago`;
    return new Date(ms).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  }

  /* ---------- icons ---------- */
  const svg = (size, body, cls = '') => `<svg class="${cls}" width="${size}" height="${size}" viewBox="0 0 16 16" fill="none" aria-hidden="true">${body}</svg>`;
  const LOGO = (size, cls = '') => `<img class="th-logo ${cls}" src="assets/things-icon@2x.png" width="${size}" height="${size}" alt="" draggable="false">`;
  const IC = {
    star: s => svg(s, '<path d="M8 1.4l2 4.15 4.55.6-3.33 3.14.85 4.51L8 11.6l-3.98 2.2.85-4.51L1.45 6.15 6 5.55z" fill="currentColor"/>'),
    moon: s => svg(s, '<path d="M13.4 10.3A5.7 5.7 0 0 1 5.7 2.6a5.7 5.7 0 1 0 7.7 7.7z" fill="currentColor"/>'),
    cal: s => svg(s, '<rect x="2" y="2.8" width="12" height="11.2" rx="2.2" fill="currentColor"/><rect x="3.3" y="6.3" width="9.4" height="6.4" rx="1" fill="var(--th-bg)"/><path d="M5.2 1.6v2.6M10.8 1.6v2.6" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>'),
    inbox: s => svg(s, '<path d="M2 9.2 3.8 3.4A1.4 1.4 0 0 1 5.1 2.5h5.8a1.4 1.4 0 0 1 1.3.9L14 9.2V12a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 12z" fill="currentColor"/><path d="M2.6 9h3l.9 1.6h3l.9-1.6h3" stroke="var(--th-bg)" stroke-width="1.3" stroke-linejoin="round"/>'),
    box: s => svg(s, '<rect x="2" y="5" width="12" height="9" rx="1.6" stroke="currentColor" stroke-width="1.4"/><path d="M1.5 2.5h13v2.5h-13zM6 8h4" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" stroke-linecap="round"/>'),
    check: () => svg(10, '<path d="m3.4 8.4 3 3 6.2-6.6" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/>'),
    refresh: spin => `<span class="${spin ? 'th-spin' : ''}">${svg(14, '<path d="M13 8a5 5 0 1 1-1.5-3.6M13 2.5v2.7h-2.7" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>')}</span>`,
    close: () => svg(12, '<path d="m4 4 8 8M12 4l-8 8" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>'),
    more: () => svg(14, '<circle cx="3.5" cy="8" r="1.3" fill="currentColor"/><circle cx="8" cy="8" r="1.3" fill="currentColor"/><circle cx="12.5" cy="8" r="1.3" fill="currentColor"/>'),
    flag: () => svg(10, '<path d="M3.5 14V2.5M3.5 2.5h8l-1.8 3 1.8 3h-8" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>'),
    list: () => svg(10, '<path d="M2.5 4h1M6 4h7.5M2.5 8h1M6 8h7.5M2.5 12h1M6 12h7.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>'),
    note: () => svg(10, '<path d="M3 2.5h7l3 3v8H3z" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/><path d="M5.5 8h5M5.5 10.8h3.5" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>'),
    repeat: () => svg(10, '<path d="M2.8 7.2a4.5 4.5 0 0 1 7.7-3.1l1.5 1.4M13.2 8.8a4.5 4.5 0 0 1-7.7 3.1L4 10.5M12 2.5v3h-3M4 13.5v-3h3" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>'),
    bell: () => svg(10, '<path d="M4 11.5V7.2a4 4 0 0 1 8 0v4.3l1.3 1.2H2.7zM6.5 14h3" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>'),
    plus: () => svg(12, '<path d="M8 3v10M3 8h10" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>'),
    chev: open => svg(10, open ? '<path d="m4 6 4 4 4-4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>' : '<path d="m6 4 4 4-4 4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>'),
    out: () => svg(11, '<path d="M9.5 2.5h4v4M13.5 2.5 8 8M11.5 9.5v3a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1h3" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>'),
    tick: on => `<svg class="th-tick" width="12" height="12" viewBox="0 0 16 16" aria-hidden="true">${on ? '<path d="m3.4 8.4 3 3 6.2-6.6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>' : ''}</svg>`,
  };
  // Things' progress pie: a ring that fills as the day's to-dos get done.
  const pie = (f, size = 16) => {
    const a = Math.max(0, Math.min(1, f)) * 2 * Math.PI, r = 5, x = 8 + r * Math.sin(a), y = 8 - r * Math.cos(a);
    const wedge = f >= 1 ? `<circle cx="8" cy="8" r="${r}" fill="currentColor"/>` : f > 0 ? `<path d="M8 8V3A${r} ${r} 0 ${f > 0.5 ? 1 : 0} 1 ${x.toFixed(2)} ${y.toFixed(2)}Z" fill="currentColor"/>` : '';
    return svg(size, `<circle cx="8" cy="8" r="6.6" stroke="currentColor" stroke-width="1.4"/>${wedge}`, 'th-pie');
  };

  /* ---------- state ---------- */
  // Same width limits and saved width as the calendar, so switching panels doesn't jump.
  const MIN_W = 280, MAX_W = 560, MIN_SHEET = 440;
  let WIDTH = Math.max(MIN_W, Math.min(MAX_W, Number(pref('chrono.calendar.width')) || 340));
  const S = {
    open: pref('chrono.things.open') === '1', view: null, status: null, loading: false, error: null, menu: false,
    pending: new Map(), justDone: new Set(), expanded: null, adding: false, draft: '', draftEvening: false,
    showDone: pref('chrono.things.showDone') !== '0', days: Number(pref('chrono.things.days')) || 14,
    inboxOpen: pref('chrono.things.inboxOpen') === '1', undo: null,
    setup: { email: '', password: '', busy: false, err: null, manual: false },
  };
  const asMessage = e => (e && typeof e === 'object' && 'message' in e ? String(e.message) : String(e));

  const panel = document.createElement('aside');
  panel.className = 'th-panel';
  panel.id = 'things-panel';
  panel.setAttribute('aria-label', 'Things');

  function shownWidth() {
    const side = document.querySelector('.sidebar')?.getBoundingClientRect().width || 0;
    return Math.max(MIN_W, Math.min(WIDTH, Math.floor(innerWidth - side - MIN_SHEET)));
  }
  window.addEventListener('resize', () => { if (S.open) panel.style.width = `${shownWidth()}px`; });

  function setOpen(open) {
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
      S.justDone.clear(); S.expanded = null; S.adding = false; S.menu = false;
    }
    window.dispatchEvent(new Event('resize'));
  }
  window.addEventListener('chrono:side-panel', e => { if (e.detail !== 'things' && S.open) setOpen(false); });
  document.addEventListener('click', e => { if (e.target.closest('#toggle-things')) setOpen(!S.open); });
  document.addEventListener('keydown', e => {
    if (e.ctrlKey && e.altKey && !e.shiftKey && (e.key === 't' || e.key === 'T')) { e.preventDefault(); setOpen(!S.open); }
  });

  /* ---------- data ---------- */
  // The sidebar's Things tile reads the latest lists from here.
  function publish() {
    window.ChronoThings = { view: S.view, status: S.status, open: () => { if (!S.open) setOpen(true); } };
    window.dispatchEvent(new Event('chrono:things'));
  }
  async function load() {
    try {
      const v = await api.view();
      S.view = v; S.status = v.status; S.error = null;
    } catch (e) { S.error = asMessage(e); }
    publish(); render();
    if (S.status?.connected && wanted()) refresh();
  }
  let refreshing = null;
  function refresh() {
    if (refreshing || !S.status?.connected) return refreshing;
    S.loading = true; render();
    refreshing = api.refresh().then(v => { apply(v); S.error = null; }, e => { S.error = asMessage(e); })
      .finally(() => { S.loading = false; refreshing = null; publish(); render(); });
    return refreshing;
  }
  // A fresh view from Rust; to-dos still being saved keep what the person chose.
  function apply(v) {
    for (const it of allItems(v)) if (S.pending.has(it.id)) it.done = S.pending.get(it.id);
    S.view = v; S.status = v.status;
  }
  const allItems = v => [...(v?.day || []), ...(v?.evening || []), ...(v?.inbox || []), ...(v?.upcoming || []).flatMap(g => g.items)];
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
    } finally { render(); }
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
    if (!ok) { const again = findItem(id); if (again) again.done = !done; }
    if (ok && done && !fromUndo) showUndo(`Completed “${item.title}”`, () => toggleDone(id, { fromUndo: true }));
    render();
  }
  async function toggleChecklist(id) {
    for (const it of allItems(S.view)) {
      const c = it.checklist.find(x => x.id === id);
      if (!c || !S.status?.canWrite) continue;
      c.done = !c.done; it.checklistDone += c.done ? 1 : -1; render();
      await write(() => api.setChecklist(id, c.done, c.rev), `Couldn’t update “${c.title}”`);
      return;
    }
  }
  async function schedule(id, when) {
    const item = findItem(id);
    if (!item) return;
    const label = { today: 'Today', evening: 'This Evening', tomorrow: 'Tomorrow', someday: 'Someday' }[when];
    if (await write(() => api.schedule(id, when, item.rev), `Couldn’t move “${item.title}”`)) showUndo(`Moved “${item.title}” to ${label}`);
  }
  async function create() {
    const title = S.draft.trim();
    if (!title) return;
    S.draft = '';
    if (await write(() => api.create(title, S.draftEvening), `Couldn’t add “${title}”`)) {
      requestAnimationFrame(() => $('#th-new', panel)?.focus());
    } else S.draft = title;
  }

  let undoTimer = 0;
  function showUndo(text, undo) {
    clearTimeout(undoTimer);
    S.undo = { text, undo };
    render();
    undoTimer = setTimeout(() => { S.undo = null; render(); }, 6000);
  }

  /* ---------- rendering ---------- */
  function top() {
    const connected = S.status?.connected;
    const menu = S.menu ? `<div class="th-menu" role="menu">
      <div class="th-menu-head">${esc(S.status.email || 'Things Cloud')}</div>
      <button class="th-menu-btn" role="menuitemcheckbox" aria-checked="${S.showDone}" data-act="show-done">${IC.tick(S.showDone)}Show Completed To-Dos</button>
      <button class="th-menu-btn" role="menuitemcheckbox" aria-checked="${S.inboxOpen}" data-act="toggle-inbox">${IC.tick(S.inboxOpen)}Show Inbox</button>
      <div class="th-menu-label">Upcoming</div>
      ${[7, 14, 30].map(n => `<button class="th-menu-btn" role="menuitemradio" aria-checked="${S.days === n}" data-days="${n}">${IC.tick(S.days === n)}Next ${n} days</button>`).join('')}
      <div class="th-menu-sep"></div>
      <button class="th-menu-btn" data-act="open-things">Open Things 3</button>
      <button class="th-menu-btn danger" data-act="disconnect">Sign Out of Things</button>
    </div>` : '';
    return `<header class="th-top">
      ${LOGO(20, 'th-brand')}<span class="th-top-title">Things</span>
      <span class="th-grow"></span>
      ${connected ? `<button class="th-icon-btn" data-act="refresh" aria-label="Sync now" title="Sync now · synced ${esc(ago(S.status.lastSyncAt))}">${IC.refresh(S.loading)}</button>
      <span class="th-menu-wrap"><button class="th-icon-btn" data-act="menu" aria-label="Things options" aria-haspopup="menu" aria-expanded="${S.menu}">${IC.more()}</button>${menu}</span>` : ''}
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
    const can = S.status?.canWrite, open = S.expanded === it.id;
    const cls = ['th-item', it.done ? 'done' : '', S.pending.has(it.id) ? 'saving' : '', open ? 'open' : ''].filter(Boolean).join(' ');
    return `<div class="${cls}" data-item="${esc(it.id)}">
      <button class="th-check" data-done="${esc(it.id)}" role="checkbox" aria-checked="${it.done}" aria-label="${it.done ? 'Mark not done' : 'Mark done'}: ${esc(it.title)}" ${can ? '' : 'disabled title="Changes are off for this account"'}>${IC.check()}</button>
      <button class="th-body" data-expand="${esc(it.id)}" aria-expanded="${open}"><span class="th-title">${esc(it.title)}</span>${meta.length ? `<span class="th-meta">${meta.join('')}</span>` : ''}</button>
      ${dl ? `<span class="th-due ${dl.tone}">${IC.flag()} ${esc(dl.text)}</span>` : ''}
      ${open ? detailHTML(it, place) : ''}
    </div>`;
  }

  function detailHTML(it, place) {
    const can = S.status?.canWrite;
    const notes = it.notes ? `<p class="th-notes">${esc(it.notes).replace(/(https:\/\/[^\s<>"')\]]+)/g, u => `<a href="#" data-url="${u}">${u.replace(/^https:\/\/(www\.)?/, '').slice(0, 40)}${u.length > 48 ? '…' : ''}</a>`)}</p>` : '';
    const checklist = it.checklist.length ? `<div class="th-cl">${it.checklist.map(c => `<button class="th-cl-item${c.done ? ' done' : ''}" data-cl="${esc(c.id)}" role="checkbox" aria-checked="${c.done}" ${can ? '' : 'disabled'}><i>${IC.check()}</i><span>${esc(c.title)}</span></button>`).join('')}</div>` : '';
    const whens = [['today', 'Today', IC.star(11)], ['evening', 'This Evening', IC.moon(11)], ['tomorrow', 'Tomorrow', ''], ['someday', 'Someday', IC.box(11)]]
      .filter(([w]) => !(w === place));
    const chips = can && !it.done ? `<div class="th-when">${whens.map(([w, l, i]) => `<button class="th-chip th-chip-${w}" data-when="${w}" data-id="${esc(it.id)}">${i}${l}</button>`).join('')}</div>` : '';
    return `<div class="th-detail">${notes}${checklist}${chips}<button class="th-open" data-open="${esc(it.id)}">${IC.out()} Open in Things 3</button></div>`;
  }

  function addRowHTML() {
    if (!S.status?.canWrite) return '';
    if (!S.adding) return `<button class="th-add" data-act="add">${IC.plus()} New To-Do</button>`;
    return `<div class="th-add-row">
      <span class="th-check th-check-ghost" aria-hidden="true"></span>
      <input id="th-new" class="th-new" value="${esc(S.draft)}" placeholder="New To-Do" aria-label="New to-do title" maxlength="500" autocomplete="off">
      <button class="th-icon-btn sm${S.draftEvening ? ' on' : ''}" data-act="draft-evening" aria-pressed="${S.draftEvening}" title="${S.draftEvening ? 'Adding to This Evening' : 'Add to This Evening'}">${IC.moon(12)}</button>
    </div>`;
  }

  function listHTML() {
    const v = S.view, today = v.today;
    const todayAll = [...v.day, ...v.evening];
    const done = todayAll.filter(i => i.done).length, total = todayAll.length;
    const section = (items, place) => items.map(i => itemHTML(i, today, place)).join('');
    const day = visible(v.day), evening = visible(v.evening);
    let html = `<div class="th-list">
      <h2 class="th-h th-h-today"><span class="th-h-icon">${IC.star(18)}</span>Today
        ${total ? `<span class="th-progress" title="${done} of ${total} done">${pie(done / total)}<span>${done} of ${total}</span></span>` : ''}</h2>
      ${day.length ? section(day, 'today') : !evening.length ? `<p class="th-empty">${total ? 'All done for today.' : 'Nothing in Today.'}</p>` : ''}
      ${addRowHTML()}
      ${evening.length ? `<h3 class="th-sub th-sub-evening">${IC.moon(13)}This Evening</h3>${section(evening, 'evening')}` : ''}`;
    // Upcoming, trimmed to the chosen range
    const groups = v.upcoming.filter(g => daysFrom(today, g.date) <= S.days);
    const beyond = v.upcoming.filter(g => daysFrom(today, g.date) > S.days).reduce((n, g) => n + g.items.length, 0) + v.later;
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
      if (S.inboxOpen) html += section(v.inbox, 'inbox');
    }
    return html + '</div>';
  }

  function setupHTML() {
    const st = S.status || {}, u = S.setup;
    const reuse = st.things3Email && !u.manual;
    return `<div class="th-setup">
      ${LOGO(64, 'th-setup-art')}
      <h2>Things</h2>
      <p class="th-lead">See Today, Upcoming and your Inbox beside your time log. Tick to-dos and checklist items, move them between days, or add one to Today.</p>
      ${reuse ? `
        <button class="th-btn primary wide" data-act="reuse"${u.busy ? ' disabled' : ''}>${u.busy ? 'Connecting…' : 'Use the Things 3 app’s sign-in'}</button>
        <p class="th-fine">${esc(st.things3Email)} · read from Windows Credential Manager</p>
        <button class="th-link" data-act="manual">Sign in with a different account</button>` : `
        <label class="th-field"><span>Things Cloud email</span><input id="th-email" type="email" value="${esc(u.email)}" autocomplete="username" spellcheck="false"></label>
        <label class="th-field"><span>Password</span><input id="th-password" type="password" value="${esc(u.password)}" autocomplete="current-password"></label>
        <button class="th-btn primary wide" data-act="connect"${u.busy ? ' disabled' : ''}>${u.busy ? 'Signing in…' : 'Sign In'}</button>
        <p class="th-fine">Saved on this PC, encrypted for your Windows account.</p>
        ${st.things3Email ? '<button class="th-link" data-act="manual-off">Use the Things 3 app’s sign-in instead</button>' : ''}`}
      ${u.err ? `<p class="th-error-text">${esc(u.err)}</p>` : ''}
    </div>`;
  }

  let queued = false;
  function render() {
    if (!S.open || queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; paint(); });
  }
  function paint() {
    if (!S.open) return;
    const list = $('.th-scroll', panel), keep = list ? list.scrollTop : 0;
    const active = document.activeElement, inPanel = panel.contains(active);
    const focusKey = inPanel ? (active.id ? `#${active.id}` : active.dataset?.done ? `[data-done="${active.dataset.done}"]` : active.dataset?.expand ? `[data-expand="${active.dataset.expand}"]` : active.dataset?.cl ? `[data-cl="${active.dataset.cl}"]` : null) : null;
    const caret = active?.id === 'th-new' ? active.selectionStart : null;
    const connected = S.status?.connected;
    const banner = S.error || (connected && S.status.lastError) ? `<div class="th-banner" role="status">${esc(S.error || S.status.lastError)}</div>` : '';
    const readOnly = connected && !S.status.canWrite ? '<div class="th-banner">Changes are turned off: this account uses a Things format the connector doesn’t fully understand yet. Lists still update.</div>' : '';
    const toast = S.undo ? `<div class="th-toast" role="status"><span>${esc(S.undo.text)}</span>${S.undo.undo ? '<button data-act="undo">Undo</button>' : ''}</div>` : '';
    const body = !S.status && !S.error ? '<div class="th-center"><div class="th-spinner"></div></div>'
      : !connected ? setupHTML()
      : `${banner}${readOnly}<div class="th-scroll">${S.view ? listHTML() : ''}</div>${toast}<div class="th-foot">${S.loading ? 'Syncing…' : `Synced ${esc(ago(S.status.lastSyncAt))}`}</div>`;
    panel.innerHTML = '<div class="cal-resize" role="separator" aria-orientation="vertical" aria-label="Resize Things" tabindex="0"></div>' + top() + (connected ? '' : banner) + body;
    const box = $('.th-scroll', panel);
    if (box) box.scrollTop = keep;
    if (focusKey) { const el = panel.querySelector(focusKey); if (el) { el.focus(); if (caret != null) try { el.setSelectionRange(caret, caret); } catch {} } }
  }

  /* ---------- events ---------- */
  panel.addEventListener('input', e => {
    if (e.target.id === 'th-email') S.setup.email = e.target.value;
    if (e.target.id === 'th-password') S.setup.password = e.target.value;
    if (e.target.id === 'th-new') S.draft = e.target.value;
  });
  panel.addEventListener('keydown', e => {
    if (e.key === 'Enter' && (e.target.id === 'th-email' || e.target.id === 'th-password')) $('[data-act=connect]', panel)?.click();
    if (e.target.id === 'th-new') {
      if (e.key === 'Enter') { e.preventDefault(); create(); }
      if (e.key === 'Escape') { e.stopPropagation(); S.adding = false; S.draft = ''; render(); }
      return;
    }
    // Arrow keys move between to-dos; Space ticks (native button), Enter opens.
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && e.target.closest?.('.th-item')) {
      const rows = [...panel.querySelectorAll('.th-item .th-check')];
      const at = rows.indexOf(e.target.closest('.th-item').querySelector('.th-check'));
      const next = rows[at + (e.key === 'ArrowDown' ? 1 : -1)];
      if (next) { e.preventDefault(); next.focus(); next.scrollIntoView({ block: 'nearest' }); }
    }
    if (e.key === 'Escape' && (S.expanded || S.menu)) { e.stopPropagation(); S.expanded = null; S.menu = false; render(); }
  });
  async function signIn(f) {
    S.setup.busy = true; S.setup.err = null; render();
    try {
      S.status = await f();
      S.setup.password = '';
      await load();
    } catch (e) { S.setup.err = asMessage(e); }
    S.setup.busy = false; render();
  }
  panel.addEventListener('click', e => {
    const link = e.target.closest('[data-url]');
    if (link) { e.preventDefault(); tauri?.core.invoke('open_external', { url: link.dataset.url }).catch(() => {}); return; }
    const check = e.target.closest('[data-done]');
    if (check) { toggleDone(check.dataset.done); return; }
    const cl = e.target.closest('[data-cl]');
    if (cl) { toggleChecklist(cl.dataset.cl); return; }
    const when = e.target.closest('[data-when]');
    if (when) { schedule(when.dataset.id, when.dataset.when); return; }
    const openIt = e.target.closest('[data-open]');
    if (openIt) { api.open(openIt.dataset.open).catch(err => { S.error = `Couldn’t open Things 3: ${asMessage(err)}`; render(); }); return; }
    const expand = e.target.closest('[data-expand]');
    if (expand) { S.expanded = S.expanded === expand.dataset.expand ? null : expand.dataset.expand; render(); return; }
    const days = e.target.closest('[data-days]');
    if (days) { S.days = Number(days.dataset.days); pref('chrono.things.days', String(S.days)); S.menu = false; render(); return; }
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (!act) { if (S.menu) { S.menu = false; render(); } return; }
    switch (act) {
      case 'close': setOpen(false); break;
      case 'refresh': refresh(); break;
      case 'menu': S.menu = !S.menu; render(); break;
      case 'show-done': S.showDone = !S.showDone; pref('chrono.things.showDone', S.showDone ? '1' : '0'); S.menu = false; render(); break;
      case 'toggle-inbox': S.inboxOpen = !S.inboxOpen; pref('chrono.things.inboxOpen', S.inboxOpen ? '1' : '0'); S.menu = false; render(); break;
      case 'open-things': S.menu = false; api.open('today').catch(err => { S.error = `Couldn’t open Things 3: ${asMessage(err)}`; }); render(); break;
      case 'disconnect': S.menu = false; api.disconnect().then(st => { S.status = st; S.view = null; publish(); render(); }, err => { S.error = asMessage(err); render(); }); break;
      case 'undo': { const u = S.undo; S.undo = null; clearTimeout(undoTimer); u?.undo?.(); render(); break; }
      case 'add': S.adding = true; render(); requestAnimationFrame(() => $('#th-new', panel)?.focus()); break;
      case 'draft-evening': S.draftEvening = !S.draftEvening; render(); break;
      case 'reuse': signIn(() => api.connectFromThings3()); break;
      case 'connect': signIn(() => api.connect(S.setup.email, S.setup.password)); break;
      case 'manual': S.setup.manual = true; S.setup.err = null; render(); break;
      case 'manual-off': S.setup.manual = false; S.setup.err = null; render(); break;
    }
  });
  document.addEventListener('mousedown', e => { if (S.menu && !e.target.closest('.th-menu-wrap')) { S.menu = false; render(); } });

  // Resizable from its left edge, like the calendar; double-click resets.
  function setWidth(w) { WIDTH = Math.round(Math.max(MIN_W, Math.min(MAX_W, w))); pref('chrono.calendar.width', String(WIDTH)); panel.style.width = `${shownWidth()}px`; window.dispatchEvent(new Event('resize')); }
  panel.addEventListener('pointerdown', e => {
    const handle = e.target.closest('.cal-resize');
    if (!handle) return;
    e.preventDefault();
    const startX = e.clientX, startW = panel.offsetWidth;
    handle.setPointerCapture(e.pointerId);
    document.body.classList.add('cal-resizing');
    const move = ev => setWidth(startW + (startX - ev.clientX));
    const up = () => { handle.removeEventListener('pointermove', move); handle.removeEventListener('pointerup', up); document.body.classList.remove('cal-resizing'); };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', up);
  });
  panel.addEventListener('dblclick', e => { if (e.target.closest('.cal-resize')) setWidth(340); });
  panel.addEventListener('keydown', e => { if (e.target.classList?.contains('cal-resize')) { if (e.key === 'ArrowLeft') setWidth(WIDTH + 20); if (e.key === 'ArrowRight') setWidth(WIDTH - 20); } });

  // Stay current: every minute while Chronus can be seen (panel open or the
  // sidebar tile showing), and on coming back to the window.
  const wanted = () => S.open || document.querySelector('.sg-things');
  let lastTick = Date.now();
  const tick = () => { lastTick = Date.now(); if (wanted() && S.status?.connected) refresh(); };
  setInterval(() => { if (!document.hidden) tick(); }, 60000);
  window.addEventListener('focus', () => { if (Date.now() - lastTick > 20000) tick(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - lastTick > 20000) tick(); });

  window.addEventListener('chrono:ready', () => {
    S.showDone = pref('chrono.things.showDone') !== '0';
    S.days = Number(pref('chrono.things.days')) || 14;
    S.inboxOpen = pref('chrono.things.inboxOpen') === '1';
    WIDTH = Math.max(MIN_W, Math.min(MAX_W, Number(pref('chrono.calendar.width')) || WIDTH));
    const open = pref('chrono.things.open') === '1';
    if (open !== S.open) setOpen(open); else if (S.open) { panel.style.width = `${shownWidth()}px`; render(); }
  });
  if (S.open) setOpen(true);
  else load().catch(() => {}); // the sidebar tile can show the lists without the panel
})();
