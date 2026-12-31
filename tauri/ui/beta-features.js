'use strict';

// Beta features (Settings › Beta): project tags (incl. Things projects), plan vs
// actual, smart fill and idle detection. Each can be switched off. They only
// change tracker data when you choose something (a tag, a suggestion, an idle
// prompt), and then through the same save path as everything else.
(function () {
  const tauri = window.__TAURI__;
  const $ = (s, r = document) => r.querySelector(s);
  const esc = v =>
    String(v ?? '').replace(
      /[&<>"']/g,
      ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch],
    );
  const S = () => (typeof state !== 'undefined' && state?.days ? state : null);
  const beta = k => S()?.preferences?.beta?.[k] !== false;
  const GRID = ['tracker', 'monthly', 'range'];
  const onGrid = () => GRID.includes(document.body.dataset.page);
  const colorOf = code => (typeof uiColor === 'function' ? uiColor(cat(code)?.color) : null) || '#8e8e93';
  const slotTime = i => {
    return (
      window.TimeTrackerCore?.clockText ||
      (n => `${Math.floor(n / 60) % 12 || 12}:${String(n % 60).padStart(2, '0')} ${n % 1440 < 720 ? 'AM' : 'PM'}`)
    )(i * 30);
  };
  const PALETTE = ['#0a84ff', '#30d158', '#ff9f0a', '#bf5af2', '#ff375f', '#64d2ff', '#ffd60a', '#ac8e68'];
  const newId = () => 'p' + Math.random().toString(36).slice(2, 10);

  /* ================= Project tags ================= */
  function projectById(id) {
    return S()?.projects?.find(p => p.id === id) || null;
  }
  function thingsProjects() {
    return window.ChronoThings?.view?.projects || [];
  }
  // A Chronus project for a Things project, created the first time it's used.
  function ensureThingsProject(tp) {
    const s = S();
    let p = s.projects.find(x => x.thingsId === tp.id);
    if (!p) {
      p = { id: newId(), name: tp.title, color: PALETTE[s.projects.length % PALETTE.length], thingsId: tp.id };
      s.projects.push(p);
    } else if (p.name !== tp.title) p.name = tp.title;
    return p;
  }
  function tagSelection(projectId) {
    const cells = typeof selectedCells === 'function' ? selectedCells() : [];
    if (!cells.length) {
      toast('Select time first');
      return;
    }
    // Through performEdit, so Ctrl+Z undoes it like any other edit.
    const changes = performEdit({
      label: projectId ? 'Tag with project' : 'Remove project tag',
      affectedKeys: [...selection],
      apply: items => {
        for (const { day, index } of items) setCellExtras(day, index, undefined, projectId);
      },
    });
    if (!changes.length) save(); // a new project was still added
    paintBands();
    const p = projectById(projectId);
    toast(projectId ? `Tagged ${cells.length / 2} h with ${p?.name || 'project'}` : 'Project tag removed');
  }
  let picker = null;
  function closePicker() {
    picker?.remove();
    picker = null;
  }
  function openProjectPicker(anchor) {
    if (!beta('projects')) return;
    closePicker();
    const s = S();
    if (!s) return;
    const mine = s.projects.filter(p => !p.thingsId);
    const linked = new Set(s.projects.filter(p => p.thingsId).map(p => p.thingsId));
    const things = thingsProjects();
    const row = (attrs, color, name, sub = '') =>
      `<button class="pp-item" ${attrs}><i style="background:${esc(color)}"></i><span>${esc(name)}</span>${sub ? `<small>${esc(sub)}</small>` : ''}</button>`;
    picker = document.createElement('div');
    picker.className = 'project-picker';
    picker.innerHTML = `<input class="pp-search" placeholder="Tag with project…" aria-label="Find or create a project"><div class="pp-list">
      ${row('data-pp="none"', 'transparent', 'No project')}
      ${mine.length ? '<div class="pp-head">Your projects</div>' + mine.map(p => row(`data-pp="${esc(p.id)}"`, p.color, p.name)).join('') : ''}
      ${things.length ? '<div class="pp-head">Things projects</div>' + things.map(t => row(`data-ppthings="${esc(t.id)}"`, s.projects.find(p => p.thingsId === t.id)?.color || '#0a84ff', t.title, t.area || (linked.has(t.id) ? 'linked' : ''))).join('') : ''}
    </div><button class="pp-new" data-pp-new>＋ New project…</button>`;
    document.body.appendChild(picker);
    const r = (anchor || $('.slot.selected') || document.body).getBoundingClientRect();
    picker.style.left = `${Math.max(8, Math.min(innerWidth - 280, r.left))}px`;
    picker.style.top = `${Math.max(8, Math.min(innerHeight - 380, r.bottom + 6))}px`;
    const search = $('.pp-search', picker);
    search.focus();
    search.addEventListener('input', () => {
      const q = search.value.toLowerCase();
      picker.querySelectorAll('.pp-item').forEach(b => {
        b.hidden = !!q && !b.textContent.toLowerCase().includes(q);
      });
    });
    search.addEventListener('keydown', e => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        closePicker();
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        const first = [...picker.querySelectorAll('.pp-item')].find(b => !b.hidden && b.dataset.pp !== 'none');
        if (first) first.click();
        else if (search.value.trim()) createProject(search.value.trim());
      }
    });
    picker.addEventListener('click', e => {
      const b = e.target.closest('[data-pp], [data-ppthings], [data-pp-new]');
      if (!b) return;
      if (b.dataset.ppNew !== undefined) {
        const name = search.value.trim() || prompt('Project name');
        if (name) createProject(name);
        return;
      }
      if (b.dataset.ppthings) {
        const tp = things.find(t => t.id === b.dataset.ppthings);
        if (tp) tagSelection(ensureThingsProject(tp).id);
      } else tagSelection(b.dataset.pp === 'none' ? null : b.dataset.pp);
      closePicker();
    });
  }
  function createProject(name) {
    const s = S(),
      p = { id: newId(), name: name.slice(0, 80), color: PALETTE[s.projects.length % PALETTE.length], thingsId: null };
    s.projects.push(p);
    tagSelection(p.id);
    closePicker();
  }
  document.addEventListener('mousedown', e => {
    if (picker && !e.target.closest('.project-picker')) closePicker();
  });
  document.addEventListener('keydown', e => {
    if (
      e.altKey &&
      !e.ctrlKey &&
      !e.shiftKey &&
      (e.key === 'p' || e.key === 'P') &&
      onGrid() &&
      beta('projects') &&
      typeof selection !== 'undefined' &&
      selection.size
    ) {
      e.preventDefault();
      openProjectPicker();
    }
  });
  // Right-click menu: add "Tag with project…" under "Choose activity…".
  new MutationObserver(() => {
    const menu = document.getElementById('cell-context-menu');
    if (!menu || menu.dataset.projects || !beta('projects')) return;
    menu.dataset.projects = '1';
    const first = menu.querySelector('[data-context-action="assign"]');
    if (!first) return;
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'cell-menu-item';
    b.setAttribute('role', 'menuitem');
    b.innerHTML = `<span class="cell-menu-icon"><svg class="icon" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 8.6V3.2a.7.7 0 0 1 .7-.7h5.4l5 5a.7.7 0 0 1 0 1l-4.4 4.4a.7.7 0 0 1-1 0z"/><circle cx="5.6" cy="5.6" r="1"/></svg></span><span class="cell-menu-copy">Tag with project…</span><kbd>${esc(typeof shortcutLabel === 'function' ? shortcutLabel('Alt+P') : 'Alt+P')}</kbd>`;
    b.addEventListener('click', () => {
      const at = menu.getBoundingClientRect();
      closeCellContextMenu();
      openProjectPicker({ getBoundingClientRect: () => at });
    });
    first.after(b);
  }).observe(document.body, { childList: true });

  // Hours per project in a set of days.
  function projectHours(days) {
    const hours = new Map();
    for (const d of days)
      d.projects?.forEach((id, i) => {
        if (id && d.slots[i] && d.slots[i] !== 'X') hours.set(id, (hours.get(id) || 0) + 0.5);
      });
    return [...hours.entries()]
      .map(([id, h]) => ({ p: projectById(id), h }))
      .filter(x => x.p)
      .sort((a, b) => b.h - a.h);
  }
  function projectsPanel(days, title = 'Projects') {
    const rows = projectHours(days);
    if (!rows.length) return '';
    const max = rows[0].h;
    return `<section class="panel beta-panel"><div class="panel-head"><h2>${title}</h2><span class="panel-meta">tagged time</span></div><div class="rv-acts">${rows
      .slice(0, 10)
      .map(
        ({ p, h }) =>
          `<div class="rv-act"><span class="swatch" style="background:${esc(p.color)}"></span><span class="rv-act-name">${esc(p.name)}${p.thingsId ? ' <small class="pp-things">Things</small>' : ''}</span><i class="rv-act-bar"><b style="width:${((h / max) * 100).toFixed(1)}%;background:${esc(p.color)}"></b></i><strong>${h.toFixed(1)}<small>h</small></strong><span class="rv-act-d"></span></div>`,
      )
      .join('')}</div></section>`;
  }

  /* ================= Plan vs actual ================= */
  function planStats(days) {
    const now = new Date(),
      today = localDateKey(),
      nowSlot = now.getHours() * 2 + Math.floor(now.getMinutes() / 30);
    const by = new Map();
    for (const d of days)
      d.plan?.forEach((code, i) => {
        if (!code || d.date > today || (d.date === today && i >= nowSlot)) return;
        const e = by.get(code) || { planned: 0, done: 0 };
        e.planned += 0.5;
        if (d.slots[i] === code) e.done += 0.5;
        by.set(code, e);
      });
    return [...by.entries()].map(([code, e]) => ({ code, ...e })).sort((a, b) => b.planned - a.planned);
  }
  function planPanel(days) {
    const rows = planStats(days);
    if (!rows.length) return '';
    const totalP = rows.reduce((n, r) => n + r.planned, 0),
      totalD = rows.reduce((n, r) => n + r.done, 0);
    return `<section class="panel beta-panel"><div class="panel-head"><h2>Plan vs actual</h2><span class="panel-meta">${totalD.toFixed(1)} of ${totalP.toFixed(1)} planned hours done · ${Math.round((totalD / (totalP || 1)) * 100)}%</span></div><div class="goal-list">${rows
      .slice(0, 8)
      .map(
        r =>
          `<div class="goal-row ${r.done >= r.planned ? 'is-met' : ''}"><div class="goal-head"><span class="goal-name"><span class="swatch" style="background:${colorOf(r.code)}"></span>${esc(cat(r.code)?.name || r.code)}</span><span class="goal-figures"><strong>${r.done.toFixed(1)}</strong> of ${r.planned.toFixed(1)} h planned</span></div><div class="goal-track"><i style="width:${Math.min(100, (r.done / r.planned) * 100).toFixed(1)}%;background:${colorOf(r.code)}"></i></div></div>`,
      )
      .join('')}</div></section>`;
  }

  /* ================= Grid overlays: project bands, plan markers ================= */
  function paintBands() {
    document.querySelectorAll('.proj-band, .plan-miss').forEach(el => el.remove());
    const s = S();
    if (!s || !onGrid()) return;
    const now = new Date(),
      today = localDateKey(),
      nowSlot = now.getHours() * 2 + Math.floor(now.getMinutes() / 30);
    const byDate = new Map(s.days.map(d => [d.date, d]));
    for (const row of document.querySelectorAll('.grid-row[data-grid-date]')) {
      const day = byDate.get(row.dataset.gridDate);
      if (!day) continue;
      if (beta('projects') && day.projects) {
        for (let i = 0; i < 48;) {
          const id = day.projects[i];
          if (!id) {
            i++;
            continue;
          }
          let j = i;
          while (j + 1 < 48 && day.projects[j + 1] === id) j++;
          const p = projectById(id);
          if (p) {
            const el = document.createElement('i');
            el.className = 'proj-band';
            el.style.setProperty('--c', p.color);
            el.style.left = `calc(var(--day-col) + var(--date-col) + var(--slot-w, var(--slot)) * ${i})`;
            el.style.width = `calc(var(--slot-w, var(--slot)) * ${j - i + 1})`;
            el.title = `${p.name} · ${slotTime(i)} – ${slotTime(j + 1)}`;
            row.appendChild(el);
          }
          i = j + 1;
        }
      }
      if (beta('planActual') && day.plan) {
        day.plan.forEach((code, i) => {
          if (!code || day.slots[i] === code || day.date > today || (day.date === today && i >= nowSlot)) return;
          const el = document.createElement('i');
          el.className = 'plan-miss';
          el.style.setProperty('--c', colorOf(code));
          el.style.left = `calc(var(--day-col) + var(--date-col) + var(--slot-w, var(--slot)) * ${i})`;
          el.title = `Planned: ${cat(code)?.name || code}`;
          row.appendChild(el);
        });
      }
    }
  }
  let queued = false;
  const queue = () => {
    if (!queued) {
      queued = true;
      requestAnimationFrame(() => {
        queued = false;
        paintBands();
        refreshAway();
      });
    }
  };
  const app = document.getElementById('app');
  if (app) new MutationObserver(queue).observe(app, { childList: true, subtree: false });
  // Repaint when the data changes; the 30-second timer only keeps the plan-vs-actual marks in step with the clock.
  window.addEventListener('chrono:edited', queue);
  window.addEventListener('chrono:history', queue);
  window.addEventListener('chrono:rows', queue); // more Range/Timeline rows loaded while scrolling
  setInterval(() => {
    if (!document.hidden && onGrid()) queue();
  }, 30000);
  window.addEventListener('chrono:ready', queue);

  // Overview and Weekly Review: add the Projects and Plan vs actual panels.
  onRendered(() => {
    const page = document.body.dataset.page,
      host = document.querySelector('.page-overview');
    if (!host || host.dataset.beta || !['dashboard', 'review'].includes(page) || !S()) return;
    host.dataset.beta = '1';
    let days = [];
    if (page === 'dashboard' && typeof viewDays === 'function') days = viewDays();
    if (page === 'review' && typeof reviewPeriod === 'function') days = reviewPeriod().days;
    const html = (beta('projects') ? projectsPanel(days) : '') + (beta('planActual') ? planPanel(days) : '');
    if (html) host.insertAdjacentHTML('beforeend', `<div class="grid overview-lower two beta-row">${html}</div>`);
  });

  // Things panel: an open to-do shows the time logged to its project this week.
  // Watches only the Things panel (it used to watch every change in the whole page).
  const thingsObserver = new MutationObserver(() => {
    if (!beta('projects')) return;
    const open = document.querySelector('.th-item.open .th-detail');
    if (!open || open.dataset.time) return;
    open.dataset.time = '1';
    const id = open.closest('.th-item')?.dataset.item,
      it =
        id &&
        [
          ...(window.ChronoThings?.view?.day || []),
          ...(window.ChronoThings?.view?.evening || []),
          ...(window.ChronoThings?.view?.inbox || []),
          ...(window.ChronoThings?.view?.upcoming || []).flatMap(g => g.items),
        ].find(x => x.id === id);
    const p = it?.projectId && S()?.projects.find(x => x.thingsId === it.projectId);
    if (!p) return;
    const week = typeof reviewWeek === 'function' ? reviewWeek(0).days : [];
    const h = projectHours(week).find(x => x.p.id === p.id)?.h || 0;
    open.insertAdjacentHTML(
      'afterbegin',
      `<div class="th-logged"><i style="background:${esc(p.color)}"></i>${h.toFixed(1)} h logged to ${esc(p.name)} this week</div>`,
    );
  });
  {
    const attach = () => {
      const panel = document.getElementById('things-panel');
      if (panel && !panel.dataset.betaObserved) {
        panel.dataset.betaObserved = '1';
        thingsObserver.observe(panel, { childList: true, subtree: true });
      }
      return !!panel;
    };
    if (!attach()) {
      const waitPanel = setInterval(() => {
        if (attach()) clearInterval(waitPanel);
      }, 2000);
    }
  }

  /* ================= Smart fill ================= */
  // For an empty, past selection: the activity you most often log at those
  // half-hours on that weekday over the last 8 weeks (if it's a clear habit).
  let lastSig = '',
    chip = null;
  function suggestionFor(cells) {
    const s = S(),
      byDate = new Map(s.days.map(d => [d.date, d])),
      votes = new Map();
    let samples = 0;
    for (const { day, index } of cells) {
      const base = new Date(`${day.date}T12:00:00`);
      for (let w = 1; w <= 8; w++) {
        const d = new Date(base);
        d.setDate(d.getDate() - 7 * w);
        const v = byDate.get(localDateKey(d))?.slots[index];
        if (v && v !== 'X') {
          votes.set(v, (votes.get(v) || 0) + 1);
          samples++;
        }
      }
    }
    const best = [...votes.entries()].sort((a, b) => b[1] - a[1])[0];
    return best && samples >= 3 && best[1] / samples >= 0.5 ? { code: best[0], share: best[1] / samples } : null;
  }
  // Checked when the selection can have changed (a click, a key, a redraw), not on a timer.
  let smartQueued = false;
  const smartCheck = () => {
    if (!smartQueued) {
      smartQueued = true;
      requestAnimationFrame(() => {
        smartQueued = false;
        smartFill();
      });
    }
  };
  for (const type of ['pointerup', 'keyup']) document.addEventListener(type, smartCheck, true);
  window.addEventListener('chrono:rendered', smartCheck);
  window.addEventListener('chrono:edited', smartCheck);
  function smartFill() {
    if (!beta('smartFill') || !onGrid() || typeof selection === 'undefined') {
      chip?.remove();
      chip = null;
      lastSig = '';
      return;
    }
    const sig = [...selection].sort().join(',');
    if (sig === lastSig) return;
    lastSig = sig;
    chip?.remove();
    chip = null;
    if (!selection.size || selection.size > 24) return;
    const cells = selectedCells();
    const today = localDateKey(),
      nowSlot = new Date().getHours() * 2 + Math.floor(new Date().getMinutes() / 30);
    if (
      !cells.every(
        ({ day, index }) => !day.slots[index] && (day.date < today || (day.date === today && index <= nowSlot)),
      )
    )
      return;
    const s = suggestionFor(cells);
    if (!s) return;
    const bar = document.querySelector('.tracker-toolbar .toolbar-spacer');
    if (!bar) return;
    chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'smart-fill';
    chip.innerHTML = `<i style="background:${colorOf(s.code)}"></i>Usually <b>${esc(cat(s.code)?.name || s.code)}</b><span>${Math.round(s.share * 100)}%</span>`;
    chip.title = 'What you most often log at this time on this weekday. Click to log it.';
    chip.addEventListener('click', () => {
      assignSelection(s.code);
      chip?.remove();
      chip = null;
    });
    bar.after(chip);
  }

  /* ================= Idle detection ================= */
  // Polls how long Windows has seen no input. Coming back after the chosen
  // time away offers to log that stretch (nothing is logged unless you choose).
  let awayStart = null,
    lastTick = Date.now(),
    banner = null,
    awayRange = null;
  function dismissAway() {
    banner?.remove();
    banner = null;
    awayRange = null;
  }
  // The tracker has one cell per wall-clock half-hour, including on DST days.
  // Keep both dates of an overnight absence, but only offer complete, empty cells.
  function awayCells() {
    const s = S();
    if (!s || !awayRange) return [];
    const { from, to } = awayRange,
      halfHour = 1800000;
    const elapsed = (from.getMinutes() % 30) * 60000 + from.getSeconds() * 1000 + from.getMilliseconds();
    const byDate = new Map(s.days.map(day => [day.date, day])),
      cells = new Map();
    // Walk real, complete half-hours, then map to local cells. Spring's skipped
    // hour contributes no cells; fall's repeated hour contributes each cell once.
    for (let at = from.getTime() + (elapsed ? halfHour - elapsed : 0); at + halfHour <= to.getTime(); at += halfHour) {
      const clock = new Date(at),
        date = localDateKey(clock),
        day = byDate.get(date);
      const index = clock.getHours() * 2 + Math.floor(clock.getMinutes() / 30),
        key = `${date}|${index}`;
      if (day && !day.slots[index]) cells.set(key, { day, index, key });
    }
    return [...cells.values()].sort((a, b) => a.day.date.localeCompare(b.day.date) || a.index - b.index);
  }
  function refreshAway() {
    if (!beta('idle')) {
      awayStart = null;
      dismissAway();
      return;
    }
    if (!awayRange) return;
    const cells = awayCells();
    if (!cells.length) {
      dismissAway();
      return;
    }
    const s = S(),
      first = cells[0],
      last = cells[cells.length - 1];
    const sleep = s.categories.find(c => c.active && /sleep/i.test(c.name));
    const unplanned = s.categories.find(c => c.active && /unplanned/i.test(c.name));
    const hrs = (cells.length / 2).toFixed(1).replace(/\.0$/, '');
    const overnight = first.day.date !== last.day.date;
    const label = `${overnight ? first.day.date + ' ' : ''}${slotTime(first.index)} – ${overnight ? last.day.date + ' ' : ''}${slotTime(last.index + 1)}`;
    if (!banner) {
      banner = document.createElement('div');
      banner.className = 'idle-banner';
      document.body.appendChild(banner);
      banner.addEventListener('click', async e => {
        const v = e.target.closest('[data-idle]')?.dataset.idle;
        if (!v) return;
        e.stopPropagation();
        if (v === 'x') {
          dismissAway();
          return;
        }
        // Re-check at click time so logging a portion never overwrites it.
        const remaining = awayCells();
        if (!remaining.length) {
          dismissAway();
          return;
        }
        if (v === 'pick') {
          // The editor selects rectangles, so choose one contiguous empty run
          // rather than a bounding box that would include already logged cells.
          const first = remaining[0];
          let end = first.index;
          for (const cell of remaining.slice(1)) {
            if (cell.day.date !== first.day.date || cell.index !== end + 1) break;
            end = cell.index;
          }
          await selectSlots(first.day.date, first.index, end, { pick: true });
        } else {
          const changes = performEdit({
            label: 'Log away time',
            affectedKeys: remaining.map(cell => cell.key),
            apply: items => {
              for (const { day, index } of items) {
                if (day.slots[index]) continue;
                day.slots[index] = v;
                Core.ensureSecondarySlots(day)[index] = null;
                day.planned[index] = false;
              }
            },
          });
          if (changes.length) {
            Core.updateRecent(S(), v);
            toast(`${changes.length} block${changes.length === 1 ? '' : 's'} updated`);
          }
        }
      });
    }
    banner.innerHTML = `<span>You were away <b>${hrs} h</b> (${label}).</span>${sleep ? `<button data-idle="${esc(sleep.code)}">${esc(sleep.name)}</button>` : ''}${unplanned ? `<button data-idle="${esc(unplanned.code)}">${esc(unplanned.name)}</button>` : ''}<button data-idle="pick">Choose…</button><button class="x" data-idle="x" aria-label="Dismiss">×</button>`;
  }
  async function idleSeconds() {
    try {
      return tauri ? await tauri.core.invoke('idle_seconds') : 0;
    } catch {
      return 0;
    }
  }
  async function idleTick() {
    const now = Date.now(),
      gap = (now - lastTick) / 1000;
    lastTick = now;
    refreshAway();
    if (!beta('idle') || !S()) return;
    let idle = await idleSeconds();
    if (gap > 600) idle = Math.max(idle, gap); // the PC was asleep
    const limit = (S().preferences.beta.idleMinutes || 120) * 60;
    if (idle >= 15 * 60 && !awayStart) awayStart = now - idle * 1000;
    if (idle < 60 && awayStart) {
      const from = awayStart;
      awayStart = null;
      if ((now - from) / 1000 >= limit) offerAway(new Date(from), new Date(now));
    }
  }
  function offerAway(from, to) {
    dismissAway();
    awayRange = { from, to };
    refreshAway();
  }
  setInterval(idleTick, 60 * 1000);

  window.ChronoBeta = { openProjectPicker, projectsPanel, planPanel, refresh: queue, refreshAway };
})();
