'use strict';

// Window shell: sidebar selection, compact sidebar, title bar, page-drawn window
// controls and the sidebar "glance". The sidebar width is a device preference.
(function () {
  const $ = (selector, root = document) => root.querySelector(selector);
  const desktop = window.desktop || {};
  const Core = window.TimeTrackerCore;
  const TITLES = {
    tracker: 'Timeline',
    monthly: 'Month',
    range: 'Range',
    events: 'Upcoming',
    dashboard: 'Overview',
    analysis: 'Insights',
    notes: 'Notes',
    review: 'Weekly Review',
    settings: 'Settings',
  };
  const appState = () => (typeof state !== 'undefined' && state && state.days ? state : null);
  const esc = value =>
    String(value ?? '').replace(
      /[&<>"']/g,
      ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch],
    );
  const hours = value => (Math.round(value * 10) / 10).toFixed(1);

  /* ---- window controls ---- */
  document.addEventListener('click', event => {
    const button = event.target.closest('[data-window]');
    if (button && desktop.windowControl) desktop.windowControl(button.dataset.window);
  });
  // Windows 11 snap layouts: resting on the maximize button opens the layout flyout, as
  // it does on a native window (snap_layouts.rs explains why the page has to ask).
  let snapTimer = 0;
  const maxButton = document.querySelector('.wc-max');
  if (maxButton && desktop.windowControl) {
    maxButton.addEventListener('pointerenter', event => {
      if (event.pointerType !== 'mouse') return;
      clearTimeout(snapTimer);
      snapTimer = setTimeout(() => desktop.windowControl('snap-layouts'), 450);
    });
    for (const type of ['pointerleave', 'pointerdown']) maxButton.addEventListener(type, () => clearTimeout(snapTimer));
  }
  document.addEventListener('dblclick', event => {
    if (!desktop.windowControl || event.target.closest('button, input, select, label, a, .slot, .time-grid')) return;
    if (event.target.closest('.app-titlebar, .titlebar, .side-top, .tracker-toolbar, .rail-title'))
      desktop.windowControl('zoom');
  });
  // Full screen / keep on top: body classes for the CSS, and the latest state for the View menu.
  let wasFullscreen = false;
  if (desktop.onWindowState)
    desktop.onWindowState(s => {
      window.chronoWindowState = s;
      document.body.classList.toggle('window-inactive', !s.focused);
      document.body.classList.toggle('is-fullscreen', !!s.fullscreen);
      document.body.classList.toggle('is-maximized', !!s.maximized);
      const max = document.querySelector('.wc-max');
      if (max) {
        max.title = s.maximized ? 'Restore Down' : 'Maximize';
        max.setAttribute('aria-label', max.title);
      }
      document.body.classList.toggle('is-on-top', !!s.onTop);
      const zoom = document.querySelector('.wc-zoom');
      if (zoom) {
        const t = s.fullscreen ? 'Exit Full Screen' : s.maximized ? 'Restore' : 'Maximize';
        zoom.title = t;
        zoom.setAttribute('aria-label', t);
      }
      if (s.fullscreen && !wasFullscreen && typeof toast === 'function') toast('Full screen. Press F11 to exit');
      wasFullscreen = !!s.fullscreen;
    });

  /* ---- compact sidebar ---- */
  function toggleSidebar() {
    if (window.ChronoDesk.layout === '31') return;
    window.ChronoDesk.setCompactSidebar(!window.ChronoDesk.compactSidebar);
  }
  $('#sidebar-toggle').addEventListener('click', toggleSidebar);
  document.addEventListener('keydown', event => {
    const mod = document.documentElement.dataset.platform === 'darwin' ? event.metaKey : event.ctrlKey;
    if (mod && !event.altKey && !event.shiftKey && event.key === '\\') {
      event.preventDefault();
      toggleSidebar();
    }
  });
  /* ---- selection indicator, title bar ---- */
  function moveSelection() {
    const active = $('.side-nav .nav-button.active');
    const sel = $('#side-sel');
    const toggle = $('#sidebar-toggle');
    if (toggle) {
      toggle.disabled = window.ChronoDesk.layout === '31';
      toggle.title = toggle.disabled
        ? 'Sidebar is available in Signature Desk'
        : document.body.dataset.compactNav === 'true'
          ? 'Expand Sidebar (Ctrl+\\)'
          : 'Compact Sidebar (Ctrl+\\)';
    }
    if (!sel) return;
    if (!active) {
      sel.style.opacity = 0;
      return;
    }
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
    document.body.dataset.rail =
      rail && rail.getClientRects().length && getComputedStyle(rail).display !== 'none' ? 'on' : 'off';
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
  const clock = h => {
    const m = Math.round((((h % 24) + 24) % 24) * 60),
      hh = Math.floor(m / 60) % 24,
      mm = m % 60;
    return Core.clockText(hh * 60 + mm, { short: true });
  };
  // The main sleep of the night that starts on `date`: the longest run of sleep cells
  // (at least 2 h) between noon that day and noon the next. Hours are measured from
  // midnight at the start of `date`, so a 12:30 AM bedtime is 24.5.
  function nightOf(byDate, date, sleep) {
    const a = byDate.get(date)?.slots,
      b = byDate.get(addDays(date, 1))?.slots;
    if (!a || !b) return null;
    const seq = [...a.slice(24), ...b.slice(0, 24)];
    let best = null,
      start = -1;
    for (let i = 0; i <= seq.length; i++) {
      const on = i < seq.length && sleep.has(seq[i]);
      if (on && start < 0) start = i;
      if (!on && start >= 0) {
        if (!best || i - start > best.len) best = { start, len: i - start };
        start = -1;
      }
    }
    return best && best.len >= 4 ? { bed: 12 + best.start / 2, wake: 12 + (best.start + best.len) / 2 } : null;
  }
  // Projected waking day: from this morning's wake-up (or the weekly average when
  // last night isn't logged) to tonight's bedtime, averaged over the last 7 nights.
  function wakingDay(s, byDate, today) {
    const sleep = new Set(
      (s.categories || [])
        .filter(c => c.code !== 'X' && (/sleep/i.test(c.group) || /sleep/i.test(c.name)))
        .map(c => c.code),
    );
    if (!sleep.size) return null;
    const nights = [];
    for (let n = 7; n >= 1; n--) {
      const night = nightOf(byDate, addDays(today, -n), sleep);
      if (night) nights.push(night);
    }
    if (nights.length < 2) return null;
    const mean = list => list.reduce((sum, v) => sum + v, 0) / list.length;
    const bed = mean(nights.map(n => n.bed)),
      avgWake = mean(nights.map(n => n.wake)) - 24;
    const last = nightOf(byDate, addDays(today, -1), sleep);
    const wake = last ? last.wake - 24 : avgWake;
    return { hours: Math.max(6, Math.min(22, bed - wake)), bed, wake, sleep, nights: nights.length };
  }
  // Where today starts for the Today tile and the unlogged-time note, so the two always
  // agree (audit 2026-11-14, #7): when you woke (last night's logged sleep, else the
  // average of the last week), or 8 AM when neither is known. Anything other than sleep
  // logged before that moves the start earlier. Returns a half-hour slot index.
  function dayStartSlot(s, byDate, today) {
    const sleep = new Set(
      (s.categories || [])
        .filter(c => c.code !== 'X' && (/sleep/i.test(c.group) || /sleep/i.test(c.name)))
        .map(c => c.code),
    );
    let wake = 8;
    if (sleep.size) {
      const last = nightOf(byDate, addDays(today, -1), sleep);
      const average = last ? null : wakingDay(s, byDate, today);
      if (last) wake = last.wake - 24;
      else if (average) wake = average.wake;
    }
    let from = Math.max(0, Math.min(47, Math.round(wake * 2)));
    const firstAwake = (byDate.get(today)?.slots || []).findIndex(v => v && v !== 'X' && !sleep.has(v));
    if (firstAwake >= 0 && firstAwake < from) from = firstAwake;
    return from;
  }
  const TILE_IDS = ['today', 'week', 'upcoming', 'now', 'month', 'sleep', 'streak', 'goals', 'things', 'macro'];
  const DEFAULT_TILES = ['today', 'week', 'upcoming'];
  function tileOrder(s) {
    const list = s?.preferences?.sidebarTiles;
    return Array.isArray(list) ? list.filter(id => TILE_IDS.includes(id)) : DEFAULT_TILES;
  }
  const shortDate = key =>
    new Date(`${key}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  // Settings › Sidebar lists these; the sidebar redraws as soon as they change.
  window.ChronoGlance = {
    tiles: [
      ['today', 'Today', 'Hours logged today and your top activities.', '#ffd60a'],
      ['week', 'This week', 'The week so far as one colour bar. Hover a piece to see what it is.', '#0a84ff'],
      ['upcoming', 'Upcoming', 'Your next exams, trips and pinned events.', '#ff453a'],
      ['now', 'Right now', 'What this half-hour is logged as, how long it has run, and what’s next.', '#30d158'],
      ['month', 'This month', 'The month so far as one colour bar.', '#5e5ce6'],
      ['sleep', 'Last night', 'Last night’s sleep and the week of nights before it.', '#64d2ff'],
      ['streak', 'Streak', 'Complete days in a row, with the last two weeks as dots.', '#ff9f0a'],
      ['goals', 'Goals', 'Progress on your goals for today, this week, month or year.', '#bf5af2'],
      ['things', 'Things', 'What’s left in your Things Today list. Click to open the Things panel.', '#0a84ff'],
      ['macro', 'MacroTrack', 'Calories left today and your protein, fat and carbs. Click to log food.', '#30d158'],
    ],
    defaults: DEFAULT_TILES,
    refresh: () => {
      lastGlanceMarkup = null;
      renderGlance();
    },
  };
  let lastGlanceMarkup = null;
  function dailyDial(now, day, colorOf) {
    const minute = now.getHours() * 60 + now.getMinutes(),
      ring = (color, length, start, style = '') =>
        `<circle cx="50" cy="50" r="37" pathLength="48" stroke="${esc(color)}" stroke-dasharray="${length} ${48 - length}" stroke-dashoffset="${-start}" ${style}/>`;
    const slots = (day?.slots || []).slice(0, Math.ceil(minute / 30));
    const blocks = [];
    let start = 0;
    for (let end = 1; end <= slots.length; end++) {
      if (end < slots.length && slots[end] === slots[start]) continue;
      const code = slots[start];
      if (code && code !== 'X') blocks.push(ring(colorOf(code), Math.min(end, minute / 30) - start, start));
      start = end;
    }
    const parts = new Intl.DateTimeFormat(undefined, {
      hour: 'numeric',
      minute: '2-digit',
      ...(Core.hourCycle?.() || {}),
    }).formatToParts(now);
    const period = parts.find(part => part.type === 'dayPeriod')?.value;
    const time = parts
      .filter(part => part.type !== 'dayPeriod')
      .map(part => part.value)
      .join('')
      .trim();
    return `<div class="desk-dial" role="img" aria-label="${esc(Core.clockText(minute))}, today's logged activities"><svg viewBox="0 0 100 100" aria-hidden="true"><circle class="desk-dial-track" cx="50" cy="50" r="37"/><circle class="desk-dial-ticks" cx="50" cy="50" r="45" pathLength="48"/><g fill="none" stroke-width="8" transform="rotate(-90 50 50)">${blocks.join('')}${ring('var(--now)', 0.3, minute / 30, 'stroke-width="9"')}</g><text x="50" y="${period ? 49 : 55}" text-anchor="middle">${esc(time)}</text>${period ? `<text class="desk-dial-period" x="50" y="62" text-anchor="middle">${esc(period)}</text>` : ''}</svg></div>`;
  }
  function renderGlance() {
    const el = $('#side-glance');
    const s = appState();
    if (!el || !s || !Core) return;
    const now = new Date();
    const today = Core.localDateKey(now);
    // The sidebar only needs this week and the previous seven nights. Avoid
    // cloning every historical day whenever an edit updates the save indicator.
    const start = weekStart(today, s.preferences.weekStartsOn);
    const tiles = tileOrder(s);
    const firstNeeded = [
      start,
      addDays(today, -7),
      ...(tiles.includes('month') ? [`${today.slice(0, 8)}01`] : []),
    ].sort()[0];
    const realizedDays = Core.realizedDays(
      s.days.filter(d => d.date >= firstNeeded && d.date <= today),
      now,
    );
    const byDate = new Map(realizedDays.map(d => [d.date, d]));
    const historicalByDate = new Map(s.days.map(d => [d.date, d]));
    const categories = new Map((s.categories || []).map(c => [c.code, c]));
    const elapsedToday = now.getHours() + now.getMinutes() / 60;

    // Today so far: from the day's start to the last finished half-hour, the same span the
    // unlogged-time note counts, so logged + unlogged always adds up to it.
    const dayFrom = dayStartSlot(s, byDate, today);
    const dayUpto = Math.min(47, now.getHours() * 2 + Math.floor(now.getMinutes() / 30) - 1);
    const daySpan = Math.max(0, dayUpto - dayFrom + 1);
    const spanCells = (byDate.get(today)?.slots || []).slice(dayFrom, dayFrom + daySpan);
    const spanLogged = spanCells.filter(v => v && v !== 'X');
    // Half-hours marked "Not tracked" (X) are neither logged nor unlogged.
    const spanOpen = daySpan - spanCells.filter(v => v === 'X').length;
    const spanCounts = new Map();
    for (const code of spanLogged) spanCounts.set(code, (spanCounts.get(code) || 0) + 1);
    const spanRanked = [...spanCounts.entries()].sort((a, b) => b[1] - a[1]);
    // Sleep stays in the bar but not in the activity list.
    const sleepCodes = new Set(
      (s.categories || [])
        .filter(c => c.code !== 'X' && (/sleep/i.test(c.group) || /sleep/i.test(c.name)))
        .map(c => c.code),
    );
    const awakeRanked = spanRanked.filter(([code]) => !sleepCodes.has(code));
    const row = ([code, n]) => {
      const c = categories.get(code);
      return `<div class="sg-row"><i class="swatch" style="background:${esc(c?.color || 'var(--label-3)')}"></i><span>${esc(c?.name || code)}</span><b>${hours(n / 2)}</b></div>`;
    };

    const weekDays = realizedDays.filter(d => d.date >= start && d.date <= today);
    const daysBefore = Math.round((new Date(`${today}T12:00:00`) - new Date(`${start}T12:00:00`)) / 86400000);
    const weekElapsed = daysBefore * 24 + elapsedToday;
    // Days a tag leaves out (sick, travel…) neither break a streak nor count toward it (1.2).
    // …and days a tag gives goals and streaks off (a rest day, 1.2.1).
    const excluded = Core.excludedDates ? Core.excludedDates(s, 'goals') : new Set();
    let streak = 0;
    const cursor = new Date(`${today}T12:00:00`);
    if (!(byDate.get(today) && Core.completion(byDate.get(today)).ratio === 1)) cursor.setDate(cursor.getDate() - 1);
    for (;;) {
      const key = Core.localDateKey(cursor);
      if (excluded.has(key)) {
        cursor.setDate(cursor.getDate() - 1);
        continue;
      }
      const day = key === today ? byDate.get(key) : historicalByDate.get(key);
      if (!day || Core.completion(day).ratio !== 1) break;
      streak++;
      cursor.setDate(cursor.getDate() - 1);
    }

    const dateLabel = now.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
    const nowSlot = Math.min(47, Math.floor(elapsedToday * 2));
    const topCount = Math.max(0, Math.min(10, Number(s.preferences.sidebarTodayCount ?? 5) || 0));
    const catOf = code => categories.get(code);
    const nameOf = code => catOf(code)?.name || code;
    const colorOf = code => catOf(code)?.color || 'var(--label-3)';
    const slotTime = i => clock(i / 2);
    const dial = dailyDial(now, byDate.get(today), colorOf);
    const builders = {
      today: () => `
      <button type="button" class="sg-block" data-go="tracker" title="Open the timeline">
        <div class="sg-head"><span>Today</span><span>${esc(dateLabel)}</span></div>
        ${dial}
        <div class="sg-big">${hours(spanLogged.length / 2)}<small>h logged</small></div>
        <div class="sg-sub" title="Today counts from ${clock(dayFrom / 2)}: when you woke, going by your logged sleep, or 8 AM. Sleep before then isn’t included.">${spanOpen ? `${Math.round((spanLogged.length / spanOpen) * 100)}% of the ${hours(spanOpen / 2)} h since ${clock(dayFrom / 2)}` : daySpan ? 'Not tracked so far today' : `Your day starts at ${clock(dayFrom / 2)}`}</div>
        ${topCount === 0 ? '' : awakeRanked.length ? `<div class="sg-rows">${awakeRanked.slice(0, topCount).map(row).join('')}</div>` : `<div class="sg-empty">${spanRanked.length ? 'Only sleep logged so far today.' : 'Nothing logged yet today.'}</div>`}
      </button>`,
      // The week (or month) so far as one bar: each activity's share of the time
      // that has passed, untracked time left clear. Hovering a piece names it.
      week: () =>
        stackTile({
          title: 'This week',
          right: `${shortDate(start)} – ${shortDate(addDays(start, 6))}`,
          go: 'dashboard',
          goTitle: 'Open Overview',
          days: weekDays,
          elapsed: weekElapsed,
        }),
      month: () => {
        const first = `${today.slice(0, 8)}01`;
        const days = realizedDays.filter(d => d.date >= first && d.date <= today);
        const elapsed = (Number(today.slice(8)) - 1) * 24 + elapsedToday;
        return stackTile({
          title: 'This month',
          right: now.toLocaleDateString(undefined, { month: 'long' }),
          go: 'monthly',
          goTitle: 'Open Month',
          days,
          elapsed,
        });
      },
      upcoming: () => (typeof eventsGlanceHTML === 'function' ? eventsGlanceHTML() : ''),
      now: () => {
        const raw = historicalByDate.get(today)?.slots || [];
        const at = raw[nowSlot];
        const current = at && at !== 'X' ? at : null;
        let from = nowSlot;
        if (current) while (from > 0 && raw[from - 1] === current) from--;
        let last = -1;
        if (!current)
          for (let i = nowSlot - 1; i >= 0; i--)
            if (raw[i] && raw[i] !== 'X') {
              last = i;
              break;
            }
        let next = null;
        for (let i = nowSlot + 1; i < 48; i++)
          if (raw[i] && raw[i] !== 'X' && raw[i] !== current) {
            next = i;
            break;
          }
        const nowLabel = now.toLocaleTimeString(undefined, {
          hour: 'numeric',
          minute: '2-digit',
          ...(window.TimeTrackerCore?.hourCycle?.() || {}),
        });
        const runHours = current ? elapsedToday - from / 2 : 0;
        return `
      <button type="button" class="sg-block sg-now" data-go="tracker" title="Open the timeline">
        <div class="sg-head"><span>Right now</span><span>${esc(nowLabel)}</span></div>
        ${
          current
            ? `<div class="sg-now-act"><i class="swatch" style="background:${esc(colorOf(current))}"></i><span>${esc(nameOf(current))}</span></div><div class="sg-sub">Since ${slotTime(from)} · ${hours(runHours)} h so far</div>`
            : `<div class="sg-now-act is-empty"><span>Nothing logged yet</span></div><div class="sg-sub">${last >= 0 ? `Last: ${esc(nameOf(raw[last]))}, until ${slotTime(last + 1)}` : 'Select this half-hour to log it.'}</div>`
        }
        ${next != null ? `<div class="sg-next"><span>Up next</span><i class="swatch" style="background:${esc(colorOf(raw[next]))}"></i><b>${esc(nameOf(raw[next]))}</b><em>${slotTime(next)}</em></div>` : ''}
      </button>`;
      },
      sleep: () => {
        const sleep = sleepCodes;
        const nights = [];
        for (let n = 7; n >= 1; n--) {
          const date = addDays(today, -n);
          const map = date >= firstNeeded ? byDate : historicalByDate;
          const night = sleep.size ? nightOf(map, date, sleep) : null;
          nights.push({ date, night });
        }
        const lastIndex = nights.map(x => !!x.night).lastIndexOf(true),
          last = lastIndex >= 0 ? nights[lastIndex].night : null;
        const lastName =
          lastIndex === 6 || lastIndex < 0
            ? 'Last night'
            : `${new Date(`${nights[lastIndex].date}T12:00:00`).toLocaleDateString(undefined, { weekday: 'long' })} night`;
        const logged = nights.filter(x => x.night);
        const avg = logged.length ? logged.reduce((t, x) => t + x.night.wake - x.night.bed, 0) / logged.length : 0;
        const bars = nights
          .map(({ date, night }, i) => {
            const h = night ? night.wake - night.bed : 0;
            const day = new Date(`${date}T12:00:00`).toLocaleDateString(undefined, { weekday: 'short' });
            return `<i class="${i === lastIndex ? 'last' : ''}${night ? '' : ' none'}" style="--h:${Math.min(1, h / 10)}" data-seg="${esc(night ? `${day} night · ${hours(h)} h, ${clock(night.bed)} – ${clock(night.wake)}` : `${day} night · not logged`)}"></i>`;
          })
          .join('');
        return `
      <button type="button" class="sg-block sg-sleep" data-go="analysis" title="Open Insights">
        <div class="sg-head"><span>${lastName}</span><span>${last ? `${clock(last.bed)} – ${clock(last.wake)}` : ''}</span></div>
        <div class="sg-big">${last ? hours(last.wake - last.bed) : '–'}<small>h asleep</small></div>
        <div class="sg-nights" aria-hidden="true">${bars}</div>
        <div class="sg-sub">${logged.length ? `${hours(avg)} h average over ${logged.length} night${logged.length === 1 ? '' : 's'}` : sleep.size ? 'No sleep logged this week.' : 'Add an activity with “sleep” in its name.'}</div>
      </button>`;
      },
      streak: () => {
        const dots = [];
        for (let n = 13; n >= 0; n--) {
          const date = addDays(today, -n),
            day = date === today ? byDate.get(date) : historicalByDate.get(date);
          const ratio = day ? Core.completion(day).ratio : 0;
          const label = new Date(`${date}T12:00:00`).toLocaleDateString(undefined, {
            weekday: 'short',
            month: 'short',
            day: 'numeric',
          });
          dots.push(
            `<i class="${ratio === 1 ? 'full' : ratio > 0 ? 'part' : ''}${date === today ? ' today' : ''}" data-seg="${esc(`${label} · ${ratio === 1 ? 'complete' : `${Math.round(ratio * 100)}% logged`}`)}"></i>`,
          );
        }
        let best = 0,
          run = 0;
        for (let n = 60; n >= 0; n--) {
          const date = addDays(today, -n),
            day = date === today ? byDate.get(date) : historicalByDate.get(date);
          if (excluded.has(date)) continue;
          run = day && Core.completion(day).ratio === 1 ? run + 1 : 0;
          best = Math.max(best, run);
        }
        // Badges for streak lengths ever reached, and the next one to aim for.
        const MILESTONES = [3, 7, 14, 30, 60, 100, 365];
        let ever = 0,
          r2 = 0,
          prevDate = null;
        for (const d of [...(state.days || [])].sort((x, y) => (x.date < y.date ? -1 : 1))) {
          if (d.date > today) break;
          if (excluded.has(d.date)) continue;
          const ok = Core.completion(d).ratio === 1;
          let after = prevDate && addDays(prevDate, 1);
          while (after && excluded.has(after)) after = addDays(after, 1);
          r2 = ok ? (prevDate && after === d.date ? r2 + 1 : 1) : 0;
          prevDate = ok ? d.date : null;
          ever = Math.max(ever, r2);
        }
        ever = Math.max(ever, best, streak);
        const earned = MILESTONES.filter(m => ever >= m),
          next = MILESTONES.find(m => streak < m);
        const badges = earned.length
          ? `<div class="sg-badges">${earned.map(m => `<span class="sg-badge${streak >= m ? ' live' : ''}" title="${m}-day streak ${streak >= m ? '(now)' : 'reached'}">${m}</span>`).join('')}</div>`
          : '';
        return `
      <button type="button" class="sg-block sg-streak" data-go="monthly" title="Open Month">
        <div class="sg-head"><span>Streak</span><span>${best > streak ? `best ${best}` : ''}</span></div>
        <div class="sg-big">${streak}<small>day${streak === 1 ? '' : 's'} in a row</small></div>
        <div class="sg-dots" aria-hidden="true">${dots.join('')}</div>
        ${badges}<div class="sg-sub">${streak ? (next ? `${next - streak} more for the ${next}-day badge.` : 'Fill in today to keep it going.') : 'Fill in every half-hour of a day to start one.'}</div>
      </button>`;
      },
      // From the Things panel (things-panel.js keeps window.ChronoThings current).
      things: () => {
        const T = window.ChronoThings,
          v = T?.view;
        if (!v || !T.status?.connected)
          return `
      <button type="button" class="sg-block sg-things" data-things title="Open the Things panel">
        <div class="sg-head"><span>Things</span><span></span></div>
        <div class="sg-empty">Open the Things panel to connect your account.</div>
      </button>`;
        const all = [...v.day, ...v.evening],
          left = all.filter(i => !i.done);
        const due = i => i.deadline && i.deadline <= v.today;
        const rows = left
          .slice(0, 4)
          .map(
            i =>
              `<div class="sg-row sg-todo"><i class="sg-box"></i><span>${esc(i.title)}</span>${due(i) ? '<b class="now">Due</b>' : '<b></b>'}</div>`,
          )
          .join('');
        return `
      <button type="button" class="sg-block sg-things" data-things title="Open the Things panel">
        <div class="sg-head"><span>Things</span><span>${all.length ? `${all.length - left.length} of ${all.length} done` : 'Today'}</span></div>
        <div class="sg-big">${left.length}<small>to-do${left.length === 1 ? '' : 's'} left today</small></div>
        ${all.length ? `<div class="sg-bar"><i style="width:${((all.length - left.length) / all.length) * 100}%;background:var(--t-blue)"></i></div>` : ''}
        ${rows ? `<div class="sg-rows">${rows}</div>` : `<div class="sg-empty">${all.length ? 'All done for today.' : 'Nothing in Today.'}</div>`}
        ${left.length > 4 ? `<div class="sg-sub">and ${left.length - 4} more</div>` : ''}
      </button>`;
      },
      // From the MacroTrack panel (macrotrack-panel.js keeps window.ChronoMacro current).
      macro: () => {
        const M = window.ChronoMacro;
        if (!M || !M.found)
          return `
      <button type="button" class="sg-block sg-macro" data-macro title="Open the MacroTrack panel">
        <div class="sg-head"><span>MacroTrack</span><span></span></div>
        <div class="sg-empty">${M?.error ? esc(M.error) : 'Open MacroTrack once to set it up.'}</div>
      </button>`;
        const t = M.totals,
          tg = M.targets,
          left = tg ? Math.round(tg.kcal - t.kcal) : null;
        const bar = (k, label, col) => {
          const f = tg?.[k] ? Math.min(1, t[k] / tg[k]) : 0;
          return `<div class="sg-goal"><div class="sg-goal-top"><span>${label}</span><b>${Math.round(t[k])}${tg ? ` / ${Math.round(tg[k])}` : ''}${k === 'kcal' ? '' : ' g'}</b></div><div class="sg-bar"><i style="width:${f * 100}%;background:${col}"></i></div></div>`;
        };
        return `
      <button type="button" class="sg-block sg-macro" data-macro title="Open the MacroTrack panel">
        <div class="sg-head"><span>MacroTrack</span><span>${M.entries ? `${M.entries} logged` : 'Today'}</span></div>
        <div class="sg-big">${left == null ? Math.round(t.kcal) : Math.abs(left).toLocaleString()}<small>${left == null ? 'kcal eaten' : left >= 0 ? 'kcal left' : 'kcal over'}</small></div>
        ${bar('p', 'Protein', 'var(--mt-pro)')}${bar('f', 'Fat', 'var(--mt-fat)')}${bar('c', 'Carbs', 'var(--mt-carb)')}
      </button>`;
      },
      goals: () => {
        const goalHours = g => Number(g.hours ?? g.weeklyHours) || 0;
        const targets = (s.goals?.groupTargets || []).filter(g => goalHours(g) > 0);
        const actGoals = (s.goals?.activityTargets || []).filter(g => g.hours > 0 && categories.get(g.code));
        // Each goal counts its own period so far: today, this week, month or year (1.2). Days
        // a tag leaves out count for nothing and take their share off the target.
        const spans = new Map();
        const span = period => {
          if (spans.has(period)) return spans.get(period);
          const y = Number(today.slice(0, 4)),
            m = Number(today.slice(5, 7));
          const [from, to] =
            period === 'day'
              ? [today, today]
              : period === 'month'
                ? [`${today.slice(0, 8)}01`, Core.localDateKey(new Date(y, m, 0, 12))]
                : period === 'year'
                  ? [`${y}-01-01`, `${y}-12-31`]
                  : [start, addDays(start, 6)];
          const length = Math.round((new Date(`${to}T12:00:00`) - new Date(`${from}T12:00:00`)) / 86400000) + 1;
          const days =
            from >= firstNeeded
              ? realizedDays.filter(d => d.date >= from && d.date <= today)
              : Core.realizedDays(
                  s.days.filter(d => d.date >= from && d.date <= today),
                  now,
                );
          // By date: a tag repeating on a weekday covers days with no row yet.
          const left = Array.from({ length }, (_, i) => addDays(from, i)).filter(date => excluded.has(date)).length;
          const codes = days.filter(d => !excluded.has(d.date)).flatMap(d => loggedSlots(d));
          const byGroup = new Map();
          for (const code of codes) {
            const g = catOf(code)?.group;
            if (g) byGroup.set(g, (byGroup.get(g) || 0) + 0.5);
          }
          const out = { codes, byGroup, share: Math.max(0, (length - left) / length) };
          spans.set(period, out);
          return out;
        };
        const when = { day: ' today', week: '', month: ' this month', year: ' this year' };
        const groupGot = g => span(g.period || 'week').byGroup.get(g.group) || 0,
          groupTarget = g => goalHours(g) * span(g.period || 'week').share;
        const colorOfGroup = g =>
          (typeof groupColor === 'function' ? groupColor(g) : null) ||
          (s.categories || []).find(c => c.group === g && c.active && c.code !== 'X')?.color ||
          'var(--t-blue)';
        const rows = targets
          .slice(0, 4)
          .map(g => {
            const got = groupGot(g),
              target = groupTarget(g),
              f = target ? Math.min(1, got / target) : 1;
            return `<div class="sg-goal${f >= 1 ? ' done' : ''}"><div class="sg-goal-top"><span>${esc(g.group)}${when[g.period || 'week']}</span><b>${hours(got)} / ${hours(target)} h</b></div><div class="sg-bar"><i style="width:${f * 100}%;background:${esc(colorOfGroup(g.group))}"></i></div></div>`;
          })
          .join('');
        const actRows = actGoals
          .slice(0, 4)
          .map(g => {
            const spec = Core.goalSpec(g),
              { codes, share } = span(spec.period),
              got = codes.filter(c => c === g.code).length / 2,
              target = spec.hours * share,
              f = target ? Math.min(1, got / target) : 1;
            return `<div class="sg-goal${f >= 1 ? ' done' : ''}"><div class="sg-goal-top"><span>${esc(nameOf(g.code))}${when[Core.goalSpec(g).period]}</span><b>${hours(got)} / ${hours(target)} h</b></div><div class="sg-bar"><i style="width:${f * 100}%;background:${esc(colorOf(g.code))}"></i></div></div>`;
          })
          .join('');
        return `
      <button type="button" class="sg-block sg-goals" data-go="dashboard" title="Open Overview">
        <div class="sg-head"><span>Goals</span><span>${targets.length ? `${targets.filter(g => groupGot(g) >= groupTarget(g)).length} of ${targets.length} met` : ''}</span></div>
        ${rows + actRows || '<div class="sg-empty">Set goals in Settings › Goals.</div>'}
      </button>`;
      },
    };
    function stackTile({ title, right, go, goTitle, days, elapsed }) {
      const counts = new Map();
      for (const d of days) for (const code of loggedSlots(d)) counts.set(code, (counts.get(code) || 0) + 1);
      const ranked = [...counts.entries()].sort((x, y) => y[1] - x[1]);
      const logged = ranked.reduce((t, [, n]) => t + n, 0) / 2;
      const total = Math.max(elapsed, logged, 0.5);
      const pct = h => `${Math.round((h / total) * 100)}%`;
      const pieces = ranked
        .map(
          ([code, n]) =>
            `<i style="flex:${n};background:${esc(colorOf(code))}" data-seg="${esc(nameOf(code))}" data-val="${hours(n / 2)} h · ${pct(n / 2)}" data-color="${esc(colorOf(code))}"></i>`,
        )
        .join('');
      const gap = Math.max(0, elapsed - logged);
      const rest =
        gap > 0
          ? `<i class="sg-gap" style="flex:${gap * 2}" data-seg="Not logged" data-val="${hours(gap)} h · ${pct(gap)}"></i>`
          : '';
      return `
      <button type="button" class="sg-block sg-span" data-go="${go}" title="${goTitle}">
        <div class="sg-head"><span>${title}</span><span>${esc(right)}</span></div>
        <div class="sg-big">${hours(logged)}<small>h logged</small></div>
        <div class="sg-stack sg-hover">${pieces}${rest}</div>
        <div class="sg-sub" data-idle="">${elapsed > 0 ? `${Math.round(Math.min(1, logged / elapsed) * 100)}% of the ${hours(elapsed)} h so far` : 'Just started'}</div>
      </button>`;
    }
    // Unlogged-time nudge above the tiles (Settings › General › Reminders).
    let nudge = '';
    if (s.preferences.gapNudge !== false && typeof unloggedRunsToday === 'function') {
      const runs = unloggedRunsToday(dayFrom);
      const slots = runs.reduce((n, r) => n + r.to - r.from + 1, 0);
      let dismissed = '';
      try {
        dismissed = sessionStorage.getItem('chrono.nudge') || '';
      } catch {}
      if (slots >= 3 && dismissed !== `${today}:${slots}`)
        nudge = `<div class="sg-nudge" data-nudge-key="${today}:${slots}" data-nudge-from="${dayFrom}"><span title="Since ${clock(dayFrom / 2)}, the start of your day in the Today tile"><b>${hours(slots / 2)} h</b> unlogged today</span><button type="button" data-nudge="fill" title="Select the latest unlogged time and choose an activity">Fill</button><button type="button" class="x" data-nudge="x" aria-label="Dismiss">×</button></div>`;
    }
    // Each tile sits in a wrapper that can be dragged to reorder (saved to sidebarTiles).
    const markup =
      nudge +
      tiles
        .map(id => {
          const html = builders[id]?.() || '';
          return html.trim() ? `<div class="sg-tile" data-tile="${id}" draggable="true">${html}</div>` : '';
        })
        .join('');
    if (markup !== lastGlanceMarkup) {
      el.innerHTML = markup;
      lastGlanceMarkup = markup;
      window.dispatchEvent(new Event('chrono:glance'));
    }
  }
  // Hovering a piece of a bar (or a night, or a day dot) shows what it is in the
  // tile's bottom line; leaving puts the usual line back.
  const glance = $('#side-glance');
  function readout(piece) {
    const block = piece?.closest('.sg-block'),
      sub = block?.querySelector('.sg-sub');
    if (!sub) return;
    if (!block.classList.contains('is-reading')) sub.dataset.idle = sub.innerHTML;
    block.classList.add('is-reading');
    block.querySelectorAll('[data-seg].on').forEach(el => el.classList.remove('on'));
    piece.classList.add('on');
    sub.innerHTML = `<span class="sg-read">${piece.dataset.color ? `<i class="swatch" style="background:${esc(piece.dataset.color)}"></i>` : ''}<span>${esc(piece.dataset.seg)}</span>${piece.dataset.val ? `<b>${esc(piece.dataset.val)}</b>` : ''}</span>`;
  }
  function endReadout(block) {
    if (!block?.classList.contains('is-reading')) return;
    block.classList.remove('is-reading');
    block.querySelectorAll('[data-seg].on').forEach(el => el.classList.remove('on'));
    const sub = block.querySelector('.sg-sub');
    if (sub && sub.dataset.idle != null) sub.innerHTML = sub.dataset.idle;
  }
  glance.addEventListener('mouseover', event => {
    const piece = event.target.closest('[data-seg]');
    if (piece) readout(piece);
    else endReadout(event.target.closest('.sg-block'));
  });
  glance.addEventListener('mouseout', event => {
    const block = event.target.closest('.sg-block');
    if (block && !block.contains(event.relatedTarget)) endReadout(block);
  });
  // Drag a tile to move it; the order is saved like Settings › Sidebar's arrows.
  let dragTile = null;
  glance.addEventListener('dragstart', event => {
    const tile = event.target.closest?.('.sg-tile');
    if (!tile) return;
    dragTile = tile.dataset.tile;
    tile.classList.add('dragging');
    event.dataTransfer.effectAllowed = 'move';
    try {
      event.dataTransfer.setData('text/plain', dragTile);
    } catch {}
  });
  glance.addEventListener('dragover', event => {
    const over = event.target.closest?.('.sg-tile');
    if (!dragTile || !over) return;
    event.preventDefault();
    const r = over.getBoundingClientRect(),
      after = event.clientY > r.top + r.height / 2;
    glance
      .querySelectorAll('.drop-before, .drop-after')
      .forEach(el => el.classList.remove('drop-before', 'drop-after'));
    if (over.dataset.tile !== dragTile) over.classList.add(after ? 'drop-after' : 'drop-before');
  });
  const endDrag = () => {
    glance
      .querySelectorAll('.dragging, .drop-before, .drop-after')
      .forEach(el => el.classList.remove('dragging', 'drop-before', 'drop-after'));
    dragTile = null;
  };
  glance.addEventListener('drop', event => {
    const over = event.target.closest?.('.sg-tile');
    if (!dragTile || !over || over.dataset.tile === dragTile) {
      endDrag();
      return;
    }
    event.preventDefault();
    const after = over.classList.contains('drop-after'),
      order = tileOrder(appState()).filter(id => id !== dragTile);
    order.splice(order.indexOf(over.dataset.tile) + (after ? 1 : 0), 0, dragTile);
    endDrag();
    if (typeof setPreference === 'function') setPreference('sidebarTiles', order);
    window.ChronoGlance.refresh();
  });
  glance.addEventListener('dragend', endDrag);
  window.addEventListener('chrono:things', () => {
    if (tileOrder(appState()).includes('things')) window.ChronoGlance.refresh();
  });
  window.addEventListener('chrono:macro', () => {
    if (tileOrder(appState()).includes('macro')) window.ChronoGlance.refresh();
  });
  $('#side-glance').addEventListener('click', event => {
    const nudgeBtn = event.target.closest('[data-nudge]');
    if (nudgeBtn) {
      const box = nudgeBtn.closest('.sg-nudge');
      if (nudgeBtn.dataset.nudge === 'x') {
        try {
          sessionStorage.setItem('chrono.nudge', box.dataset.nudgeKey);
        } catch {}
        box.remove();
        return;
      }
      const run = unloggedRunsToday(Number(box.dataset.nudgeFrom) || 0).at(-1);
      if (run) selectSlots(Core.localDateKey(new Date()), run.from, run.to, { pick: true });
      return;
    }
    if (event.target.closest('[data-things]')) {
      window.ChronoThings?.open?.() ?? document.getElementById('toggle-things')?.click();
      return;
    }
    if (event.target.closest('[data-macro]')) {
      window.ChronoMacro?.open?.() ?? document.getElementById('toggle-macro')?.click();
      return;
    }
    const target = event.target.closest('[data-go]');
    if (target && typeof switchView === 'function') switchView(target.dataset.go);
  });

  /* ---- right-click menu on a sidebar tile ---- */
  // Open, tile-specific options, move up / down, hide, and Sidebar settings.
  const TILE_OPEN = {
    today: 'Open Timeline',
    week: 'Open Overview',
    month: 'Open Overview',
    upcoming: 'Open Upcoming',
    now: 'Open Timeline',
    sleep: 'Open Timeline',
    streak: 'Open Timeline',
    goals: 'Open Overview',
    things: 'Open Things',
    macro: 'Open MacroTrack',
  };
  const tileCheck =
    '<svg class="mi-check" viewBox="0 0 14 14" aria-hidden="true"><path d="m3 7.4 2.6 2.6L11 4.4"/></svg>';
  let tileMenu = null;
  function closeTileMenu() {
    tileMenu?.remove();
    tileMenu = null;
  }
  function setTilePref(key, value) {
    const st = appState();
    if (!st) return;
    if (typeof setPreference === 'function') setPreference(key, value);
    else st.preferences[key] = value;
    window.ChronoGlance.refresh();
  }
  function tileMenuItems(id, tile) {
    const st = appState(),
      p = st?.preferences || {},
      order = tileOrder(st),
      at = order.indexOf(id);
    const items = [{ label: TILE_OPEN[id] || 'Open', run: () => tile.querySelector('.sg-block')?.click() }];
    const radio = (label, key, current, options) => {
      items.push({ heading: label });
      for (const [value, text] of options)
        items.push({ label: text, checked: current === value, run: () => setTilePref(key, value) });
    };
    if (id === 'today' || id === 'now') {
      items.push({ label: 'Quick Log…', shortcut: 'Ctrl+Alt+L', run: () => window.ChronoQuickLog?.open() });
      if (id === 'today') {
        items.push('sep');
        radio('Top activities', 'sidebarTodayCount', p.sidebarTodayCount ?? 5, [
          [0, 'Bar only'],
          [3, '3'],
          [5, '5'],
          [8, '8'],
        ]);
      }
    }
    if (id === 'upcoming') {
      items.push({ label: 'New Event…', run: () => typeof openEventEditor === 'function' && openEventEditor() });
      items.push('sep');
      radio('Count down in', 'eventCountdownUnit', p.eventCountdownUnit || 'auto', [
        ['auto', 'Auto'],
        ['days', 'Days'],
        ['weeks', 'Weeks'],
        ['months', 'Months'],
      ]);
      items.push('sep');
      radio('Events to show', 'sidebarEventCount', p.sidebarEventCount ?? 3, [
        [1, '1'],
        [3, '3'],
        [5, '5'],
        [8, '8'],
      ]);
    }
    if (id === 'week' || id === 'month')
      items.push({ label: 'Open Insights', run: () => typeof switchView === 'function' && switchView('analysis') });
    items.push('sep');
    const move = delta => {
      const next = [...order];
      next.splice(at, 1);
      next.splice(at + delta, 0, id);
      setTilePref('sidebarTiles', next);
    };
    items.push({ label: 'Move Up', disabled: at <= 0, run: () => move(-1) });
    items.push({ label: 'Move Down', disabled: at < 0 || at >= order.length - 1, run: () => move(1) });
    items.push({
      label: 'Hide Tile',
      run: () => {
        setTilePref(
          'sidebarTiles',
          order.filter(x => x !== id),
        );
        if (typeof toast === 'function') toast('Tile hidden. Turn it back on in Settings › Sidebar.');
      },
    });
    items.push('sep');
    items.push({
      label: 'Sidebar Settings…',
      run: () => typeof openSettings === 'function' && openSettings('sidebar'),
    });
    return items;
  }
  function openTileMenu(tile, x, y) {
    closeTileMenu();
    const id = tile.dataset.tile,
      items = tileMenuItems(id, tile),
      key = spec => (typeof shortcutLabel === 'function' ? shortcutLabel(spec) : spec);
    tileMenu = document.createElement('div');
    tileMenu.className = 'menu-pop tile-menu';
    tileMenu.setAttribute('role', 'menu');
    tileMenu.setAttribute(
      'aria-label',
      `${(window.ChronoGlance.tiles.find(t => t[0] === id) || [null, 'Tile'])[1]} tile`,
    );
    tileMenu.innerHTML = items
      .map((item, i) =>
        item === 'sep'
          ? '<div class="menu-sep" role="separator"></div>'
          : item.heading
            ? `<div class="menu-heading">${esc(item.heading)}</div>`
            : `<button type="button" role="${item.checked === undefined ? 'menuitem' : 'menuitemradio'}" class="menu-item${item.checked ? ' checked' : ''}" data-i="${i}" ${item.checked === undefined ? '' : `aria-checked="${item.checked}"`} ${item.disabled ? 'disabled' : ''}>${tileCheck}<span>${esc(item.label)}</span>${item.shortcut ? `<kbd>${esc(key(item.shortcut))}</kbd>` : '<span></span>'}</button>`,
      )
      .join('');
    tileMenu._items = items;
    document.body.appendChild(tileMenu);
    const w = tileMenu.offsetWidth,
      h = tileMenu.offsetHeight;
    tileMenu.style.left = `${Math.max(6, Math.min(x, innerWidth - w - 6))}px`;
    tileMenu.style.top = `${Math.max(6, Math.min(y, innerHeight - h - 6))}px`;
    tileMenu.querySelector('.menu-item:not(:disabled)')?.focus();
  }
  $('#side-glance').addEventListener('contextmenu', event => {
    const tile = event.target.closest('.sg-tile');
    if (!tile) return;
    event.preventDefault();
    openTileMenu(tile, event.clientX, event.clientY);
  });
  $('#side-glance').addEventListener('keydown', event => {
    const tile = event.target.closest?.('.sg-tile');
    if (tile && (event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey))) {
      event.preventDefault();
      const r = tile.getBoundingClientRect();
      openTileMenu(tile, r.left + 16, r.top + 24);
    }
  });
  document.addEventListener(
    'mousedown',
    event => {
      if (tileMenu && !event.target.closest('.tile-menu')) closeTileMenu();
    },
    true,
  );
  document.addEventListener('click', event => {
    const button = event.target.closest('.tile-menu .menu-item');
    if (!button || button.disabled) return;
    const item = tileMenu?._items[Number(button.dataset.i)];
    closeTileMenu();
    item?.run?.();
  });
  document.addEventListener(
    'keydown',
    event => {
      if (!tileMenu) return;
      const list = [...tileMenu.querySelectorAll('.menu-item:not(:disabled)')],
        at = list.indexOf(document.activeElement);
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        closeTileMenu();
      } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        list[(at + (event.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length]?.focus();
      }
    },
    true,
  );
  window.addEventListener('blur', closeTileMenu);
  window.addEventListener('resize', closeTileMenu);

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
      if (!line) {
        line = document.createElement('i');
        line.className = 'now-line';
        line.setAttribute('aria-hidden', 'true');
        row.appendChild(line);
      }
      line.style.left = left;
    }
    if (head) {
      let pill = head.querySelector('.now-pill');
      if (!row) {
        pill?.remove();
        return;
      }
      if (!pill) {
        pill = document.createElement('span');
        pill.className = 'now-pill';
        pill.setAttribute('aria-hidden', 'true');
        head.appendChild(pill);
      }
      pill.style.left = left;
      pill.textContent = now
        .toLocaleTimeString(undefined, {
          hour: 'numeric',
          minute: '2-digit',
          ...(window.TimeTrackerCore?.hourCycle?.() || {}),
        })
        .replace(/\s?([AP])M$/i, (_, p) => p.toLowerCase());
      // An hour label the pill would cover (e.g. "Noon" around midday) steps aside.
      const box = pill.getBoundingClientRect();
      for (const label of head.querySelectorAll('.time-head.labeled span')) {
        const r = label.getBoundingClientRect();
        label.classList.toggle('under-now', r.width > 0 && r.right > box.left - 4 && r.left < box.right + 4);
      }
    }
  }
  function watchGrid() {
    gridObserver?.disconnect();
    const body = $('.grid-body');
    if (!body) return;
    // Edits repaint rows; put the marker back if a repaint removed it.
    gridObserver = new MutationObserver(() => {
      const row = $('.grid-row.today');
      if (row && !row.querySelector('.now-line')) requestAnimationFrame(placeNow);
    });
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
     in preferences.sidebarOrder; Ctrl+1…8 stay tied to their pages. */
  const nav = $('.side-nav');
  const headerNav = $('.tb-center');
  const settingsButton = $('.settings-button');
  const settingsHome = $('.side-foot');
  const saveState = $('#save-state');
  // Open Desk: pages that don't fit in the title bar are in this menu (I-11).
  const more = document.createElement('button');
  more.type = 'button';
  more.id = 'nav-more';
  more.className = 'nav-more';
  more.textContent = 'More';
  more.setAttribute('aria-haspopup', 'menu');
  more.setAttribute('aria-expanded', 'false');
  function placeNavigation() {
    closeMore();
    // The save state comes along: without a sidebar it said nothing at all (I-09).
    if (window.ChronoDesk.layout === '31') headerNav.append(nav, more, settingsButton, saveState);
    else {
      more.remove();
      $('#side-glance').before(nav);
      settingsHome.prepend(settingsButton);
      settingsHome.append(saveState);
    }
    fitNavigation();
  }
  function fitNavigation() {
    const pages = [...nav.querySelectorAll('.nav-button')];
    for (const page of pages) page.classList.remove('in-more');
    more.hidden = true;
    if (window.ChronoDesk.layout !== '31') return;
    const fits = () => nav.scrollWidth <= nav.clientWidth + 1;
    if (fits()) return;
    more.hidden = false;
    // From the end, but never the page that's open.
    for (const page of pages.reverse()) {
      if (fits()) break;
      if (!page.hidden && !page.classList.contains('active')) page.classList.add('in-more');
    }
  }
  let morePop = null;
  function closeMore(focus = false) {
    if (!morePop) return;
    morePop.remove();
    morePop = null;
    more.setAttribute('aria-expanded', 'false');
    if (focus) more.focus();
  }
  more.addEventListener('click', () => {
    if (morePop) return closeMore();
    morePop = document.createElement('div');
    morePop.className = 'menu-pop';
    morePop.dataset.deskMenu = '';
    morePop.setAttribute('role', 'menu');
    morePop.setAttribute('aria-label', 'More pages');
    for (const page of nav.querySelectorAll('.nav-button.in-more')) {
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'menu-item';
      item.setAttribute('role', 'menuitem');
      item.innerHTML = `<span></span><span>${esc(page.querySelector('.nav-label')?.textContent || page.title)}</span><span></span>`;
      item.addEventListener('click', () => {
        closeMore();
        page.click();
      });
      morePop.append(item);
    }
    document.body.append(morePop);
    const at = more.getBoundingClientRect();
    morePop.style.left = `${Math.max(6, Math.min(at.left, innerWidth - morePop.offsetWidth - 6))}px`;
    morePop.style.top = `${at.bottom + 4}px`;
    more.setAttribute('aria-expanded', 'true');
    morePop.querySelector('.menu-item')?.focus();
  });
  document.addEventListener(
    'keydown',
    event => {
      if (!morePop || !['Escape', 'Tab', 'ArrowDown', 'ArrowUp'].includes(event.key)) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.key === 'Escape' || event.key === 'Tab') return closeMore(true);
      const items = [...morePop.children],
        step = event.key === 'ArrowDown' ? 1 : -1;
      items[(items.indexOf(document.activeElement) + step + items.length) % items.length]?.focus();
    },
    true,
  );
  document.addEventListener(
    'pointerdown',
    event => {
      if (morePop && !morePop.contains(event.target) && event.target !== more) closeMore();
    },
    true,
  );
  placeNavigation();
  new ResizeObserver(fitNavigation).observe(headerNav);
  window.addEventListener('chrono:notices', fitNavigation);
  window.addEventListener('chrono:desk-layout', placeNavigation);
  const tokenOf = el => (el.matches('.nav-button') ? el.dataset.view : `label:${el.textContent.trim()}`);
  const movable = () => [...nav.children].filter(el => el.matches('.nav-button, .side-label'));
  // Hidden pages and labels have no box, so drag geometry uses only what is on screen.
  const visibleMovable = () => movable().filter(el => !el.hidden && el.offsetHeight > 0);
  function applyOrder() {
    const order = appState()?.preferences?.sidebarOrder;
    if (!Array.isArray(order) || !order.length) return;
    const items = movable();
    const rank = el => {
      const i = order.indexOf(tokenOf(el));
      return i < 0 ? order.length + items.indexOf(el) : i;
    };
    const sorted = [...items].sort((a, b) => rank(a) - rank(b));
    if (sorted.every((el, i) => el === items[i])) return;
    sorted.forEach(el => nav.appendChild(el));
    moveSelection();
  }
  function saveOrder() {
    if (typeof setPreference === 'function') setPreference('sidebarOrder', movable().map(tokenOf));
    if (typeof applyHiddenPages === 'function') applyHiddenPages();
    moveSelection();
  }

  let reorder = null;
  const SETTLE = 'transform .22s cubic-bezier(.3, .7, .2, 1)';
  nav.addEventListener('pointerdown', event => {
    const button = event.target.closest('.nav-button');
    if (!button || event.button !== 0 || reorder || window.ChronoDesk.layout === '31') return;
    reorder = { button, startY: event.clientY, pointerId: event.pointerId, started: false };
  });
  function beginReorder() {
    const items = visibleMovable();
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
    if (!reorder.started) {
      if (Math.abs(dy) < 4) return;
      beginReorder();
    }
    const items = reorder.items,
      me = items[reorder.from];
    const minDy = items[0].top - me.top,
      maxDy = items.at(-1).top + items.at(-1).height - me.top - me.height;
    const clamped = Math.max(minDy - 6, Math.min(maxDy + 6, dy));
    reorder.button.style.transform = `translateY(${clamped}px) scale(1.03)`;
    const center = me.top + clamped + me.height / 2;
    let to = 0;
    items.forEach((item, i) => {
      if (i !== reorder.from && center > item.top + item.height / 2) to = i < reorder.from ? i + 1 : i;
    });
    if (center < items[0].top + items[0].height / 2) to = 0;
    // Pages always sit under a section label, never above the first one.
    const floor = items[0].el.matches('.side-label') && reorder.from !== 0 ? 1 : 0;
    reorder.to = Math.max(floor, Math.min(items.length - 1, to));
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
    const items = state.items,
      me = items[state.from];
    const to = commit ? state.to : state.from;
    // Glide the lifted page into its slot, then commit the DOM order.
    let target = 0;
    if (to > state.from) target = items[to].top + items[to].height - me.top - me.height;
    else if (to < state.from) target = items[to].top - me.top;
    state.button.style.transition = SETTLE;
    state.button.style.transform = `translateY(${target}px)`;
    if (!commit)
      items.forEach(item => {
        if (item.el !== state.button) item.el.style.transform = '';
      });
    setTimeout(() => {
      for (const { el } of items) {
        el.style.transition = 'none';
        el.style.transform = '';
      }
      state.button.classList.remove('lifted');
      // Move only the dragged page, next to its new visible neighbour, so hidden pages keep their places.
      if (to > state.from) items[to].el.after(state.button);
      else if (to < state.from) items[to].el.before(state.button);
      nav.classList.remove('reordering');
      requestAnimationFrame(() => {
        for (const { el } of items) el.style.transition = '';
      });
      if (to !== state.from) saveOrder();
      else moveSelection();
    }, 230);
    // The release is not a click on the page that was moved.
    const swallow = e => {
      e.stopPropagation();
      e.preventDefault();
    };
    document.addEventListener('click', swallow, { capture: true, once: true });
    setTimeout(() => document.removeEventListener('click', swallow, true), 60);
  }
  nav.addEventListener('pointerup', event => {
    if (reorder && event.pointerId === reorder.pointerId) {
      if (reorder.started) finishReorder(true);
      else reorder = null;
    }
  });
  nav.addEventListener('pointercancel', () => finishReorder(false));
  document.addEventListener(
    'keydown',
    event => {
      if (reorder?.started && event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        finishReorder(false);
        return;
      }
      const button = event.target instanceof Element ? event.target.closest('.side-nav .nav-button') : null;
      if (!button || !event.altKey || !/^Arrow(Up|Down)$/.test(event.key) || window.ChronoDesk.layout === '31') return;
      event.preventDefault();
      event.stopPropagation();
      const items = movable(),
        i = items.indexOf(button),
        j = event.key === 'ArrowUp' ? i - 1 : i + 1;
      if (j < 0 || j >= items.length) return;
      if (event.key === 'ArrowUp') nav.insertBefore(button, items[j]);
      else nav.insertBefore(items[j], button);
      button.focus();
      saveOrder();
    },
    true,
  );

  /* ---- wiring ---- */
  let queued = false;
  function update() {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      if (!reorder) applyOrder();
      moveSelection();
      updateTitlebar();
      updateRailFlag();
      fitNavigation();
      renderGlance();
      placeNow();
      watchGrid();
      fitHeatmap();
      setTimeout(fitHeatmap, 120);
    });
  }
  window.addEventListener('chrono:desk-layout', () => {
    if (typeof fitCells === 'function') fitCells();
    update();
  });
  new MutationObserver(update).observe($('#app'), { childList: true });
  new MutationObserver(update).observe(document.body, {
    attributes: true,
    attributeFilter: ['data-page', 'data-compact-nav'],
  });
  // Showing or hiding the activities pane (or the calendar) changes no markup, so
  // only the pane flag needs refreshing.
  new MutationObserver(updateRailFlag).observe(document.body, {
    attributes: true,
    attributeFilter: ['data-activity-rail', 'class'],
  });
  let glanceQueued = false;
  new MutationObserver(() => {
    if (glanceQueued) return;
    glanceQueued = true;
    requestAnimationFrame(() => {
      glanceQueued = false;
      renderGlance();
    });
  }).observe($('#save-state'), { childList: true, characterData: true, subtree: true });
  $('#sidebar').addEventListener('transitionend', event => {
    if (event.propertyName === 'width') {
      moveSelection();
      window.dispatchEvent(new Event('resize'));
    }
  });
  setInterval(() => {
    renderGlance();
    placeNow();
  }, 30000);
  update();
})();
