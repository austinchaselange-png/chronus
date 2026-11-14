'use strict';

// Upcoming events: exams, deadlines, trips and other dated things to count down to.
// Stored in state.events (normalized by core.js). Loaded before app.js; everything
// here runs only after app.js has booted, so it can use app.js globals at call time.
const EVENT_KINDS = {
  exam: { label: 'Exam', color: '#ff453a' },
  deadline: { label: 'Deadline', color: '#ff9f0a' },
  trip: { label: 'Trip', color: '#30d158' },
  event: { label: 'Event', color: '#64d2ff' },
};
const EVENT_SIDEBAR_COUNTS = [0, 1, 2, 3, 4, 5, 6, 8, 10];
const eventDate = key => new Date(`${key}T12:00:00`);
const eventKind = e => EVENT_KINDS[e.kind] || EVENT_KINDS.event;
function eventDaysAway(e, now = new Date()) {
  return Math.round((eventDate(e.date) - eventDate(localDateKey(now))) / 86400000);
}
function eventIsUpcoming(e, now = new Date()) {
  const days = eventDaysAway(e, now);
  if (days !== 0 || !e.time) return days >= 0;
  // Same-day events with a time stay "upcoming" until an hour after they start.
  const [h, m] = e.time.split(':').map(Number);
  return now.getHours() * 60 + now.getMinutes() < h * 60 + m + 60;
}
function eventTimeLabel(time) {
  if (!time) return '';
  const [h, m] = time.split(':').map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}
