'use strict';

// Window shell: sidebar selection, compact sidebar, title bar, page-drawn window
// controls and the sidebar "glance". It reads app state but never writes tracker
// data; the only preference it changes is compactNav (through setPreference).
(function () {
  const $ = (selector, root = document) => root.querySelector(selector);
  const desktop = window.desktop || {};
  const Core = window.TimeTrackerCore;
  const TITLES = { tracker: 'Timeline', monthly: 'Month', range: 'Range', events: 'Upcoming', dashboard: 'Overview', analysis: 'Insights', settings: 'Settings' };
  const appState = () => (typeof state !== 'undefined' && state && state.days ? state : null);
  const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
  const hours = value => (Math.round(value * 10) / 10).toFixed(1);

  /* ---- window controls ---- */
  document.addEventListener('click', event => {
    const button = event.target.closest('[data-window]');
    if (button && desktop.windowControl) desktop.windowControl(button.dataset.window);
  });
  document.addEventListener('dblclick', event => {
    if (!desktop.windowControl || event.target.closest('button, input, select, label, a, .slot, .time-grid')) return;
    if (event.target.closest('.app-titlebar, .titlebar, .side-top, .tracker-toolbar, .rail-title')) desktop.windowControl('zoom');
  });
  if (desktop.onWindowState) desktop.onWindowState(s => document.body.classList.toggle('window-inactive', !s.focused));

  /* ---- compact sidebar ---- */
  function toggleSidebar() {
    const s = appState();
    if (s && typeof setPreference === 'function') setPreference('compactNav', !s.preferences.compactNav);
  }
  $('#sidebar-toggle').addEventListener('click', toggleSidebar);
  document.addEventListener('keydown', event => {
    const mod = document.documentElement.dataset.platform === 'darwin' ? event.metaKey : event.ctrlKey;
    if (mod && !event.altKey && !event.shiftKey && event.key === '\\') { event.preventDefault(); toggleSidebar(); }
  });
  // The redesigned sidebar starts expanded once, even for people who had chosen
  // the old icon-only view switcher; after that their choice sticks.
  function introduceSidebar() {
    const s = appState();
    if (!s || typeof setPreference !== 'function') return;
    let seen = null;
    try { seen = localStorage.getItem('chrono-sidebar-1.1'); } catch { seen = '1'; }
    if (seen) return;
    try { localStorage.setItem('chrono-sidebar-1.1', '1'); } catch {}
    if (s.preferences.compactNav) setPreference('compactNav', false);
  }

  /* ---- selection indicator, title bar ---- */
  function moveSelection() {
    const active = $('.side-nav .nav-button.active');
    const sel = $('#side-sel');
    const toggle = $('#sidebar-toggle');
    if (toggle) toggle.title = document.body.dataset.compactNav === 'true' ? 'Show Sidebar (Ctrl+\\)' : 'Hide Sidebar (Ctrl+\\)';
    if (!sel) return;
    if (!active) { sel.style.opacity = 0; return; }
    sel.style.transform = `translateY(${active.offsetTop}px)`;
    sel.style.height = `${active.offsetHeight}px`;
    sel.style.opacity = 1;
    requestAnimationFrame(() => sel.classList.add('ready'));
  }
  function updateTitlebar() {
    $('#titlebar-title').textContent = TITLES[document.body.dataset.page] || '';
  }
  $('#app').addEventListener('scroll', updateTitlebar, { passive: true });
  function updateRailFlag() {
    const rail = $('.activity-rail');
    document.body.dataset.rail = rail && rail.getClientRects().length && getComputedStyle(rail).display !== 'none' ? 'on' : 'off';
  }

  /* ---- glance ---- */
  function weekStart(dateKey, startsOn) {
    const date = new Date(`${dateKey}T12:00:00`);
    const offset = startsOn === 'sunday' ? date.getDay() : (date.getDay() + 6) % 7;
    date.setDate(date.getDate() - offset);
    return Core.localDateKey(date);
  }
  function loggedSlots(day) {
    if (!day) return [];
    return day.slots.filter(v => v !== null && v !== 'X');
  }
  function addDays(dateKey, n) {
    const date = new Date(`${dateKey}T12:00:00`);
    date.setDate(date.getDate() + n);
    return Core.localDateKey(date);
  }
  const clock = h => { const m = Math.round((((h % 24) + 24) % 24) * 60), hh = Math.floor(m / 60) % 24, mm = m % 60; return `${hh % 12 || 12}:${String(mm).padStart(2, '0')}${hh < 12 ? 'a' : 'p'}`; };
  // The main sleep of the night that starts on `date`: the longest run of sleep cells
  // (at least 2 h) between noon that day and noon the next. Hours are measured from
  // midnight at the start of `date`, so a 12:30 AM bedtime is 24.5.
  function nightOf(byDate, date, sleep) {
    const a = byDate.get(date)?.slots, b = byDate.get(addDays(date, 1))?.slots;
    if (!a || !b) return null;
    const seq = [...a.slice(24), ...b.slice(0, 24)];
    let best = null, start = -1;
    for (let i = 0; i <= seq.length; i++) {
      const on = i < seq.length && sleep.has(seq[i]);
      if (on && start < 0) start = i;
      if (!on && start >= 0) { if (!best || i - start > best.len) best = { start, len: i - start }; start = -1; }
    }
    return best && best.len >= 4 ? { bed: 12 + best.start / 2, wake: 12 + (best.start + best.len) / 2 } : null;
  }
  // Projected waking day: from this morning's wake-up (or the weekly average when
  // last night isn't logged) to tonight's bedtime, averaged over the last 7 nights.
  function wakingDay(s, byDate, today) {
    const sleep = new Set((s.categories || []).filter(c => c.code !== 'X' && (/sleep/i.test(c.group) || /sleep/i.test(c.name))).map(c => c.code));
    if (!sleep.size) return null;
    const nights = [];
    for (let n = 7; n >= 1; n--) { const night = nightOf(byDate, addDays(today, -n), sleep); if (night) nights.push(night); }
    if (nights.length < 2) return null;
    const mean = list => list.reduce((sum, v) => sum + v, 0) / list.length;
    const bed = mean(nights.map(n => n.bed)), avgWake = mean(nights.map(n => n.wake)) - 24;
    const last = nightOf(byDate, addDays(today, -1), sleep);
    const wake = last ? last.wake - 24 : avgWake;
    return { hours: Math.max(6, Math.min(22, bed - wake)), bed, wake, sleep, nights: nights.length };
  }
  let lastGlanceMarkup = null;
  function renderGlance() {
    const el = $('#side-glance');
    const s = appState();
    if (!el || !s || !Core) return;
    const now = new Date();
    const today = Core.localDateKey(now);
    // The sidebar only needs this week and the previous seven nights. Avoid
    // cloning every historical day whenever an edit updates the save indicator.
    const start = weekStart(today, s.preferences.weekStartsOn);
    const firstNeeded = [start, addDays(today, -7)].sort()[0];
    const realizedDays = Core.realizedDays(s.days.filter(d => d.date >= firstNeeded && d.date <= today), now);
    const byDate = new Map(realizedDays.map(d => [d.date, d]));
    const historicalByDate = new Map(s.days.map(d => [d.date, d]));
    const categories = new Map((s.categories || []).map(c => [c.code, c]));
    const elapsedToday = now.getHours() + now.getMinutes() / 60;

    const todaySlots = loggedSlots(byDate.get(today));
    const loggedToday = todaySlots.length / 2;
    const counts = new Map();
    for (const code of todaySlots) counts.set(code, (counts.get(code) || 0) + 1);
    const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1]);
    const waking = wakingDay(s, byDate, today);
    const awakeLogged = waking ? todaySlots.filter(code => !waking.sleep.has(code)).length / 2 : 0;
    // Sleep stays in the bar but not in the activity list.
    const sleepCodes = new Set((s.categories || []).filter(c => c.code !== 'X' && (/sleep/i.test(c.group) || /sleep/i.test(c.name))).map(c => c.code));
    const awakeRanked = ranked.filter(([code]) => !sleepCodes.has(code));
    const segment = ([code, n]) => {
      const c = categories.get(code);
      return `<i style="flex:${n};background:${esc(c?.color || 'var(--label-3)')}" title="${esc(c?.name || code)} · ${hours(n / 2)} h"></i>`;
    };
    const row = ([code, n]) => {
      const c = categories.get(code);
      return `<div class="sg-row"><i class="swatch" style="background:${esc(c?.color || 'var(--label-3)')}"></i><span>${esc(c?.name || code)}</span><b>${hours(n / 2)}</b></div>`;
    };

    const weekDays = realizedDays.filter(d => d.date >= start && d.date <= today);
    const weekLogged = weekDays.reduce((sum, d) => sum + loggedSlots(d).length, 0) / 2;
    const daysBefore = Math.round((new Date(`${today}T12:00:00`) - new Date(`${start}T12:00:00`)) / 86400000);
    const weekElapsed = daysBefore * 24 + elapsedToday;
    const coverage = weekElapsed > 0 ? Math.min(1, weekLogged / weekElapsed) : 0;
    const complete = weekDays.filter(d => Core.completion(d).ratio === 1).length;
    let streak = 0;
    const cursor = new Date(`${today}T12:00:00`);
    if (!(byDate.get(today) && Core.completion(byDate.get(today)).ratio === 1)) cursor.setDate(cursor.getDate() - 1);
    for (;;) {
      const key = Core.localDateKey(cursor);
      const day = key === today ? byDate.get(key) : historicalByDate.get(key);
      if (!day || Core.completion(day).ratio !== 1) break;
      streak++;
      cursor.setDate(cursor.getDate() - 1);
    }

    const dateLabel = now.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
    const markup = `
      <button type="button" class="sg-block" data-go="tracker" title="Open the timeline">
        <div class="sg-head"><span>Today</span><span>${esc(dateLabel)}</span></div>
        <div class="sg-big">${hours(loggedToday)}<small>h logged</small></div>
        ${ranked.length ? `<div class="sg-stack">${ranked.map(segment).join('')}<i style="flex:${Math.max(0, elapsedToday * 2 - todaySlots.length)};background:transparent;box-shadow:none"></i></div>` : '<div class="sg-bar"></div>'}
        <div class="sg-sub"${waking ? ` title="Awake from ${clock(waking.wake)} to a projected ${clock(waking.bed)} bedtime (average of the last ${waking.nights} nights). Sleep isn't counted toward the percentage."` : ''}>${waking ? `${Math.round(Math.min(1, awakeLogged / waking.hours) * 100)}% of ${hours(waking.hours)} h waking day` : elapsedToday > 0 ? `${Math.round(Math.min(1, loggedToday / elapsedToday) * 100)}% of the ${hours(elapsedToday)} h so far` : 'The day has just started'}</div>
        ${awakeRanked.length ? `<div class="sg-rows">${awakeRanked.slice(0, 5).map(row).join('')}</div>` : `<div class="sg-empty">${ranked.length ? 'Only sleep logged so far today.' : 'Nothing logged yet today.'}</div>`}
      </button>
      <button type="button" class="sg-block" data-go="dashboard" title="Open Overview">
        <div class="sg-head"><span>This week</span><span>${Math.round(coverage * 100)}% covered</span></div>
        <div class="sg-big">${hours(weekLogged)}<small>h logged</small></div>
        <div class="sg-bar"><i style="width:${coverage * 100}%"></i></div>
        <div class="sg-sub">${complete} complete day${complete === 1 ? '' : 's'}${streak >= 2 ? ` · ${streak} in a row` : ''}</div>
      </button>
      ${typeof eventsGlanceHTML === 'function' ? eventsGlanceHTML() : ''}`;
    if (markup !== lastGlanceMarkup) {
      el.innerHTML = markup;
      lastGlanceMarkup = markup;
    }
  }
  $('#side-glance').addEventListener('click', event => {
    const target = event.target.closest('[data-go]');
    if (target && typeof switchView === 'function') switchView(target.dataset.go);
  });

  /* ---- "now" marker on today's timeline row ---- */
  let gridObserver = null;
  function placeNow() {
    const grid = $('.time-grid');
    if (!grid) return;
    const row = $('.grid-row.today', grid);
    const head = $('.grid-head', grid);
    const now = new Date();
    const slots = (now.getHours() * 60 + now.getMinutes()) / 30;
    const left = `calc(var(--day-col) + var(--date-col) + var(--slot-w, var(--slot)) * ${slots.toFixed(3)})`;
    if (row) {
      let line = row.querySelector('.now-line');
      if (!line) { line = document.createElement('i'); line.className = 'now-line'; line.setAttribute('aria-hidden', 'true'); row.appendChild(line); }
      line.style.left = left;
    }
    if (head) {
      let pill = head.querySelector('.now-pill');
      if (!row) { pill?.remove(); return; }
      if (!pill) { pill = document.createElement('span'); pill.className = 'now-pill'; pill.setAttribute('aria-hidden', 'true'); head.appendChild(pill); }
      pill.style.left = left;
      pill.textContent = now.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }).replace(/\s?([AP])M$/i, (_, p) => p.toLowerCase());
    }
  }
  function watchGrid() {
    gridObserver?.disconnect();
    const body = $('.grid-body');
    if (!body) return;
    // Edits repaint rows; put the marker back if a repaint removed it.
    gridObserver = new MutationObserver(() => { const row = $('.grid-row.today'); if (row && !row.querySelector('.now-line')) requestAnimationFrame(placeNow); });
    gridObserver.observe(body, { childList: true, subtree: true });
  }

  /* ---- Insights: let heatmap rows share the available height ---- */
  function fitHeatmap() {
    const scroll = $('.heat-scroll');
    if (!scroll || document.body.dataset.page !== 'analysis') return;
    const rows = scroll.querySelectorAll('.heat-label').length;
    const head = scroll.querySelector('.heat-corner');
    if (!rows) return;
    const available = scroll.clientHeight - (head ? head.offsetHeight : 24) - 8;
    const grid = scroll.querySelector('.heatmap');
    const gap = grid ? (parseFloat(getComputedStyle(grid).rowGap) || 0) * rows : 0;
    const row = Math.max(24, Math.min(40, Math.floor((available - gap) / rows) - 1));
    const page = scroll.closest('.page');
    page?.style.setProperty('--heat-row', `${row}px`);
    page?.classList.toggle('heat-compact', row < 36);
  }
  window.addEventListener('resize', () => requestAnimationFrame(fitHeatmap));

  /* ---- reorderable pages ----
     Drag a page in the sidebar to move it, as in a Mac source list: it lifts,
     the others slide aside, and it settles into the gap. Section labels stay put
     but pages can cross them. Alt+↑/↓ moves the focused page. The order is kept
     in preferences.sidebarOrder; Ctrl+1…6 stay tied to their pages. */
  const nav = $('.side-nav');
  const tokenOf = el => el.matches('.nav-button') ? el.dataset.view : `label:${el.textContent.trim()}`;
  const movable = () => [...nav.children].filter(el => el.matches('.nav-button, .side-label'));
  function applyOrder() {
    const order = appState()?.preferences?.sidebarOrder;
    if (!Array.isArray(order) || !order.length) return;
    const items = movable();
    const rank = el => { const i = order.indexOf(tokenOf(el)); return i < 0 ? order.length + items.indexOf(el) : i; };
    const sorted = [...items].sort((a, b) => rank(a) - rank(b));
    if (sorted.every((el, i) => el === items[i])) return;
    sorted.forEach(el => nav.appendChild(el));
    moveSelection();
  }
  function saveOrder() {
    if (typeof setPreference === 'function') setPreference('sidebarOrder', movable().map(tokenOf));
    moveSelection();
  }

  let reorder = null;
  const SETTLE = 'transform .22s cubic-bezier(.3, .7, .2, 1)';
  nav.addEventListener('pointerdown', event => {
    const button = event.target.closest('.nav-button');
    if (!button || event.button !== 0 || reorder) return;
    reorder = { button, startY: event.clientY, pointerId: event.pointerId, started: false };
  });
  function beginReorder() {
    const items = movable();
    reorder.items = items.map(el => ({ el, top: el.offsetTop, height: el.offsetHeight }));
    reorder.from = items.indexOf(reorder.button);
    reorder.to = reorder.from;
    reorder.started = true;
    nav.setPointerCapture?.(reorder.pointerId);
    nav.classList.add('reordering');
    for (const { el } of reorder.items) if (el !== reorder.button) el.style.transition = SETTLE;
    reorder.button.classList.add('lifted');
  }
  nav.addEventListener('pointermove', event => {
    if (!reorder || event.pointerId !== reorder.pointerId) return;
    const dy = event.clientY - reorder.startY;
    if (!reorder.started) { if (Math.abs(dy) < 4) return; beginReorder(); }
    const items = reorder.items, me = items[reorder.from];
    const minDy = items[0].top - me.top, maxDy = items.at(-1).top + items.at(-1).height - me.top - me.height;
    const clamped = Math.max(minDy - 6, Math.min(maxDy + 6, dy));
    reorder.button.style.transform = `translateY(${clamped}px) scale(1.03)`;
    const center = me.top + clamped + me.height / 2;
    let to = 0;
    items.forEach((item, i) => { if (i !== reorder.from && center > item.top + item.height / 2) to = i < reorder.from ? i + 1 : i; });
    if (center < items[0].top + items[0].height / 2) to = 0;
    reorder.to = Math.max(0, Math.min(items.length - 1, to));
    items.forEach((item, i) => {
      if (i === reorder.from) return;
      let shift = 0;
      if (reorder.to > reorder.from && i > reorder.from && i <= reorder.to) shift = -me.height;
      if (reorder.to < reorder.from && i >= reorder.to && i < reorder.from) shift = me.height;
      item.el.style.transform = shift ? `translateY(${shift}px)` : '';
    });
  });
  function finishReorder(commit) {
    const state = reorder;
    reorder = null;
    if (!state?.started) return;
    nav.releasePointerCapture?.(state.pointerId);
    const items = state.items, me = items[state.from];
    const to = commit ? state.to : state.from;
    // Glide the lifted page into its slot, then commit the DOM order.
    let target = 0;
    if (to > state.from) target = items[to].top + items[to].height - me.top - me.height;
    else if (to < state.from) target = items[to].top - me.top;
    state.button.style.transition = SETTLE;
    state.button.style.transform = `translateY(${target}px)`;
    if (!commit) items.forEach(item => { if (item.el !== state.button) item.el.style.transform = ''; });
    setTimeout(() => {
      for (const { el } of items) { el.style.transition = 'none'; el.style.transform = ''; }
      state.button.classList.remove('lifted');
      if (to !== state.from) {
        const others = items.map(i => i.el).filter(el => el !== state.button);
        others.splice(to, 0, state.button);
        others.forEach(el => nav.appendChild(el));
      }
      nav.classList.remove('reordering');
      requestAnimationFrame(() => { for (const { el } of items) el.style.transition = ''; });
      if (to !== state.from) saveOrder(); else moveSelection();
    }, 230);
    // The release is not a click on the page that was moved.
    const swallow = e => { e.stopPropagation(); e.preventDefault(); };
    document.addEventListener('click', swallow, { capture: true, once: true });
    setTimeout(() => document.removeEventListener('click', swallow, true), 60);
  }
  nav.addEventListener('pointerup', event => { if (reorder && event.pointerId === reorder.pointerId) { if (reorder.started) finishReorder(true); else reorder = null; } });
  nav.addEventListener('pointercancel', () => finishReorder(false));
  document.addEventListener('keydown', event => {
    if (reorder?.started && event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); finishReorder(false); return; }
    const button = event.target instanceof Element ? event.target.closest('.side-nav .nav-button') : null;
    if (!button || !event.altKey || !/^Arrow(Up|Down)$/.test(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    const items = movable(), i = items.indexOf(button), j = event.key === 'ArrowUp' ? i - 1 : i + 1;
    if (j < 0 || j >= items.length) return;
    if (event.key === 'ArrowUp') nav.insertBefore(button, items[j]); else nav.insertBefore(items[j], button);
    button.focus();
    saveOrder();
  }, true);

  /* ---- wiring ---- */
  let queued = false;
  function update() {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      introduceSidebar();
      if (!reorder) applyOrder();
      moveSelection();
      updateTitlebar();
      updateRailFlag();
      renderGlance();
      placeNow();
      watchGrid();
      fitHeatmap();
      setTimeout(fitHeatmap, 120);
    });
  }
  new MutationObserver(update).observe($('#app'), { childList: true });
  new MutationObserver(update).observe(document.body, { attributes: true, attributeFilter: ['data-page', 'data-compact-nav'] });
  let glanceQueued = false;
  new MutationObserver(() => {
    if (glanceQueued) return;
    glanceQueued = true;
    requestAnimationFrame(() => { glanceQueued = false; renderGlance(); });
  }).observe($('#save-state'), { childList: true, characterData: true, subtree: true });
  $('#sidebar').addEventListener('transitionend', event => { if (event.propertyName === 'width') { moveSelection(); window.dispatchEvent(new Event('resize')); } });
  setInterval(() => { renderGlance(); placeNow(); }, 30000);
  update();
})();
