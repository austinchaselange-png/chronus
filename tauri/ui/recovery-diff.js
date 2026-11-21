'use strict';

// Settings › Backups › What changed (1.0.3). Each recovery point gets a button
// that shows how your tracker now differs from it: half-hours gained or lost per
// activity, the days touched, notes, moods and activity definitions. Restoring a
// point shows the same list first ("restoring undoes these changes").
(function () {
  const tauri = window.__TAURI__;
  const esc = v =>
    String(v ?? '').replace(
      /[&<>"']/g,
      ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch],
    );
  const h = cells => {
    const n = cells / 2;
    return `${n % 1 ? n.toFixed(1) : n} h`;
  };
  const signed = cells => `${cells > 0 ? '+' : '−'}${h(Math.abs(cells))}`;
  const day = d =>
    new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  const nameOf = (code, diff) =>
    diff.activities.find(a => a.code === code)?.name || (typeof cat === 'function' ? cat(code)?.name : null) || code;

  /** Plain lines describing `diff` (from recovery_compare). */
  function describe(diff) {
    const c = diff.comparison || {},
      lines = [];
    if (
      !diff.dayCount &&
      !diff.categories.added.length &&
      !diff.categories.removed.length &&
      !diff.categories.changed.length &&
      !diff.notes.added &&
      !diff.notes.removed &&
      !diff.notes.edited &&
      !diff.moodDays
    )
      return ['Nothing differs: this recovery point holds the same tracker as now.'];
    if (diff.dayCount)
      lines.push(
        `${diff.dayCount} day${diff.dayCount === 1 ? '' : 's'} differ${diff.dayCount === 1 ? 's' : ''}${diff.firstDate ? `, ${day(diff.firstDate)}${diff.lastDate && diff.lastDate !== diff.firstDate ? ` – ${day(diff.lastDate)}` : ''}` : ''}: ${(c.slotChanges || 0).toLocaleString()} half-hour${c.slotChanges === 1 ? '' : 's'} changed${c.secondarySlotChanges ? `, ${c.secondarySlotChanges} secondary` : ''}${c.withChanges ? `, ${c.withChanges} “with”` : ''}.`,
      );
    if (diff.activities.length) {
      lines.push('', 'Per activity (then → now):');
      for (const a of diff.activities.slice(0, 10))
        lines.push(`  • ${a.name}: ${h(a.before)} → ${h(a.after)} (${signed(a.delta)})`);
      if (diff.activities.length > 10) lines.push(`  • and ${diff.activities.length - 10} more`);
    }
    const n = diff.notes;
    if (n.added || n.removed || n.edited)
      lines.push(
        '',
        `Notes: ${[n.added && `${n.added} added`, n.edited && `${n.edited} edited`, n.removed && `${n.removed} removed`].filter(Boolean).join(', ')}.`,
      );
    if (diff.moodDays) lines.push(`Mood changed on ${diff.moodDays} day${diff.moodDays === 1 ? '' : 's'}.`);
    const k = diff.categories;
    if (k.added.length || k.removed.length || k.changed.length) {
      lines.push('', 'Activities:');
      for (const a of k.added) lines.push(`  • added ${a.name} (${a.code})`);
      for (const a of k.removed) lines.push(`  • removed ${a.name} (${a.code})`);
      for (const a of k.changed) {
        const what = [];
        if (a.from.name !== a.to.name) what.push(`renamed “${a.from.name}” → “${a.to.name}”`);
        if (a.from.group !== a.to.group) what.push(`group ${a.from.group} → ${a.to.group}`);
        if (a.from.color !== a.to.color) what.push('colour');
        if (a.from.active !== a.to.active) what.push(a.to.active === false ? 'hidden' : 'shown');
        lines.push(`  • ${a.code}: ${what.join(', ')}`);
      }
    }
    if (diff.days.length) {
      lines.push('', 'Days (newest first):');
      for (const d of diff.days.slice(0, 12))
        lines.push(
          `  • ${day(d.date)}: ${d.cells} half-hour${d.cells === 1 ? '' : 's'}${d.moves.length ? ` (${d.moves.map(m => `${nameOf(m.code, diff)} ${signed(m.delta)}`).join(', ')})` : ''}`,
        );
      if (diff.dayCount > 12) lines.push(`  • and ${diff.dayCount - 12} more days`);
    }
    return lines;
  }

  async function compare(id) {
    return tauri.core.invoke('recovery_compare', { revisionId: id, against: null });
  }

  async function show(id) {
    try {
      const diff = await compare(id);
      await showDialog({
        title: 'What changed since this recovery point',
        message: 'How your tracker now differs from it.',
        detail: describe(diff).join('\n'),
        actions: [{ label: 'Done', value: true, role: 'default' }],
      });
    } catch (e) {
      toast(String(e?.message || e));
    }
  }

  // A "What changed" button on every valid recovery point.
  function arm() {
    const panel = document.getElementById('recovery-panel');
    if (!panel || !tauri) return;
    panel.querySelectorAll('.rv-actions').forEach(actions => {
      const restore = actions.querySelector('[data-recovery-action="restore"]');
      if (!restore || actions.querySelector('[data-rv-diff]')) return;
      restore.insertAdjacentHTML(
        'beforebegin',
        `<button type="button" class="button small" data-rv-diff="${esc(restore.dataset.revisionId)}" title="See how your tracker now differs from this point">What changed</button>`,
      );
    });
  }
  new MutationObserver(arm).observe(document.body, { childList: true, subtree: false });
  const watchPanel = () => {
    const p = document.getElementById('recovery-panel');
    if (p && !p.dataset.rvWatch) {
      p.dataset.rvWatch = '1';
      new MutationObserver(arm).observe(p, { childList: true, subtree: true });
      arm();
    }
  };
  if (typeof onRendered === 'function') onRendered(watchPanel);

  document.addEventListener(
    'click',
    async e => {
      const diffBtn = e.target.closest?.('[data-rv-diff]');
      if (diffBtn) {
        show(diffBtn.dataset.rvDiff);
        return;
      }
      // Before a restore: what it would undo.
      const restore = e.target.closest?.('#recovery-panel [data-recovery-action="restore"]');
      if (!restore || !tauri) return;
      if (restore.dataset.previewed === '1') {
        delete restore.dataset.previewed;
        return;
      }
      e.preventDefault();
      e.stopImmediatePropagation();
      let lines;
      try {
        lines = describe(await compare(restore.dataset.revisionId));
      } catch {
        lines = ['Chronus couldn’t compare this point with your tracker.'];
      }
      const go = await showDialog({
        title: 'Restoring undoes these changes',
        message:
          'Your tracker goes back to this recovery point. Your current tracker is kept as a recovery point first.',
        detail: lines.join('\n'),
        tone: 'warning',
        actions: [
          { label: 'Cancel', value: false, role: 'cancel' },
          { label: 'Continue…', value: true, role: 'default' },
        ],
      });
      if (!go) return;
      restore.dataset.previewed = '1';
      restore.click();
    },
    true,
  );

  window.ChronoRecoveryDiff = { describe, show };
})();