// { big, unit, short, tone } for the countdown of one event.
function eventCountdown(e, now = new Date()) {
  const days = eventDaysAway(e, now);
  if (days < 0)
    return { big: String(-days), unit: -days === 1 ? 'day ago' : 'days ago', short: `${-days}d ago`, tone: '' };
  if (days === 0) {
    if (e.time) {
      const [h, m] = e.time.split(':').map(Number),
        mins = h * 60 + m - (now.getHours() * 60 + now.getMinutes());
      if (mins > 0) {
        const hh = Math.floor(mins / 60),
          mm = mins % 60,
          text = hh ? `${hh}h ${mm}m` : `${mm}m`;
        return { big: hh ? `${hh}h` : `${mm}m`, unit: hh ? `${mm}m to go` : 'to go', short: text, tone: 'now' };
      }
      return { big: 'Now', unit: 'started', short: 'Now', tone: 'now' };
    }
    return { big: 'Today', unit: '', short: 'Today', tone: 'now' };
  }
  if (days === 1) return { big: '1', unit: 'day', short: 'Tmrw', tone: 'now' };
  const tone = days <= 7 ? 'soon' : '',
    unit = typeof state !== 'undefined' ? state?.preferences?.eventCountdownUnit : 'auto';
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
  if (unit === 'weeks' && days >= 7) {
    const w = Math.floor(days / 7),
      rest = days % 7;
    return {
      big: String(w),
      unit: `${w === 1 ? 'week' : 'weeks'}${rest ? `, ${plural(rest, 'day')}` : ''}`,
      short: `${w}w${rest ? ` ${rest}d` : ''}`,
      tone,
    };
  }
  if (unit === 'months') {
    const { months, rest } = eventMonthsAway(e, now);
    if (months >= 1)
      return {
        big: String(months),
        unit: `${months === 1 ? 'month' : 'months'}${rest ? `, ${plural(rest, 'day')}` : ''}`,
        short: `${months}mo${rest ? ` ${rest}d` : ''}`,
        tone,
      };
  }
  if (unit === 'days') return { big: String(days), unit: 'days', short: `${days}d`, tone };
  return { big: String(days), unit: 'days', short: days >= 70 ? `${Math.round(days / 7)}w` : `${days}d`, tone };
}
// Whole calendar months until the event, and the days left over after them.
function eventMonthsAway(e, now = new Date()) {
  const from = eventDate(localDateKey(now)),
    to = eventDate(e.date);
  let months = (to.getFullYear() - from.getFullYear()) * 12 + to.getMonth() - from.getMonth();
  const step = n => {
    const d = new Date(from);
    d.setDate(1);
    d.setMonth(d.getMonth() + n);
    d.setDate(Math.min(from.getDate(), new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()));
    return d;
  };
  if (step(months) > to) months--;
  months = Math.max(0, months);
  return { months, rest: Math.round((to - step(months)) / 86400000) };
}
const EVENT_UNITS = [
  ['auto', 'Auto'],
  ['days', 'Days'],
  ['weeks', 'Weeks'],
  ['months', 'Months'],
];
// Hidden events (far off, say) stay on the Upcoming page under "Hidden" but leave the
// sidebar and the list. hideDays: 0 hides until shown again; n > 0 hides until n days before.
const EVENT_HIDE_CHOICES = [
  [null, 'Show in Upcoming'],
  [7, 'Hide until a week before'],
  [14, 'Hide until 2 weeks before'],
  [30, 'Hide until a month before'],
  [90, 'Hide until 3 months before'],
  [0, 'Hide until I show it again'],
];
function eventIsHidden(e, now = new Date()) {
  return Number.isInteger(e.hideDays) && (e.hideDays === 0 || eventDaysAway(e, now) > e.hideDays);
}
function eventHideLabel(e) {
  return e.hideDays === 0
    ? 'Hidden'
    : `Hidden until ${e.hideDays === 7 ? 'a week' : e.hideDays === 30 ? 'a month' : e.hideDays === 90 ? '3 months' : `${e.hideDays} days`} before`;
}
function upcomingEvents(now = new Date()) {
  return (state.events || []).filter(e => eventIsUpcoming(e, now) && !eventIsHidden(e, now));
}
function hiddenEvents(now = new Date()) {
  return (state.events || []).filter(e => eventIsUpcoming(e, now) && eventIsHidden(e, now));
}
function setEventHidden(id, hideDays) {
  const e = state.events.find(x => x.id === id);
  if (!e) return;
  if (hideDays === null) delete e.hideDays;
  else {
    e.hideDays = hideDays;
    e.pinned = false;
  }
  save(hideDays === null ? 'Event shown' : 'Event hidden');
  render();
}
async function chooseEventHide(id) {
  const e = state.events.find(x => x.id === id);
  if (!e) return;
  const choice = await showDialog({
    title: `Hide “${e.title}”?`,
    message:
      'Hidden events leave the sidebar and the Upcoming list. They stay under Hidden on this page, and can come back on their own as the date gets close.',
    actions: [
      { label: 'Cancel', value: false, role: 'cancel' },
      { label: 'Until a month before', value: 30 },
      { label: 'Until a week before', value: 7 },
      { label: 'Until I show it', value: 0, role: 'default' },
    ],
  });
  if (choice === false || choice === undefined || choice === null) return;
  setEventHidden(id, choice);
}

/* ---- sidebar ---- */
function eventsGlanceHTML() {
  if (typeof state === 'undefined' || !state?.preferences) return '';
  const now = new Date(),
    upcoming = upcomingEvents(now),
    count = state.preferences.sidebarEventCount ?? 3;
  // Pinned events always come first, then the next unpinned ones; each group by date.
  const byWhen = (a, b) => (a.date + (a.time || '99')).localeCompare(b.date + (b.time || '99'));
  const pinned = upcoming.filter(e => e.pinned).sort(byWhen),
    rest = upcoming
      .filter(e => !e.pinned)
      .sort(byWhen)
      .slice(0, count);
  const shown = [...pinned, ...rest];
  if (!shown.length && !count) return '';
  const row = e => {
    const c = eventCountdown(e, now),
      kind = eventKind(e);
    return `<div class="sg-row" title="${esc(`${kind.label} · ${eventDate(e.date).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}${e.time ? ` · ${eventTimeLabel(e.time)}` : ''}${e.pinned ? ' · pinned' : ''}`)}"><i class="swatch" style="background:${kind.color}"></i><span>${e.pinned ? '<svg class="sg-pin" viewBox="0 0 16 16" aria-label="Pinned"><path d="M6 2.75h4M6.75 2.75v3.5L4.5 9h7L9.25 6.25v-3.5M8 9v4.25"/></svg>' : ''}${esc(e.title)}</span><b class="${c.tone}">${esc(c.short)}</b></div>`;
  };
  return `<button type="button" class="sg-block sg-events" data-go="events" title="Open Upcoming">
        <div class="sg-head"><span>Upcoming</span><span>${upcoming.length ? `${upcoming.length} event${upcoming.length === 1 ? '' : 's'}` : ''}</span></div>
        ${shown.length ? `<div class="sg-rows">${shown.map(row).join('')}</div>` : '<div class="sg-empty">Right-click a future day to add an exam or trip.</div>'}
      </button>`;
}

