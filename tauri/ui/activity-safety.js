'use strict';

// Settings › Activities safety (1.0.3).
//  • reviewChanges: before Settings saves, lists every activity whose code, name or
//    group changes while it already has logged cells, and asks whether those past
//    cells should change too ("Keep past cells" leaves the old activity, hidden, on
//    its history and gives the edited one a new code).
//  • "Fix past cells": move or swap cells between activities (all history or a date
//    range) and turn codes that are no longer activities back into one. Every change
//    is one undoable edit, and the backend keeps a protected recovery point first.
(function () {
  const $ = (s, r = document) => r.querySelector(s);
  const esc = v =>
    String(v ?? '').replace(
      /[&<>"']/g,
      ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch],
    );
  const S = () => (typeof state !== 'undefined' && state?.days ? state : null);
  const fmtDate = d =>
    new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  const halfHours = n => `${n.toLocaleString()} half-hour${n === 1 ? '' : 's'} (${(n / 2).toLocaleString()} h)`;

  /** Cells that use `code` (primary, secondary or "with"), and the dates they span. */
  function usage(code, days = S()?.days || []) {
    let primary = 0,
      secondary = 0,
      company = 0,
      first = null,
      last = null;
    for (const d of days) {
      let here = 0;
      for (let i = 0; i < 48; i++) {
        if (d.slots[i] === code) {
          primary++;
          here++;
        }
        if (d.secondarySlots?.[i] === code) {
          secondary++;
          here++;
        }
        if (d.withSlots?.[i] === code) {
          company++;
          here++;
        }
      }
      if (here) {
        if (!first || d.date < first) first = d.date;
        if (!last || d.date > last) last = d.date;
      }
    }
    return { primary, secondary, company, cells: primary + secondary + company, first, last };
  }

  /** Codes in the tracker's days that aren't an activity (left over from old renames). */
  function orphanCodes(s = S()) {
    if (!s) return [];
    const known = new Set(s.categories.map(c => c.code)),
      found = new Map();
    for (const d of s.days)
      for (let i = 0; i < 48; i++)
        for (const v of [d.slots[i], d.secondarySlots?.[i], d.withSlots?.[i]]) {
          if (v == null || v === '' || known.has(v)) continue;
          const f = found.get(v) || { code: v, cells: 0, first: d.date, last: d.date };
          f.cells++;
          if (d.date < f.first) f.first = d.date;
          if (d.date > f.last) f.last = d.date;
          found.set(v, f);
        }
    return [...found.values()].sort((a, b) => b.cells - a.cells);
  }

  /**
   * Points every stored reference to an activity code (or group) at its new value, so a
   * rename or swap in Settings reaches the rules and plans that name it, not only the cells:
   * recurring blocks, calendar rules, app rules, limits, activity goals and, when `plans`
   * is true, the time-blocking plan in each day. `codes` and `groups` are Maps old → new,
   * applied all at once so a swap (4 ↔ 4b) swaps instead of merging.
   */
  function remapReferences(s, codes, { plans = true, groups = null } = {}) {
    if (!s) return;
    const code = v => (v != null && codes?.has(v) ? codes.get(v) : v);
    const group = v => (v != null && groups?.has(v) ? groups.get(v) : v);
    for (const r of s.recurring || []) if (r) r.code = code(r.code);
    for (const r of s.calendarRules || []) if (r) r.code = code(r.code);
    for (const g of s.goals?.activityTargets || []) if (g) g.code = code(g.code);
    const beta = s.preferences?.beta;
    if (beta) {
      if (Array.isArray(beta.appRules)) beta.appRules = beta.appRules.map(r => (r ? { ...r, code: code(r.code) } : r));
      if (Array.isArray(beta.limitRules))
        beta.limitRules = beta.limitRules.map(r => {
          if (!r || typeof r.target !== 'string') return r;
          const [kind, value] = r.target.split(/:(.*)/s);
          if (kind === 'code') return { ...r, target: `code:${code(value)}` };
          if (kind === 'group') return { ...r, target: `group:${group(value)}` };
          return r;
        });
    }
    if (plans && codes?.size) for (const d of s.days || []) if (Array.isArray(d.plan)) d.plan = d.plan.map(code);
  }

  function uniqueCode(base, taken) {
    const lower = new Set([...taken].map(c => String(c).toLowerCase()));
    const root = String(base || 'a').trim() || 'a';
    if (!lower.has(root.toLowerCase())) return root;
    for (let n = 2; n < 1000; n++) {
      const c = `${root}${n}`;
      if (!lower.has(c.toLowerCase())) return c;
    }
    return `${root}-${Date.now().toString(36)}`;
  }

  /**
   * old[i]: the code the activity in draft[i] had before (undefined for a new row).
   * Resolves to { cancelled } or { old, draft, retarget }.
   */
  async function reviewChanges(old, draft) {
    const s = S();
    if (!s) return { old, draft };
    const listed = [];
    draft.forEach((d, i) => {
      if (old[i] === undefined) return;
      const orig = s.categories.find(c => c.code === old[i]);
      if (!orig || orig.code === 'X') return;
      const what = [];
      if (orig.code !== d.code) what.push(`code ${orig.code} → ${d.code}`);
      if (orig.name !== d.name) what.push(`name “${orig.name}” → “${d.name}”`);
      if (orig.group !== d.group) what.push(`group ${orig.group} → ${d.group}`);
      if (!what.length) return;
      const use = usage(orig.code);
      if (use.cells) listed.push({ i, orig, d, what, use });
    });
    if (!listed.length) return { old, draft };
    // Two activities trading codes is almost never intended: say so plainly.
    const swaps = listed.filter(a => listed.some(b => b !== a && a.d.code === b.orig.code && b.d.code === a.orig.code));
    const lines = listed.map(
      x =>
        `• ${x.orig.name} (${x.orig.code}): ${x.what.join(', ')}\n   ${halfHours(x.use.cells)} logged, ${fmtDate(x.use.first)} – ${fmtDate(x.use.last)}`,
    );
    const detail = `${lines.join('\n')}${swaps.length ? `\n\n⚠ ${swaps.map(x => x.orig.name).join(' and ')} would swap their past cells with each other.` : ''}`;
    const choice = await showDialog({
      title: 'Change activities you have already logged?',
      message:
        'These changes also change how your past cells read. “Keep past cells” leaves your history exactly as it is and starts a new activity for the change.',
      detail,
      tone: 'warning',
      actions: [
        { label: 'Cancel', value: 'cancel', role: 'cancel' },
        { label: 'Change past cells too', value: 'apply', role: 'destructive' },
        { label: 'Keep past cells', value: 'keep', role: 'default' },
      ],
    });
    if (choice === 'apply') return { old, draft };
    if (choice !== 'keep') return { cancelled: true };
    // Keep: the original activity stays on its history (hidden from the pickers); the
    // edit becomes a new activity right after it, with a code nothing else uses.
    const keptIdx = new Set(listed.map(x => x.i));
    const nextOld = [],
      nextDraft = [],
      retarget = new Map();
    const taken = new Set(draft.map((d, i) => (keptIdx.has(i) ? old[i] : d.code)));
    draft.forEach((d, i) => {
      if (!keptIdx.has(i)) {
        nextOld.push(old[i]);
        nextDraft.push(d);
        return;
      }
      const orig = s.categories.find(c => c.code === old[i]);
      nextOld.push(old[i]);
      nextDraft.push({ ...orig, active: false });
      const code = uniqueCode(d.code === orig.code ? orig.code : d.code, taken);
      taken.add(code);
      nextOld.push(undefined);
      nextDraft.push({ ...d, code, notes: '' });
      retarget.set(orig.code, code);
    });
    if (new Set(nextDraft.map(c => c.code.toLowerCase())).size !== nextDraft.length) {
      await alertDialog(
        'Activity codes must be unique',
        'Keeping the past cells would leave two activities with the same code. Change one of them, then save again.',
      );
      return { cancelled: true };
    }
    return { old: nextOld, draft: nextDraft, retarget };
  }

  /* ---------- Fix past cells (Settings › Activities) ---------- */

  function cellsToMove({ from, to, mode, start, end, secondary }) {
    const s = S(),
      keys = [];
    for (const d of s.days) {
      if ((start && d.date < start) || (end && d.date > end)) continue;
      for (let i = 0; i < 48; i++) {
        const p = d.slots[i],
          q = d.secondarySlots?.[i],
          w = d.withSlots?.[i];
        const hit = v => v === from || (mode === 'swap' && v === to);
        if (hit(p) || (secondary && (hit(q) || hit(w)))) keys.push(`${d.date}|${i}`);
      }
    }
    return keys;
  }

  function applyMove(opts) {
    const { from, to, mode, secondary } = opts;
    const swap = v => (v === from ? to : mode === 'swap' && v === to ? from : v);
    const keys = cellsToMove(opts);
    if (!keys.length) return 0;
    const changes = performEdit({
      label: mode === 'swap' ? 'Swap activity cells' : 'Move activity cells',
      affectedKeys: keys,
      apply: items => {
        for (const { day, index } of items) {
          const p = swap(day.slots[index]);
          day.slots[index] = p;
          const sec = Core.ensureSecondarySlots(day);
          let q = secondary ? swap(sec[index]) : sec[index];
          if (q && (q === p || !p || p === 'X')) q = null;
          sec[index] = q ?? null;
          const w = Core.withAt(day, index),
            company = secondary ? swap(w) : w;
          if (w !== null || company !== null) Core.setWith(day, index, company);
        }
      },
    });
    return changes.length;
  }

  function options(selected, includeHidden = true) {
    const s = S();
    return s.categories
      .filter(c => c.code !== 'X' && (includeHidden || c.active))
      .map(
        c =>
          `<option value="${esc(c.code)}" ${c.code === selected ? 'selected' : ''}>${esc(c.name)} (${esc(c.code)})${c.active ? '' : ' · hidden'}</option>`,
      )
      .join('');
  }

  function cardHTML() {
    const s = S();
    const first = s.categories.find(c => c.code !== 'X');
    const orphans = orphanCodes(s);
    const orphanRows = orphans
      .map(
        o =>
          `<div class="form-row" data-orphan="${esc(o.code)}"><div class="form-label"><div>Code “${esc(o.code)}” isn’t an activity</div><div class="form-detail">${halfHours(o.cells)}, ${fmtDate(o.first)} – ${fmtDate(o.last)}. Left over from an earlier rename.</div></div><div class="form-control inline"><select class="at-orphan-to" aria-label="Turn into">${options(first?.code)}</select><button type="button" class="button small" data-orphan-apply>Turn into</button></div></div>`,
      )
      .join('');
    return `<div class="settings-group" id="activity-tools"><h2>Fix past cells</h2><div class="form-group">
      ${orphanRows}
      <div class="form-row at-move"><div class="form-label"><div>Move or swap cells</div><div class="form-detail" id="at-preview">Choose two activities.</div></div><div class="form-control at-controls">
        <select id="at-mode" aria-label="Move or swap"><option value="move">Move</option><option value="swap">Swap</option></select>
        <select id="at-from" aria-label="From activity">${options(first?.code)}</select>
        <span class="at-arrow" id="at-arrow">→</span>
        <select id="at-to" aria-label="To activity">${options(s.categories.filter(c => c.code !== 'X')[1]?.code)}</select>
      </div></div>
      <div class="form-row"><div class="form-label"><div>Dates</div><div class="form-detail">Leave empty for your whole history.</div></div><div class="form-control inline"><input type="date" id="at-start" aria-label="From date"> – <input type="date" id="at-end" aria-label="To date"></div></div>
      <div class="form-row"><div class="form-label"><div>Include secondary and “with” activities</div></div><div class="form-control"><input class="switch" type="checkbox" id="at-secondary" checked></div></div>
      <div class="form-row"><div class="form-label"><div>Afterwards, hide the activity cells were moved from</div><div class="form-detail">For merging two activities into one. Its history stays.</div></div><div class="form-control"><input class="switch" type="checkbox" id="at-hide"></div></div>
      <div class="form-row"><div class="form-label"></div><div class="form-control"><button type="button" class="button primary" id="at-apply">Apply…</button></div></div>
    </div><p class="section-foot">Fixes cells that ended up on the wrong activity, for example after an accidental rename. It is one edit: Ctrl+Z undoes it, and Chronus keeps a recovery point from just before it.</p></div>`;
  }

  function readForm() {
    const v = id => $(`#${id}`)?.value || '';
    return {
      mode: v('at-mode') === 'swap' ? 'swap' : 'move',
      from: v('at-from'),
      to: v('at-to'),
      start: v('at-start') || null,
      end: v('at-end') || null,
      secondary: $('#at-secondary')?.checked !== false,
      hide: $('#at-hide')?.checked === true,
    };
  }

  function preview() {
    const el = $('#at-preview');
    if (!el || !S()) return;
    const f = readForm();
    $('#at-arrow') && ($('#at-arrow').textContent = f.mode === 'swap' ? '⇄' : '→');
    if (!f.from || !f.to || f.from === f.to) {
      el.textContent = 'Choose two different activities.';
      return;
    }
    const n = cellsToMove(f).length;
    el.textContent = n
      ? `${halfHours(n)} would change${f.start || f.end ? ` between ${f.start ? fmtDate(f.start) : 'the start'} and ${f.end ? fmtDate(f.end) : 'today'}` : ' across your whole history'}.`
      : 'No cells to change.';
  }

  async function onApply() {
    const s = S(),
      f = readForm();
    if (!f.from || !f.to || f.from === f.to) return;
    if (typeof requireFullHistory === 'function' && !(await requireFullHistory('fixing past cells'))) return;
    const n = cellsToMove(f).length;
    if (!n) {
      toast('No cells to change');
      return;
    }
    const name = code => s.categories.find(c => c.code === code)?.name || code;
    const ok = await confirmDialog(
      f.mode === 'swap' ? `Swap ${name(f.from)} and ${name(f.to)}?` : `Move ${name(f.from)} to ${name(f.to)}?`,
      `${halfHours(n)} will change. You can undo this with Ctrl+Z, and a recovery point is kept first.`,
      f.mode === 'swap' ? 'Swap' : 'Move',
      true,
    );
    if (!ok) return;
    const changed = applyMove(f);
    if (f.hide && f.mode === 'move') {
      const c = s.categories.find(x => x.code === f.from);
      if (c && c.active) {
        c.active = false;
        save();
      }
    }
    toast(`${halfHours(changed)} changed`);
    render();
  }

  async function onOrphan(row) {
    const code = row.dataset.orphan,
      to = $('.at-orphan-to', row)?.value,
      s = S();
    if (!code || !to) return;
    if (typeof requireFullHistory === 'function' && !(await requireFullHistory('fixing past cells'))) return;
    const use = usage(code);
    if (
      !(await confirmDialog(
        `Turn “${code}” into ${s.categories.find(c => c.code === to)?.name || to}?`,
        `${halfHours(use.cells)} will change. You can undo this with Ctrl+Z.`,
        'Turn into',
      ))
    )
      return;
    const changed = applyMove({ from: code, to, mode: 'move', secondary: true });
    toast(`${halfHours(changed)} changed`);
    render();
  }

  function mount() {
    const pane = document.querySelector('[data-pane="activities"]');
    if (!pane || !S() || $('#activity-tools', pane)) return;
    pane.insertAdjacentHTML('beforeend', cardHTML());
    preview();
  }
  if (typeof onRendered === 'function') onRendered(mount);
  window.addEventListener('chrono:history', () => {
    $('#activity-tools')?.remove();
    mount();
  });
  document.addEventListener('change', e => {
    if (e.target.closest?.('#activity-tools')) preview();
  });
  document.addEventListener('input', e => {
    if (e.target.closest?.('#activity-tools') && e.target.type === 'date') preview();
  });
  document.addEventListener('click', e => {
    if (e.target.closest?.('#at-apply')) onApply();
    const orphan = e.target.closest?.('[data-orphan-apply]');
    if (orphan) onOrphan(orphan.closest('[data-orphan]'));
  });

  window.ChronoActivitySafety = { reviewChanges, usage, orphanCodes, uniqueCode, cellsToMove, remapReferences };
})();
