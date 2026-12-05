'use strict';

// Quick Find (Ctrl+K): one search across pages, activities, notes, Upcoming
// events, Things to-dos and Google Calendar events, and (1.2) actions: log an activity now,
// go to a date ("dec 3", "yesterday"), start the focus timer, export, sync, switch theme.
// Arrow keys move, Enter runs, Esc closes. Searching only reads; an action runs only when
// you choose it, through the same paths as its button.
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
  const S = () => (typeof state !== 'undefined' && state?.days ? state : null);
  const click = id => () => document.getElementById(id)?.click();
  const nowSlot = () => {
    const now = new Date();
    return now.getHours() * 2 + (now.getMinutes() >= 30 ? 1 : 0);
  };
  const todayKey = () => (typeof localDateKey === 'function' ? localDateKey() : new Date().toISOString().slice(0, 10));
  const shiftDay = (key, n) => {
    const d = new Date(`${key}T12:00:00`);
    d.setDate(d.getDate() + n);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  /** The date a query names: today, yesterday, tomorrow, "dec 3", "12/3", "2026-12-03". */
  function dateIn(query) {
    const text = ` ${query.toLowerCase()} `,
      today = todayKey();
    if (/\btoday\b/.test(text)) return today;
    if (/\byesterday\b/.test(text)) return shiftDay(today, -1);
    if (/\btomorrow\b/.test(text)) return shiftDay(today, 1);
    return window.ChronoNL?.explicitDate?.(text, today)?.date || null;
  }
  // Actions: `featured` ones show before you type. `when` hides one that doesn't apply.
  function actions() {
    const s = S(),
      focus = window.ChronoQuickLog?.focus?.(),
      appearance = s?.preferences?.appearance || 'system';
    return [
      {
        title: 'Quick log…',
        sub: 'Ctrl+Alt+L',
        keywords: 'log time now',
        featured: true,
        run: () => window.ChronoQuickLog?.open?.(),
      },
      {
        title: focus ? 'Stop focus timer' : 'Start focus timer…',
        keywords: 'focus pomodoro timer',
        featured: true,
        when: () => document.getElementById('toggle-focus'),
        run: click('toggle-focus'),
      },
      {
        title: 'Go to today',
        keywords: 'jump timeline now',
        featured: true,
        run: () => window.selectSlots?.(todayKey(), nowSlot(), nowSlot()),
      },
      { title: 'Export backup…', keywords: 'save copy json file', run: () => window.exportBackup?.() },
      { title: 'Export CSV…', keywords: 'spreadsheet excel sheets', run: () => window.ChronoExtras?.exportCSV?.() },
      {
        title: 'Sync now',
        keywords: 'google drive folder upload push pull',
        run: () => {
          window.runDriveSync?.({ interactive: true });
          window.ChronoFolderSync?.run?.();
        },
      },
      {
        title: 'Create recovery point',
        keywords: 'backup snapshot restore',
        run: async () => {
          await window.TimeTrackerStorage?.createRecoveryPoint?.();
          window.toast?.('Protected recovery point created');
        },
      },
      ...[
        ['light', 'Light'],
        ['dark', 'Dark'],
        ['system', 'Automatic'],
      ]
        .filter(([value]) => value !== appearance)
        .map(([value, label]) => ({
          title: `Appearance: ${label}`,
          keywords: 'theme mode dark light',
          run: () => window.setPreference?.('appearance', value, { rerender: true }),
        })),
      { title: 'Toggle sidebar', sub: 'Ctrl+\\', keywords: 'hide show', run: click('sidebar-toggle') },
      {
        title: 'Toggle calendar panel',
        keywords: 'google',
        when: () => document.getElementById('toggle-calendar'),
        run: click('toggle-calendar'),
      },
      {
        title: 'Toggle Things panel',
        keywords: 'todo to-do',
        when: () => document.getElementById('toggle-things'),
        run: click('toggle-things'),
      },
      {
        title: 'Check for updates',
        keywords: 'update version new',
        run: () => window.ChronoUpdates?.check?.({ interactive: true }),
      },
      {
        title: 'Review lines from your phone',
        keywords: 'inbox phone mobile',
        when: () => document.getElementById('side-inbox'),
        run: () => window.ChronoPhoneInbox?.review?.(),
      },
      {
        title: 'Open data folder',
        keywords: 'files tracker appdata',
        run: () => window.__TAURI__?.core.invoke('app_open_data_folder'),
      },
    ].filter(a => !a.when || a.when());
  }

  const dayLabel = key =>
    new Date(`${key}T12:00:00`).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
  const slotTime = i => {
    const h = Math.floor(i / 2),
      m = i % 2 ? '30' : '00';
    return (
      window.TimeTrackerCore?.clockText ||
      (n => `${Math.floor(n / 60) % 12 || 12}:${String(n % 60).padStart(2, '0')} ${n % 1440 < 720 ? 'AM' : 'PM'}`)
    )(h * 60 + Number(m));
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
    const acting = window.ChronoFeatures?.on('quickActions') !== false;
    for (const a of acting ? actions() : [])
      if (query ? hit(`${a.title} ${a.keywords || ''}`) : a.featured)
        out.push({ kind: 'Action', title: a.title, sub: a.sub, run: a.run });
    const date = query && acting ? dateIn(query) : null;
    if (date)
      out.unshift({
        kind: 'Action',
        title: `Go to ${dayLabel(date)}`,
        sub: 'On the Timeline',
        run: () =>
          window.selectSlots?.(date, date === todayKey() ? nowSlot() : 16, date === todayKey() ? nowSlot() : 16),
      });
    for (const [tab, name] of SETTINGS)
      if (query && hit(`settings ${name}`))
        out.push({ kind: 'Settings', title: `Settings › ${name}`, run: () => window.openSettings?.(tab) });
    if (!query) return out.slice(0, 12);
    if (s) {
      for (const c of s.categories.filter(c => c.active && c.code !== 'X'))
        if (hit(c.name) || c.code.toLowerCase() === query) {
          // Log it for this half-hour, like the tray's "Log This Half-Hour As" (1.2).
          if (acting)
            out.push({
              kind: 'Action',
              title: `Log ${c.name} now`,
              sub: 'This half-hour',
              color: c.color,
              run: async () => {
                if (await window.selectSlots?.(todayKey(), nowSlot(), nowSlot())) {
                  window.assignSelection?.(c.code);
                  window.toast?.(`Logged ${c.name}`);
                }
              },
            });
          out.push({
            kind: 'Activity',
            title: c.name,
            sub: `Code ${c.code} · ${c.group}`,
            color: c.color,
            run: () => window.switchView?.('analysis'),
          });
        }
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
                  ...(window.TimeTrackerCore?.hourCycle?.() || {}),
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
    pop.innerHTML = `<div class="qf" role="dialog" aria-label="Quick Find"><div class="qf-field"><svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><circle cx="7" cy="7" r="4.5"/><path d="m10.4 10.4 3.4 3.4"/></svg><input id="qf-input" placeholder="Find or do anything: pages, activities, notes, dates, actions" autocomplete="off" spellcheck="false" aria-label="Quick Find"><kbd>Esc</kbd></div><div class="qf-list" role="listbox"></div></div>`;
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