/* ---- page ---- */
const EYE_ICON =
  '<svg class="icon" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1.75 8S4 3.75 8 3.75 14.25 8 14.25 8 12 12.25 8 12.25 1.75 8 1.75 8z"/><circle cx="8" cy="8" r="2"/></svg>';
const EYE_OFF_ICON =
  '<svg class="icon" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6.5 4A6.6 6.6 0 0 1 8 3.75C12 3.75 14.25 8 14.25 8a11 11 0 0 1-1.6 2.1M10.2 11.7A5.6 5.6 0 0 1 8 12.25C4 12.25 1.75 8 1.75 8a11 11 0 0 1 2.4-2.9M2.5 2.5l11 11M6.6 6.6a2 2 0 0 0 2.8 2.8"/></svg>';
function eventRowHTML(e, now) {
  const kind = eventKind(e),
    c = eventCountdown(e, now),
    d = eventDate(e.date),
    past = eventDaysAway(e, now) < 0,
    hidden = !past && eventIsHidden(e, now);
  return `<div class="ev-row${past ? ' is-past' : ''}${hidden ? ' is-hidden' : ''}" style="--ev-color:${kind.color}">
      <div class="ev-date"><small>${d.toLocaleDateString(undefined, { weekday: 'short' })}</small><strong>${d.getDate()}</strong></div>
      <div class="ev-body"><div class="ev-title">${esc(e.title)}</div>
        <div class="ev-sub"><span class="ev-chip">${kind.label}</span>${e.pinned ? '<span class="ev-chip" style="--ev-color:var(--accent)" title="Always shown in the sidebar">Pinned</span>' : ''}${hidden ? `<span class="ev-chip" style="--ev-color:var(--label-3)">${esc(eventHideLabel(e))}</span>` : ''}${e.time ? `<span>${eventTimeLabel(e.time)}</span>` : ''}${e.note ? `<span>${esc(e.note)}</span>` : ''}</div></div>
      <div class="ev-count ${c.tone}">${esc(c.unit && c.big !== 'Today' && c.big !== 'Now' ? `${c.big} ${c.unit}` : c.big)}</div>
      <div class="ev-actions">
        <button class="icon-button${e.pinned ? ' is-on' : ''}" data-ev-pin="${esc(e.id)}" title="${e.pinned ? 'Unpin from sidebar' : 'Pin to sidebar'}" aria-label="${e.pinned ? 'Unpin' : 'Pin'} ${esc(e.title)}" aria-pressed="${e.pinned}">${icon('pin')}</button>
        ${hidden ? `<button class="icon-button" data-ev-unhide="${esc(e.id)}" title="Show in Upcoming" aria-label="Show ${esc(e.title)}">${EYE_ICON}</button>` : `<button class="icon-button" data-ev-hide="${esc(e.id)}" title="Hide from Upcoming" aria-label="Hide ${esc(e.title)}">${EYE_OFF_ICON}</button>`}
        <button class="icon-button" data-ev-edit="${esc(e.id)}" title="Edit" aria-label="Edit ${esc(e.title)}">${icon('pencil')}</button>
        <button class="icon-button danger" data-ev-delete="${esc(e.id)}" title="Delete" aria-label="Delete ${esc(e.title)}">${icon('trash')}</button>
      </div></div>`;
}
function renderEventsV3() {
  const now = new Date(),
    all = state.events || [],
    upcoming = upcomingEvents(now),
    past = all.filter(e => !eventIsUpcoming(e, now)).reverse();
  const next = upcoming[0],
    rest = upcoming.slice(1),
    count = state.preferences.sidebarEventCount ?? 3;
  let hero = '';
  if (next) {
    const kind = eventKind(next),
      c = eventCountdown(next, now);
    hero = `<section class="ev-hero" style="--ev-color:${kind.color}"><div class="ev-hero-count"><strong class="${c.tone === 'now' ? 'ev-count now' : ''}">${esc(c.big)}</strong><span>${esc(c.unit)}</span></div>
          <div><div class="ev-sub"><span class="ev-chip">${kind.label}</span><span>Next up</span></div><div class="ev-hero-title">${esc(next.title)}</div>
          <div class="ev-hero-meta">${esc(eventDate(next.date).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }))}${next.time ? ` · ${eventTimeLabel(next.time)}` : ''}</div>${next.note ? `<div class="ev-hero-note">${esc(next.note)}</div>` : ''}</div>
          <div class="ev-actions" style="opacity:1"><button class="icon-button${next.pinned ? ' is-on' : ''}" data-ev-pin="${esc(next.id)}" title="${next.pinned ? 'Unpin from sidebar' : 'Pin to sidebar'}" aria-pressed="${next.pinned}">${icon('pin')}</button><button class="icon-button" data-ev-hide="${esc(next.id)}" title="Hide from Upcoming">${EYE_OFF_ICON}</button><button class="icon-button" data-ev-edit="${esc(next.id)}" title="Edit">${icon('pencil')}</button></div></section>`;
  }
  const months = new Map();
  for (const e of rest) {
    const key = e.date.slice(0, 7);
    months.set(key, [...(months.get(key) || []), e]);
  }
  const list = [...months.entries()]
    .map(
      ([key, items]) =>
        `<div class="ev-month">${esc(eventDate(`${key}-01`).toLocaleDateString(undefined, { month: 'long', year: 'numeric' }))}</div><div class="ev-list">${items.map(e => eventRowHTML(e, now)).join('')}</div>`,
    )
    .join('');
  const empty = emptyPageCard(
    'Nothing coming up',
    'Add an exam, deadline or trip to count down to. You can also right-click a future day on the Timeline or Month view.',
    '<button class="button primary" id="ev-new-empty">' + icon('plus', 14) + ' New Event</button>',
  );
  const sidebarSetting = `<section class="setting-section ev-settings"><h2>Sidebar</h2><div class="form-group">${settingsRow('Upcoming events in the sidebar', 'The next events by date. Pinned events always show as well, however far away they are.', `<select id="ev-sidebar-count" aria-label="Number of upcoming events in the sidebar">${EVENT_SIDEBAR_COUNTS.map(n => `<option value="${n}" ${n === count ? 'selected' : ''}>${n === 0 ? 'Pinned only' : `Next ${n}`}</option>`).join('')}</select>`)}</div></section>`;
  const hidden = hiddenEvents(now);
  const hiddenBlock = hidden.length
    ? `<details class="ev-past ev-hidden"><summary>Hidden (${hidden.length})</summary><div class="ev-list">${hidden.map(e => eventRowHTML(e, now)).join('')}</div></details>`
    : '';
  const unit = state.preferences.eventCountdownUnit || 'auto';
  const unitControl = `<div class="segmented ev-units" role="radiogroup" aria-label="Count down in">${EVENT_UNITS.map(([v, l]) => `<button type="button" role="radio" data-ev-unit="${v}" class="${v === unit ? 'active' : ''}" aria-checked="${v === unit}">${l}</button>`).join('')}</div>`;
  const pastBlock = past.length
    ? `<details class="ev-past"><summary>Past events (${past.length})</summary><div class="ev-list">${past.map(e => eventRowHTML(e, now)).join('')}</div></details>`
    : '';
  const sub = next
    ? `${upcoming.length} upcoming · next ${eventDaysAway(next, now) === 0 ? 'today' : eventDaysAway(next, now) === 1 ? 'tomorrow' : `in ${eventDaysAway(next, now)} days`}`
    : 'Exams, deadlines and trips to count down to';
  return `<div class="page events-page"><header class="page-head"><div><h1><span class="page-icon" style="--tint:var(--t-yellow)">${icon('flagUp', 18)}</span>Upcoming</h1><div class="page-sub">${esc(sub)}</div></div><div class="ev-head-actions">${unitControl}<button class="button primary" id="ev-new">${icon('plus', 14)} New Event</button></div></header>
      ${hero}${upcoming.length ? list : empty}${hiddenBlock}${pastBlock}</div>`;
}
function bindEvents() {
  $('#ev-new')?.addEventListener('click', () => openEventEditor());
  $('#ev-new-empty')?.addEventListener('click', () => openEventEditor());
  $('#ev-sidebar-count')?.addEventListener('change', e => {
    state.preferences.sidebarEventCount = Number(e.target.value);
    save();
    render();
  });
  $$('[data-ev-edit]').forEach(b => (b.onclick = () => openEventEditor({ id: b.dataset.evEdit })));
  $$('[data-ev-pin]').forEach(
    b =>
      (b.onclick = () => {
        const e = state.events.find(x => x.id === b.dataset.evPin);
        if (!e) return;
        e.pinned = !e.pinned;
        save(e.pinned ? 'Pinned' : 'Unpinned');
        render();
      }),
  );
  $$('[data-ev-delete]').forEach(b => (b.onclick = () => deleteEvent(b.dataset.evDelete)));
  $$('[data-ev-hide]').forEach(b => (b.onclick = () => chooseEventHide(b.dataset.evHide)));
  $$('[data-ev-unhide]').forEach(b => (b.onclick = () => setEventHidden(b.dataset.evUnhide, null)));
  $$('[data-ev-unit]').forEach(
    b =>
      (b.onclick = () => {
        state.preferences.eventCountdownUnit = b.dataset.evUnit;
        save();
        render();
      }),
  );
}
async function deleteEvent(id) {
  const e = state.events.find(x => x.id === id);
  if (!e) return;
  const choice = await showDialog({
    title: `Delete “${e.title}”?`,
    message: 'This removes the event and its countdown. Your logged time isn’t affected.',
    actions: [
      { label: 'Cancel', value: false, role: 'cancel' },
      { label: 'Delete', value: true, role: 'destructive' },
    ],
  });
  if (!choice) return;
  state.events = state.events.filter(x => x.id !== id);
  save('Event deleted');
  render();
}
function sortEvents() {
  state.events.sort((a, b) => (a.date + (a.time || '99')).localeCompare(b.date + (b.time || '99')));
}

