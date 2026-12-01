'use strict';

// Recurring planned blocks: "Gym, Mon/Wed/Fri, 6:00–7:30 PM". They show as
// dashed ghosts on empty cells of the grid. Click the ✓ pill to log one,
// Alt+click (or the × on it) to skip that date. Nothing is logged by itself.
// Manage them in Settings › Recurring, or right-click › Repeat this….
(function () {
  const $ = (s, r = document) => r.querySelector(s);
  const esc = v =>
    String(v ?? '').replace(
      /[&<>"']/g,
      ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch],
    );
  const S = () => (typeof state !== 'undefined' && state?.days ? state : null);
  const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const slotTime = i => {
    return (
      window.TimeTrackerCore?.clockText ||
      (n => `${Math.floor(n / 60) % 12 || 12}:${String(n % 60).padStart(2, '0')} ${n % 1440 < 720 ? 'AM' : 'PM'}`)
    )(i * 30);
  };
  const colorOf = code => (typeof uiColor === 'function' ? uiColor(cat(code)?.color) : null) || '#8e8e93';
  const list = () => S()?.recurring || [];

  // Which blocks apply to a date.
  function blocksOn(date) {
    const wd = new Date(`${date}T12:00:00`).getDay();
    return list().filter(
      r =>
        !r.paused &&
        r.days?.includes(wd) &&
        (!r.start || date >= r.start) &&
        (!r.end || date <= r.end) &&
        !(r.skip || []).includes(date) &&
        cat(r.code),
    );
  }

  function paint() {
    document.querySelectorAll('.rec-ghost, .rec-pill').forEach(el => el.remove());
    const s = S();
    if (!s || !list().length || !['tracker', 'monthly', 'range'].includes(document.body.dataset.page)) return;
    const byDate = new Map(s.days.map(d => [d.date, d]));
    for (const row of document.querySelectorAll('.grid-row[data-grid-date]')) {
      const date = row.dataset.gridDate,
        day = byDate.get(date);
      for (const r of blocksOn(date)) {
        const empty = [];
        for (let i = r.from; i <= r.to; i++) if (!day?.slots[i]) empty.push(i);
        if (!empty.length) continue;
        // One ghost per run of empty cells.
        for (let k = 0; k < empty.length;) {
          let j = k;
          while (j + 1 < empty.length && empty[j + 1] === empty[j] + 1) j++;
          const g = document.createElement('i');
          g.className = 'rec-ghost';
          g.style.setProperty('--c', colorOf(r.code));
          g.style.left = `calc(var(--day-col) + var(--date-col) + var(--slot-w, var(--slot)) * ${empty[k]})`;
          g.style.width = `calc(var(--slot-w, var(--slot)) * ${empty[j] - empty[k] + 1})`;
          row.appendChild(g);
          k = j + 1;
        }
        const pill = document.createElement('button');
        pill.type = 'button';
        pill.className = 'rec-pill';
        pill.style.setProperty('--c', colorOf(r.code));
        pill.style.left = `calc(var(--day-col) + var(--date-col) + var(--slot-w, var(--slot)) * ${empty[0]} + 2px)`;
        pill.dataset.rec = r.id;
        pill.dataset.date = date;
        pill.title = `${cat(r.code).name} · ${slotTime(r.from)} – ${slotTime(r.to + 1)} (repeats)\nClick to log · Alt+click to skip this day`;
        pill.innerHTML = `✓<span class="x" data-skip>×</span>`;
        row.appendChild(pill);
      }
    }
  }
  document.addEventListener(
    'click',
    async e => {
      const pill = e.target.closest('.rec-pill');
      if (!pill) return;
      e.preventDefault();
      e.stopPropagation();
      const r = list().find(x => x.id === pill.dataset.rec),
        date = pill.dataset.date;
      if (!r) return;
      if (e.altKey || e.target.closest('[data-skip]')) {
        r.skip = [...new Set([...(r.skip || []), date])].slice(-200);
        save();
        paint();
        toast(`Skipped ${cat(r.code)?.name} on ${date}`);
        return;
      }
      const day = S().days.find(d => d.date === date);
      let a = r.from;
      while (a <= r.to && day?.slots[a]) a++;
      if (a > r.to) return;
      // Log only the empty cells: select the full block, then drop filled ones.
      if (await selectSlots(date, r.from, r.to)) {
        for (const k of [...selection]) {
          const i = Number(k.split('|')[1]);
          if (day?.slots[i]) selection.delete(k);
        }
        assignSelection(r.code);
        paint();
      }
    },
    true,
  );
  document.addEventListener(
    'mousedown',
    e => {
      if (e.target.closest('.rec-pill')) e.stopPropagation();
    },
    true,
  );

  let queued = false;
  const queue = () => {
    if (!queued) {
      queued = true;
      requestAnimationFrame(() => {
        queued = false;
        paint();
      });
    }
  };
  onRendered(queue);
  // Recurring blocks depend only on the data and the date: repaint on edits, not on a timer.
  window.addEventListener('chrono:edited', queue);
  window.addEventListener('chrono:history', queue);
  window.addEventListener('chrono:rows', queue); // more Range/Timeline rows loaded while scrolling
  window.addEventListener('chrono:ready', queue);

  /* ---------- Editor ---------- */
  function editor(r, onDone) {
    const s = S(),
      isNew = !r;
    r = r
      ? { ...r }
      : {
          id: 'r' + Math.random().toString(36).slice(2, 10),
          code: s.categories.find(c => c.active && c.code !== 'X')?.code,
          days: [1, 2, 3, 4, 5],
          from: 18,
          to: 19,
          start: localDateKey(),
          end: null,
          paused: false,
          skip: [],
        };
    const times = sel =>
      Array.from(
        { length: 49 },
        (_, i) => `<option value="${i}" ${i === sel ? 'selected' : ''}>${slotTime(i)}</option>`,
      ).join('');
    const box = document.createElement('div');
    box.className = 'rec-modal';
    box.innerHTML = `<form class="rec-card"><h2>${isNew ? 'New recurring block' : 'Edit recurring block'}</h2>
      <label>Activity<select name="code">${s.categories
        .filter(c => c.active && c.code !== 'X')
        .map(c => `<option value="${esc(c.code)}" ${c.code === r.code ? 'selected' : ''}>${esc(c.name)}</option>`)
        .join('')}</select></label>
      <div class="rec-days">${WD.map((d, i) => `<label><input type="checkbox" name="d${i}" ${r.days.includes(i) ? 'checked' : ''}><span>${d}</span></label>`).join('')}</div>
      <div class="rec-two"><label>From<select name="from">${times(r.from)}</select></label><label>To<select name="to">${times(r.to + 1)}</select></label></div>
      <div class="rec-two"><label>Starts<input type="date" name="start" value="${esc(r.start || '')}"></label><label>Ends<input type="date" name="end" value="${esc(r.end || '')}" placeholder="Never"></label></div>
      ${r.skip?.length ? `<p class="rec-note">${r.skip.length} skipped day${r.skip.length === 1 ? '' : 's'} <button type="button" class="button small" data-unskip>Clear</button></p>` : ''}
      <div class="rec-actions">${isNew ? '' : '<button type="button" class="button danger" data-del>Delete</button>'}<span></span><button type="button" class="button" data-cancel>Cancel</button><button class="button primary">Save</button></div></form>`;
    document.body.appendChild(box);
    const f = $('form', box),
      close = () => box.remove();
    box.addEventListener('mousedown', e => {
      if (e.target === box) close();
    });
    box.addEventListener('keydown', e => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        close();
      }
    });
    $('[data-cancel]', box).onclick = close;
    $('[data-unskip]', box)?.addEventListener('click', e => {
      r.skip = [];
      e.target.closest('.rec-note').remove();
    });
    $('[data-del]', box)?.addEventListener('click', () => {
      s.recurring = s.recurring.filter(x => x.id !== r.id);
      save();
      close();
      paint();
      onDone?.();
      toast('Recurring block deleted');
    });
    f.addEventListener('submit', e => {
      e.preventDefault();
      const from = Number(f.from.value),
        to = Number(f.to.value) - 1,
        days = WD.map((_, i) => i).filter(i => f[`d${i}`].checked);
      if (to < from) {
        toast('End time must be after the start');
        return;
      }
      if (!days.length) {
        toast('Pick at least one day');
        return;
      }
      Object.assign(r, { code: f.code.value, days, from, to, start: f.start.value || null, end: f.end.value || null });
      const i = s.recurring.findIndex(x => x.id === r.id);
      if (i >= 0) s.recurring[i] = r;
      else s.recurring.push(r);
      save();
      close();
      paint();
      onDone?.();
      toast(isNew ? 'Recurring block added' : 'Recurring block saved');
    });
    f.code.focus();
  }

  // From a selection: same weekday and times.
  function fromSelection() {
    const cells = typeof selectedCells === 'function' ? selectedCells() : [];
    if (!cells.length) {
      editor(null);
      return;
    }
    const idx = cells.map(c => c.index),
      d = cells[0].day;
    const code = cells.map(c => c.day.slots[c.index] || c.day.plan?.[c.index]).find(Boolean);
    const s = S();
    const r = {
      id: 'r' + Math.random().toString(36).slice(2, 10),
      code: code && cat(code) ? code : s.categories.find(c => c.active && c.code !== 'X')?.code,
      days: [new Date(`${d.date}T12:00:00`).getDay()],
      from: Math.min(...idx),
      to: Math.max(...idx),
      start: d.date,
      end: null,
      paused: false,
      skip: [],
    };
    editor(r);
    $('.rec-card h2').textContent = 'New recurring block';
    $('.rec-card [data-del]')?.remove();
  }

  new MutationObserver(() => {
    const menu = document.getElementById('cell-context-menu');
    if (!menu || menu.dataset.recurring) return;
    menu.dataset.recurring = '1';
    const anchor = menu.querySelector('[data-context-action="assign"]');
    if (!anchor) return;
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'cell-menu-item';
    b.setAttribute('role', 'menuitem');
    b.innerHTML = `<span class="cell-menu-icon"><svg class="icon" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"><path d="M12.5 6A4.8 4.8 0 0 0 3.6 5M3.5 10a4.8 4.8 0 0 0 8.9 1"/><path d="M12.8 2.8V6H9.6M3.2 13.2V10h3.2"/></svg></span><span class="cell-menu-copy">Repeat this…</span>`;
    b.addEventListener('click', () => {
      closeCellContextMenu();
      fromSelection();
    });
    (menu.querySelectorAll('.cell-menu-item')[1] || anchor).after(b);
  }).observe(document.body, { childList: true });

  /* ---------- Settings › Recurring ---------- */
  function paneHTML() {
    const rows = list()
      .map(
        r =>
          `<div class="form-row rec-row ${r.paused ? 'is-paused' : ''}"><div class="form-label"><div><span class="swatch" style="background:${colorOf(r.code)}"></span>${esc(cat(r.code)?.name || r.code)}</div><div class="form-detail">${r.days.length === 7 ? 'Every day' : r.days.map(i => WD[i]).join(', ')} · ${slotTime(r.from)} – ${slotTime(r.to + 1)}${r.start ? ` · from ${esc(r.start)}` : ''}${r.end ? ` to ${esc(r.end)}` : ''}${r.skip?.length ? ` · ${r.skip.length} skipped` : ''}</div></div><div class="form-control"><input class="switch" type="checkbox" data-rec-on="${esc(r.id)}" ${r.paused ? '' : 'checked'} title="On / paused"><button class="button small" data-rec-edit="${esc(r.id)}">Edit</button></div></div>`,
      )
      .join('');
    return `<div class="settings-group"><div class="section-title-row"><h2>Recurring blocks</h2><button class="button small" id="rec-add">${typeof icon === 'function' ? icon('plus', 14) : '+'} Add Block</button></div><div class="form-group" id="rec-list">${rows || '<div class="form-row"><div class="form-label"><div>No recurring blocks yet</div><div class="form-detail">Add one here, or select time on the Timeline and right-click › Repeat this….</div></div></div>'}</div><p class="section-foot">They show as dashed blocks on empty time. Click ✓ to log one, × to skip that day. Switch one off to pause it.</p></div>`;
  }
  function bindPane() {
    const pane = document.querySelector('[data-pane="recurring"]');
    if (!pane || pane.dataset.bound) return;
    pane.dataset.bound = '1';
    const redraw = () => {
      pane.innerHTML = paneHTML();
    };
    pane.addEventListener('click', e => {
      if (e.target.closest('#rec-add')) editor(null, redraw);
      const id = e.target.closest('[data-rec-edit]')?.dataset.recEdit;
      if (id)
        editor(
          list().find(r => r.id === id),
          redraw,
        );
    });
    pane.addEventListener('change', e => {
      const id = e.target.dataset.recOn,
        r = id && list().find(x => x.id === id);
      if (r) {
        r.paused = !e.target.checked;
        save();
        redraw();
        paint();
      }
    });
  }
  onRendered(bindPane);

  window.ChronoRecurring = { paneHTML, editor, fromSelection, blocksOn, refresh: queue };
})();
