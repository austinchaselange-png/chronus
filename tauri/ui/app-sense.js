'use strict';

// Active-app suggestions (Beta, 1.0.3). While on, Chronus notes which app is in
// front each half-hour (Rust: activity_sense.rs, kept only on this PC, encrypted,
// 21 days). Rules such as "Code.exe → Work" or "chess.com → Chess" turn that into:
//  • a "From your apps" chip when you select empty past time, and
//  • Timeline › From apps…: a review of today's and yesterday's empty half-hours
//    that a rule matches, filled in one undoable edit when you say so.
// Nothing is ever logged without that click.
(function () {
  const tauri = window.__TAURI__;
  const $ = (s, r = document) => r.querySelector(s);
  const esc = v =>
    String(v ?? '').replace(
      /[&<>"']/g,
      ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch],
    );
  const S = () => (typeof state !== 'undefined' && state?.days ? state : null);
  const on = () => S()?.preferences?.beta?.appSense === true;
  const rules = () => (S()?.preferences?.beta?.appRules || []).filter(r => r && r.match && r.code);
  const setBeta = (k, v) => {
    state.preferences.beta = { ...(state.preferences.beta || {}), [k]: v };
    save();
  };
  const slotTime = i => {
    const h = Math.floor(i / 2),
      m = i % 2 ? '30' : '00';
    return new Date(2000, 0, 1, h, Number(m)).toLocaleTimeString([], {
      hour: 'numeric',
      minute: '2-digit',
      ...(window.TimeTrackerCore?.hourCycle?.() || {}),
    });
  };
  const cache = new Map(); // date -> { at, slots }

  function syncBackend() {
    if (tauri) tauri.core.invoke('app_sense_set', { enabled: on() }).catch(() => {});
  }
  window.addEventListener('chrono:ready', syncBackend);

  async function samples(date) {
    const hit = cache.get(date);
    if (hit && Date.now() - hit.at < 60000) return hit.slots;
    let slots = {};
    try {
      slots = (await tauri.core.invoke('app_sense_get', { from: date, to: date }))[date] || {};
    } catch {}
    cache.set(date, { at: Date.now(), slots });
    return slots;
  }

  /** The rule for one half-hour's apps: the most-used app that a rule matches. */
  function match(apps) {
    for (const a of apps || []) {
      const hay = `${a.app} ${a.title}`.toLowerCase();
      const r = rules().find(
        r => hay.includes(String(r.match).trim().toLowerCase()) && typeof cat === 'function' && cat(r.code),
      );
      if (r) return { code: r.code, app: a.app, title: a.title, rule: r.match };
    }
    return null;
  }

  /* ---------- chip for a selection ---------- */
  let chip = null,
    lastSig = '';
  async function check() {
    if (!on() || typeof selection === 'undefined' || !document.querySelector('.time-grid')) {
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
    if (!selection.size || selection.size > 48) return;
    const cells = selectedCells(),
      today = localDateKey(),
      now = new Date().getHours() * 2 + Math.floor(new Date().getMinutes() / 30);
    if (
      !cells.every(({ day, index }) => !day.slots[index] && (day.date < today || (day.date === today && index <= now)))
    )
      return;
    const votes = new Map();
    for (const { day, index } of cells) {
      const m = match((await samples(day.date))[index]);
      if (m) {
        const v = votes.get(m.code) || { n: 0, app: m.app };
        v.n++;
        votes.set(m.code, v);
      }
    }
    if (sig !== lastSig) return;
    const best = [...votes.entries()].sort((a, b) => b[1].n - a[1].n)[0];
    if (!best || best[1].n / cells.length < 0.6) return;
    const bar = document.querySelector('.tracker-toolbar .toolbar-spacer');
    if (!bar) return;
    chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'smart-fill app-sense-chip';
    chip.innerHTML = `<i style="background:${esc(cat(best[0])?.color || '#888')}"></i>Apps: <b>${esc(cat(best[0])?.name || best[0])}</b><span>${esc(best[1].app.replace(/\.exe$/i, ''))}</span>`;
    chip.title = 'What the apps you used then suggest (Settings › Beta › Active-app rules). Click to log it.';
    chip.addEventListener('click', () => {
      assignSelection(best[0]);
      chip?.remove();
      chip = null;
    });
    bar.after(chip);
  }
  let queued = false;
  const queue = () => {
    if (!queued) {
      queued = true;
      requestAnimationFrame(() => {
        queued = false;
        check();
      });
    }
  };
  for (const type of ['pointerup', 'keyup']) document.addEventListener(type, queue, true);
  window.addEventListener('chrono:rendered', queue);

  /* ---------- Timeline › From apps… ---------- */
  async function review() {
    if (!on()) return;
    const today = localDateKey(),
      yesterday = typeof addDaysKey === 'function' ? addDaysKey(today, -1) : today;
    const nowSlot = new Date().getHours() * 2 + Math.floor(new Date().getMinutes() / 30);
    const runs = [],
      unmatched = new Map();
    for (const date of [yesterday, today]) {
      const day = typeof dayByDate === 'function' ? dayByDate(date) : null;
      if (!day) continue;
      const slots = await samples(date);
      let run = null;
      for (let i = 0; i < 48; i++) {
        const past = date < today || i < nowSlot;
        const m = past && !day.slots[i] ? match(slots[i]) : null;
        if (past && !day.slots[i] && !m && slots[i]?.[0]) {
          const k = slots[i][0].app;
          unmatched.set(k, (unmatched.get(k) || 0) + 0.5);
        }
        if (m && run && run.code === m.code && run.to === i - 1 && run.date === date) {
          run.to = i;
          continue;
        }
        if (run) runs.push(run);
        run = m ? { date, from: i, to: i, code: m.code, app: m.app } : null;
      }
      if (run) runs.push(run);
    }
    if (!runs.length) {
      const hint = unmatched.size
        ? `\n\nApps without a rule: ${[...unmatched.entries()]
            .sort((a, b) => b[1] - a[1])
            .slice(0, 5)
            .map(([a, h]) => `${a} (${h} h)`)
            .join(', ')}. Add rules in Settings › Beta.`
        : '';
      await alertDialog(
        'Nothing to fill from your apps',
        `No empty half-hour from yesterday or today matches an app rule.${hint}`,
      );
      return;
    }
    const total = runs.reduce((n, r) => n + r.to - r.from + 1, 0);
    const lines = runs
      .map(
        r =>
          `${r.date === today ? 'Today' : 'Yesterday'} ${slotTime(r.from)} – ${slotTime(r.to + 1)}  ${cat(r.code)?.name || r.code}  (${r.app})`,
      )
      .join('\n');
    const ok = await showDialog({
      title: `Fill ${total / 2} h from your apps?`,
      message: 'Only empty half-hours are filled. Ctrl+Z undoes it.',
      detail: lines,
      actions: [
        { label: 'Cancel', value: false, role: 'cancel' },
        { label: 'Fill', value: true, role: 'default' },
      ],
    });
    if (!ok) return;
    const codeFor = new Map();
    for (const r of runs) for (let i = r.from; i <= r.to; i++) codeFor.set(`${r.date}|${i}`, r.code);
    const changes = performEdit({
      label: 'Fill from apps',
      affectedKeys: [...codeFor.keys()],
      apply: items => {
        for (const { key, day, index } of items) {
          if (day.slots[index]) continue;
          day.slots[index] = codeFor.get(key);
          Core.ensureSecondarySlots(day)[index] = null;
          day.planned[index] = false;
        }
      },
    });
    toast(`${changes.length / 2} h filled from your apps`);
  }
  onRendered(() => {
    const bar = document.querySelector('.tracker-toolbar .toolbar-spacer');
    if (!bar || !on() || document.querySelector('#app-sense-review') || document.body.dataset.page !== 'tracker')
      return;
    bar.insertAdjacentHTML(
      'beforebegin',
      '<button type="button" class="button small app-sense-review" id="app-sense-review" title="Fill empty time from the apps you used (Beta)">From apps…</button>',
    );
  });
  document.addEventListener('click', e => {
    if (e.target.closest?.('#app-sense-review')) review();
  });

  /* ---------- Settings › Beta ---------- */
  function ruleRows() {
    const opts = sel =>
      S()
        .categories.filter(c => c.active && c.code !== 'X')
        .map(c => `<option value="${esc(c.code)}" ${c.code === sel ? 'selected' : ''}>${esc(c.name)}</option>`)
        .join('');
    const list = S().preferences.beta?.appRules || [];
    return list
      .map(
        (r, i) =>
          `<div class="form-row as-row" data-as="${i}"><div class="form-control inline as-controls"><input class="as-match" value="${esc(r.match)}" placeholder="App or window title contains…" aria-label="App or window title contains"><span class="cr-arrow">→</span><select class="as-code" aria-label="Activity">${opts(r.code)}</select><button type="button" class="icon-button danger as-del" aria-label="Remove rule" title="Remove rule">✕</button></div></div>`,
      )
      .join('');
  }
  function paneHTML() {
    const b = S()?.preferences?.beta || {};
    const rows = b.appSense
      ? ruleRows() +
        `<div class="form-row"><div class="form-label"><div class="form-detail">For example <b>Code.exe</b> → Work, <b>chess.com</b> → Chess, <b>Netflix</b> → TV. The first matching rule wins.</div></div><div class="form-control inline"><button type="button" class="button small" id="as-add">${typeof icon === 'function' ? icon('plus', 14) : '+'} Add Rule</button><button type="button" class="button small" id="as-clear">Forget App History</button></div></div>`
      : '';
    return (
      `<div class="settings-group" id="beta-app-sense"><h2>Active apps</h2><div class="form-group">` +
      settingsRow(
        'Suggestions from the apps you use',
        'Notes which app is in front each half-hour, then suggests activities for empty time (a chip when you select empty time, and Timeline › From apps…). Stays on this PC, encrypted, kept 21 days; never synced or logged on its own.',
        `<input class="switch" type="checkbox" id="beta-app-sense-on" ${b.appSense ? 'checked' : ''}>`,
      ) +
      rows +
      '</div></div>'
    );
  }
  const redraw = () => {
    const old = $('#beta-app-sense');
    if (old) old.outerHTML = paneHTML();
  };
  document.addEventListener('change', e => {
    if (e.target.id === 'beta-app-sense-on') {
      setBeta('appSense', e.target.checked);
      syncBackend();
      if (e.target.checked && !(state.preferences.beta.appRules || []).length) setBeta('appRules', []);
      redraw();
      return;
    }
    const row = e.target.closest?.('[data-as]');
    if (!row) return;
    const list = [...(state.preferences.beta.appRules || [])],
      i = Number(row.dataset.as);
    list[i] = { match: $('.as-match', row).value.trim().slice(0, 80), code: $('.as-code', row).value };
    setBeta('appRules', list);
    cache.clear();
  });
  document.addEventListener('click', async e => {
    if (e.target.closest?.('#as-add')) {
      const first = S().categories.find(c => c.active && c.code !== 'X')?.code;
      setBeta('appRules', [...(state.preferences.beta.appRules || []), { match: '', code: first }]);
      redraw();
      $('#beta-app-sense .as-row:last-of-type .as-match')?.focus();
    }
    const del = e.target.closest?.('.as-del');
    if (del) {
      const list = [...(state.preferences.beta.appRules || [])];
      list.splice(Number(del.closest('[data-as]').dataset.as), 1);
      setBeta('appRules', list);
      redraw();
    }
    if (
      e.target.closest?.('#as-clear') &&
      (await confirmDialog(
        'Forget recorded apps?',
        'Chronus deletes the app history it kept on this PC. Your tracker isn’t changed.',
        'Forget',
        true,
      ))
    ) {
      try {
        await tauri.core.invoke('app_sense_clear');
        cache.clear();
        toast('App history forgotten');
      } catch (err) {
        toast(String(err));
      }
    }
  });

  window.ChronoAppSense = { paneHTML, match, review };
})();
