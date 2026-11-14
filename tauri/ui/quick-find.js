'use strict';

// Quick Find (Ctrl+K): one search across pages, activities, notes, Upcoming
// events, Things to-dos and Google Calendar events. Arrow keys move, Enter
// opens, Esc closes. It only reads; choosing a result navigates.
(function () {
  const $ = (s, r = document) => r.querySelector(s);
  const esc = v =>
    String(v ?? '').replace(
      /[&<>"']/g,
      ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch],
    );
  const isMac = document.documentElement.dataset.platform === 'darwin';
  const PAGES = [
    ['tracker', 'Timeline'],
    ['monthly', 'Month'],
    ['range', 'Range'],
    ['events', 'Upcoming'],
    ['dashboard', 'Overview'],
    ['analysis', 'Insights'],
    ['notes', 'Notes'],
    ['review', 'Weekly Review'],
    ['settings', 'Settings'],
  ];
  const SETTINGS = [
    ['general', 'General'],
    ['timeline', 'Timeline'],
    ['goals', 'Goals'],
    ['activities', 'Activities'],
    ['sidebar', 'Sidebar'],
    ['accounts', 'Accounts'],
    ['data', 'Backups'],
    ['sync', 'Sync'],
    ['about', 'About'],
  ];
  let pop = null,
    results = [],
    active = 0;

  const dayLabel = key =>
    new Date(`${key}T12:00:00`).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
  const slotTime = i => {
    const h = Math.floor(i / 2),
      m = i % 2 ? '30' : '00';
    return `${h % 12 || 12}:${m} ${h < 12 ? 'AM' : 'PM'}`;
  };

  function search(q) {
    const s = typeof state !== 'undefined' && state?.days ? state : null,
      query = q.trim().toLowerCase(),
      out = [];
    const hit = text =>
      !query ||
      String(text || '')
        .toLowerCase()
        .includes(query);
    for (const [view, name] of PAGES)
      if (hit(name)) out.push({ kind: 'Page', title: name, run: () => window.switchView?.(view) });
    for (const [tab, name] of SETTINGS)
      if (query && hit(`settings ${name}`))
        out.push({ kind: 'Settings', title: `Settings › ${name}`, run: () => window.openSettings?.(tab) });
    if (!query) return out.slice(0, 9);
    if (s) {
      for (const c of s.categories.filter(c => c.active && c.code !== 'X'))
        if (hit(c.name) || c.code.toLowerCase() === query)
          out.push({
            kind: 'Activity',
            title: c.name,
            sub: `Code ${c.code} · ${c.group}`,
            color: c.color,
            run: () => window.switchView?.('analysis'),
          });
      // Notes, newest first
      let notes = 0;
      for (let d = s.days.length - 1; d >= 0 && notes < 12; d--) {
        const day = s.days[d];
        day.notes?.forEach((n, i) => {
          if (n && notes < 12 && hit(n) && (i === 0 || day.notes[i - 1] !== n)) {
            notes++;
            out.push({
              kind: 'Note',
              title: n.split('\n')[0].slice(0, 90),
              sub: `${dayLabel(day.date)} · ${slotTime(i)}`,
              run: () => window.selectSlots?.(day.date, i, i),
            });
          }
        });
      }
      for (const e of s.events || [])
        if (hit(e.title))
          out.push({
            kind: 'Upcoming',
            title: e.title,
            sub: dayLabel(e.date),
            run: () => window.switchView?.('events'),
          });
    }
    const T = window.ChronoThings?.view;
    if (T)
      for (const it of [...T.day, ...T.evening, ...(T.inbox || []), ...T.upcoming.flatMap(g => g.items)])
        if (hit(it.title) || hit(it.context))
          out.push({
            kind: 'Things',
            title: it.title,
            sub: [it.context, it.startDate ? dayLabel(it.startDate) : 'Inbox'].filter(Boolean).join(' · '),
            done: it.done,
            run: () => window.ChronoThings?.open?.(),
          });
    const events = window.ChronoCalendar?.events?.() || [];
    for (const e of events)
      if (hit(e.title) || hit(e.location))
        out.push({
          kind: 'Calendar',
          title: e.title,
          sub:
            (e.allDay
              ? dayLabel(e.start.slice(0, 10))
              : new Date(e.start).toLocaleString(undefined, {
                  weekday: 'short',
                  month: 'short',
                  day: 'numeric',
                  hour: 'numeric',
                  minute: '2-digit',
                })) + (e.location ? ` · ${e.location}` : ''),
          color: e.color,
          run: () => window.ChronoCalendar?.show?.(e),
        });
    return out.slice(0, 40);
  }

  function paint() {
    const list = $('.qf-list', pop);
    if (!results.length) {
      list.innerHTML = '<div class="qf-empty">No matches</div>';
      return;
    }
    let last = '';
    list.innerHTML = results
      .map((r, i) => {
        const head = r.kind !== last ? `<div class="qf-kind">${esc(r.kind)}</div>` : '';
        last = r.kind;
        return `${head}<button class="qf-item${i === active ? ' active' : ''}${r.done ? ' done' : ''}" data-i="${i}" role="option" aria-selected="${i === active}">${r.color ? `<i class="qf-dot" style="background:${esc(r.color)}"></i>` : '<i class="qf-dot blank"></i>'}<span class="qf-title">${esc(r.title)}</span>${r.sub ? `<span class="qf-sub">${esc(r.sub)}</span>` : ''}</button>`;
      })
      .join('');
    list.querySelector('.qf-item.active')?.scrollIntoView({ block: 'nearest' });
  }
  function update() {
    results = search($('#qf-input', pop).value);
    active = 0;
    paint();
  }
  function choose(i) {
    const r = results[i];
    close();
    r?.run?.();
  }

  function open() {
    if (pop) {
      $('#qf-input', pop).select();
      return;
    }
    pop = document.createElement('div');
    pop.className = 'qf-backdrop';
    pop.innerHTML = `<div class="qf" role="dialog" aria-label="Quick Find"><div class="qf-field"><svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><circle cx="7" cy="7" r="4.5"/><path d="m10.4 10.4 3.4 3.4"/></svg><input id="qf-input" placeholder="Find pages, activities, notes, to-dos and events" autocomplete="off" spellcheck="false" aria-label="Quick Find"><kbd>Esc</kbd></div><div class="qf-list" role="listbox"></div></div>`;
    document.body.appendChild(pop);
    const input = $('#qf-input', pop);
    input.addEventListener('input', update);
    input.addEventListener('keydown', e => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        active = Math.max(0, Math.min(results.length - 1, active + (e.key === 'ArrowDown' ? 1 : -1)));
        paint();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        choose(active);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        close();
      }
    });
    pop.addEventListener('mousedown', e => {
      if (e.target === pop) close();
    });
    pop.addEventListener('click', e => {
      const b = e.target.closest('.qf-item');
      if (b) choose(Number(b.dataset.i));
    });
    update();
    input.focus();
  }
  function close() {
    pop?.remove();
    pop = null;
  }

  document.addEventListener(
    'keydown',
    e => {
      const mod = isMac ? e.metaKey : e.ctrlKey;
      if (mod && !e.altKey && !e.shiftKey && (e.key === 'k' || e.key === 'K')) {
        e.preventDefault();
        pop ? close() : open();
      }
    },
    true,
  );
  window.ChronoQuickFind = { open, close };
})();