/* ---- editor sheet ---- */
function openEventEditor({ id = null, date = null, time = null, fromCell = false } = {}) {
  closeActiveDialog?.();
  document.querySelector('#chrono-dialog')?.remove();
  state.events = state.events || [];
  const existing = id ? state.events.find(e => e.id === id) : null;
  const week = new Date();
  week.setDate(week.getDate() + 7);
  const draft = existing
    ? { ...existing }
    : {
        date: date || localDateKey(week),
        time: fromCell && time && time !== '00:00' ? time : null,
        title: '',
        kind: 'exam',
        note: '',
        pinned: false,
      };
  const previous = document.activeElement;
  const kinds = Object.entries(EVENT_KINDS)
    .map(
      ([k, v]) =>
        `<button type="button" data-kind="${k}" style="--ev-color:${v.color}" class="${draft.kind === k ? 'active' : ''}" aria-pressed="${draft.kind === k}"><span class="ev-kind-dot"></span>${v.label}</button>`,
    )
    .join('');
  document.body.insertAdjacentHTML(
    'beforeend',
    `<div class="dialog-scrim" id="chrono-dialog"><section class="dialog" role="dialog" aria-modal="true" aria-labelledby="ev-dialog-title" style="width:min(400px,calc(100vw - 32px))">
      <h2 id="ev-dialog-title">${existing ? 'Edit Event' : 'New Upcoming Event'}</h2>
      <form class="ev-form" id="ev-form" novalidate>
        <label>Title<input type="text" id="ev-title" maxlength="120" placeholder="e.g. Organic Chemistry midterm" value="${esc(draft.title)}" autocomplete="off"></label>
        <div class="ev-kinds" role="radiogroup" aria-label="Kind">${kinds}</div>
        <div class="ev-two"><label>Date<input type="date" id="ev-date" value="${esc(draft.date)}"></label><label>Time <span style="color:var(--label-3)">(optional)</span><input type="time" id="ev-time" value="${esc(draft.time || '')}"></label></div>
        <label>Note <span style="color:var(--label-3)">(optional)</span><textarea id="ev-note" maxlength="500" placeholder="Room, chapters covered, what to bring…">${esc(draft.note)}</textarea></label>
        <label class="ev-check"><input type="checkbox" id="ev-pinned" ${draft.pinned ? 'checked' : ''}> Pin to the sidebar so its countdown always shows</label>
        <label>In Upcoming<select id="ev-hide">${EVENT_HIDE_CHOICES.map(([v, l]) => `<option value="${v === null ? '' : v}" ${(Number.isInteger(draft.hideDays) ? draft.hideDays : null) === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
        <div class="dialog-error" id="ev-error" style="color:var(--red);font-size:var(--t12)" hidden></div>
      </form>
      <div class="dialog-actions">${existing ? '<button type="button" class="button destructive" data-ev-action="delete" style="margin-right:auto">Delete</button>' : ''}<button type="button" class="button" data-ev-action="cancel">Cancel</button><button type="button" class="button primary" data-ev-action="save">${existing ? 'Save' : 'Add Event'}</button></div>
    </section></div>`,
  );
  const scrim = $('#chrono-dialog'),
    form = $('#ev-form');
  let done = false;
  const close = () => {
    if (done) return;
    done = true;
    closeActiveDialog = null;
    document.removeEventListener('keydown', onKey, true);
    scrim.classList.add('closing');
    scrim.id = '';
    setTimeout(() => scrim.remove(), 140);
    previous?.focus?.({ preventScroll: true });
  };
  const commit = () => {
    const title = $('#ev-title').value.trim(),
      dateValue = $('#ev-date').value,
      err = $('#ev-error');
    if (!title || !/^\d{4}-\d{2}-\d{2}$/.test(dateValue)) {
      err.textContent = !title ? 'Give the event a title.' : 'Choose a date.';
      err.hidden = false;
      (!title ? $('#ev-title') : $('#ev-date')).focus();
      return;
    }
    const next = {
      id: existing?.id || `ev-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
      title: title.slice(0, 120),
      date: dateValue,
      time: $('#ev-time').value || null,
      kind: form.querySelector('[data-kind].active')?.dataset.kind || 'event',
      note: $('#ev-note').value.trim().slice(0, 500),
      pinned: $('#ev-pinned').checked,
    };
    const hide = $('#ev-hide').value;
    if (hide !== '') {
      next.hideDays = Number(hide);
      next.pinned = false;
    }
    state.events = existing ? state.events.map(e => (e.id === existing.id ? next : e)) : [...state.events, next];
    sortEvents();
    close();
    save(existing ? 'Event saved' : 'Event added');
    render();
  };
  const onKey = event => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close();
    } else if (event.key === 'Enter' && !event.target.closest('textarea, button')) {
      event.preventDefault();
      event.stopPropagation();
      commit();
    }
  };
  document.addEventListener('keydown', onKey, true);
  closeActiveDialog = close;
  form.querySelectorAll('[data-kind]').forEach(
    b =>
      (b.onclick = () =>
        form.querySelectorAll('[data-kind]').forEach(x => {
          const on = x === b;
          x.classList.toggle('active', on);
          x.setAttribute('aria-pressed', String(on));
        })),
  );
  scrim.addEventListener('click', e => {
    if (e.target === scrim) return close();
    const action = e.target.closest('[data-ev-action]')?.dataset.evAction;
    if (action === 'cancel') close();
    else if (action === 'save') commit();
    else if (action === 'delete') {
      close();
      deleteEvent(existing.id);
    }
  });
  $('#ev-title').focus();
}
