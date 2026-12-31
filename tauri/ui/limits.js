'use strict';

// Limits and smarter reminders (Beta, 1.0.3).
//  • Limits are "at most" goals: "Wasted Time ≤ 8 h a week", "Phone ≤ 1 h a day".
//    A sidebar tile shows each one; it turns orange at 80% and red past the limit,
//    and a Windows notification says so once per day or week.
//  • Reminder hours: when the unlogged-time notification may come (it was fixed
//    at 8 AM – 11 PM), and an optional "review today" notification each evening.
(function (root) {
  const tauri = typeof window !== 'undefined' ? window.__TAURI__ : null;
  const esc = v =>
    String(v ?? '').replace(
      /[&<>"']/g,
      ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch],
    );
  const S = () => (typeof state !== 'undefined' && state?.days ? state : null);
  const B = () => S()?.preferences?.beta || {};
  const on = () => B().limits === true;
  const pad = n => String(n).padStart(2, '0');
  const key = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

  /** First day of the week holding `date` (Monday unless the week starts on Sunday). */
  function weekStartKey(date, startsOn) {
    const d = new Date(`${date}T12:00:00`),
      dow = d.getDay(),
      back = startsOn === 'sunday' ? dow : (dow + 6) % 7;
    d.setDate(d.getDate() - back);
    return key(d);
  }

  /** Hours logged against a rule in its current period, from plain tracker data. */
  function usage(rule, s, today) {
    const from = rule.period === 'day' ? today : weekStartKey(today, s.preferences?.weekStartsOn);
    const [kind, value] = String(rule.target || '').split(/:(.*)/s);
    const codes = new Set(kind === 'group' ? s.categories.filter(c => c.group === value).map(c => c.code) : [value]);
    let cells = 0;
    for (const d of s.days) {
      if (d.date < from || d.date > today) continue;
      for (let i = 0; i < 48; i++) if (d.slots[i] && codes.has(d.slots[i]) && !d.planned?.[i]) cells++;
    }
    return { hours: cells / 2, from };
  }

  function rules() {
    return (B().limitRules || []).filter(r => r && r.target && Number(r.hours) > 0);
  }
  function label(rule, s) {
    const [kind, value] = String(rule.target).split(/:(.*)/s);
    return kind === 'group' ? value : s.categories.find(c => c.code === value)?.name || value;
  }

  const api = { usage, weekStartKey };
  root.ChronoLimits = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (typeof document === 'undefined') return;

  const $ = (s, r = document) => r.querySelector(s);
  async function notify(title, body) {
    if (!tauri) return;
    try {
      const granted = await tauri.core.invoke('plugin:notification|is_permission_granted');
      if (granted === false && (await tauri.core.invoke('plugin:notification|request_permission')) !== 'granted')
        return;
      await tauri.core.invoke('plugin:notification|notify', { options: { title, body } });
    } catch {}
  }
  const SENT = 'chrono.limits.sent';
  const sent = (() => {
    try {
      return new Set(JSON.parse(localStorage.getItem(SENT) || '[]'));
    } catch {
      return new Set();
    }
  })();
  const markSent = k => {
    sent.add(k);
    try {
      localStorage.setItem(SENT, JSON.stringify([...sent].slice(-200)));
    } catch {}
  };

  /* ---------- sidebar tile ---------- */
  function paintTile() {
    const s = S(),
      glance = $('#side-glance');
    let tile = $('#side-limits');
    if (!s || !glance || !on() || !rules().length) {
      tile?.remove();
      return;
    }
    if (!tile) {
      glance.insertAdjacentHTML('afterend', '<div id="side-limits" class="side-limits" aria-label="Limits"></div>');
      tile = $('#side-limits');
    }
    const today = typeof localDateKey === 'function' ? localDateKey() : key(new Date());
    const rows = rules()
      .map(r => {
        const { hours } = usage(r, s, today),
          max = Number(r.hours),
          f = hours / max;
        const level = f >= 1 ? 'over' : f >= 0.8 ? 'near' : 'ok';
        const fmt = h => (h % 1 ? h.toFixed(1) : String(h));
        return `<div class="sl-row is-${level}" title="${esc(label(r, s))}: ${fmt(hours)} of at most ${fmt(max)} h ${r.period === 'day' ? 'today' : 'this week'}"><div class="sl-top"><span>${esc(label(r, s))}</span><b>${fmt(hours)} / ≤${fmt(max)} h</b></div><div class="sl-bar"><i style="width:${Math.min(100, f * 100)}%"></i></div></div>`;
      })
      .join('');
    tile.innerHTML = `<div class="sl-head">Limits</div>${rows}`;
  }

  function checkLimits() {
    const s = S();
    if (!s || !on()) return;
    const today = localDateKey();
    for (const r of rules()) {
      const { hours, from } = usage(r, s, today),
        max = Number(r.hours),
        name = label(r, s),
        when = r.period === 'day' ? 'today' : 'this week';
      for (const [level, f] of [
        ['over', 1],
        ['near', 0.8],
      ]) {
        const k = `${r.target}|${r.period}|${from}|${level}`;
        if (hours >= max * f && !sent.has(k)) {
          markSent(k);
          if (level === 'near') markSent(`${r.target}|${r.period}|${from}|near`);
          notify(
            level === 'over' ? `${name}: over your limit` : `${name}: close to your limit`,
            `${hours} h ${when}, limit ${max} h.`,
          );
          break;
        }
      }
    }
  }

  /* ---------- reminders ---------- */
  // reminders.js asks for these hours; without the Beta switch they stay 8 AM – 11 PM.
  api.reminderWindow = () =>
    on() ? { start: Number(B().reminderStart ?? 8), end: Number(B().reminderEnd ?? 23) } : { start: 8, end: 23 };
  function checkReview() {
    const s = S(),
      at = B().reviewAt;
    if (!s || !on() || !at || !/^\d{2}:\d{2}$/.test(at)) return;
    const now = new Date(),
      [h, m] = at.split(':').map(Number),
      today = localDateKey(),
      k = `review|${today}`;
    if (sent.has(k) || now.getHours() * 60 + now.getMinutes() < h * 60 + m) return;
    markSent(k);
    const day = s.days.find(d => d.date === today),
      upto = now.getHours() * 2 + Math.floor(now.getMinutes() / 30);
    const empty = day
      ? day.slots.slice(0, upto).filter((v, i) => !v && i >= api.reminderWindow().start * 2).length / 2
      : 0;
    notify(
      'Review today in Chronus',
      empty ? `${empty} h of today aren’t logged yet.` : 'Today is fully logged. Add a mood or a note?',
    );
  }

  const refresh = () => {
    paintTile();
    checkLimits();
  };
  window.addEventListener('chrono:edited', () => setTimeout(refresh, 300));
  window.addEventListener('chrono:ready', () => setTimeout(refresh, 1000));
  window.addEventListener('chrono:history', refresh);
  new MutationObserver(() => {
    if (!$('#side-limits') && on()) paintTile();
  }).observe(document.querySelector('.sidebar') || document.body, { childList: true, subtree: true });
  setInterval(() => {
    paintTile();
    checkLimits();
    checkReview();
  }, 60 * 1000);

  /* ---------- Settings › Beta ---------- */
  function targets(sel) {
    const s = S(),
      groups = [...new Set(s.categories.filter(c => c.code !== 'X').map(c => c.group))].sort();
    return `<optgroup label="Groups">${groups.map(g => `<option value="group:${esc(g)}" ${sel === `group:${g}` ? 'selected' : ''}>${esc(g)}</option>`).join('')}</optgroup><optgroup label="Activities">${s.categories
      .filter(c => c.code !== 'X')
      .map(
        c =>
          `<option value="code:${esc(c.code)}" ${sel === `code:${c.code}` ? 'selected' : ''}>${esc(c.name)}</option>`,
      )
      .join('')}</optgroup>`;
  }
  const hourOptions = (sel, from, to) =>
    Array.from({ length: to - from + 1 }, (_, i) => from + i)
      .map(
        h =>
          `<option value="${h}" ${h === sel ? 'selected' : ''}>${h === 24 ? 'midnight' : new Date(2000, 0, 1, h).toLocaleTimeString([], { hour: 'numeric', ...(window.TimeTrackerCore?.hourCycle?.() || {}) })}</option>`,
      )
      .join('');
  function paneHTML() {
    const b = B();
    const rows = (b.limitRules || [])
      .map(
        (r, i) =>
          `<div class="form-row lm-row" data-lm="${i}"><div class="form-control inline lm-controls"><select class="lm-target" aria-label="Group or activity">${targets(r.target)}</select><span>at most</span><label class="number-field"><input class="lm-hours" type="number" min="0.5" max="168" step="0.5" value="${Number(r.hours) || ''}" aria-label="Hours"><span>h</span></label><select class="lm-period" aria-label="Per"><option value="week" ${r.period !== 'day' ? 'selected' : ''}>a week</option><option value="day" ${r.period === 'day' ? 'selected' : ''}>a day</option></select><button type="button" class="icon-button danger lm-del" aria-label="Remove limit" title="Remove limit">✕</button></div></div>`,
      )
      .join('');
    const more = b.limits
      ? rows +
        `<div class="form-row"><div class="form-label"></div><div class="form-control"><button type="button" class="button small" id="lm-add">${typeof icon === 'function' ? icon('plus', 14) : '+'} Add Limit</button></div></div>` +
        settingsRow(
          'Reminder hours',
          'When the unlogged-time notification (Settings › General) may come.',
          `<div class="inline"><select id="lm-start" aria-label="From">${hourOptions(Number(b.reminderStart ?? 8), 0, 23)}</select> – <select id="lm-end" aria-label="Until">${hourOptions(Number(b.reminderEnd ?? 23), 1, 24)}</select></div>`,
        ) +
        settingsRow(
          'Evening review',
          'A notification to look over today, with how much is unlogged.',
          `<select id="lm-review" aria-label="Review time"><option value="">Off</option>${['19:00', '20:00', '21:00', '21:30', '22:00', '23:00'].map(t => `<option value="${t}" ${b.reviewAt === t ? 'selected' : ''}>${new Date(`2000-01-01T${t}`).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', ...(window.TimeTrackerCore?.hourCycle?.() || {}) })}</option>`).join('')}</select>`,
        )
      : '';
    return (
      `<div class="settings-group" id="beta-limits"><h2>Limits and reminders</h2><div class="form-group">` +
      settingsRow(
        'Limits and smarter reminders',
        '“At most” goals, like Wasted Time ≤ 8 h a week, shown in the sidebar with a notification near and past the limit. Also lets you choose reminder hours and an evening review.',
        `<input class="switch" type="checkbox" id="beta-limits-on" ${b.limits ? 'checked' : ''}>`,
      ) +
      more +
      '</div></div>'
    );
  }
  const setBeta = (k, v) => {
    state.preferences.beta = { ...(state.preferences.beta || {}), [k]: v };
    save();
  };
  const redraw = () => {
    const old = $('#beta-limits');
    if (old) old.outerHTML = paneHTML();
    refresh();
  };
  document.addEventListener('change', e => {
    const t = e.target;
    if (t.id === 'beta-limits-on') {
      setBeta('limits', t.checked);
      redraw();
      return;
    }
    if (t.id === 'lm-start' || t.id === 'lm-end') {
      const a = Number($('#lm-start').value),
        z = Number($('#lm-end').value);
      if (z <= a) {
        toast('The end has to be after the start');
        return redraw();
      }
      setBeta('reminderStart', a);
      setBeta('reminderEnd', z);
      return;
    }
    if (t.id === 'lm-review') {
      setBeta('reviewAt', t.value);
      return;
    }
    const row = t.closest?.('[data-lm]');
    if (!row) return;
    const list = [...(B().limitRules || [])],
      i = Number(row.dataset.lm);
    list[i] = {
      target: $('.lm-target', row).value,
      hours: Math.max(0, Math.min(168, Number($('.lm-hours', row).value) || 0)),
      period: $('.lm-period', row).value === 'day' ? 'day' : 'week',
    };
    setBeta('limitRules', list);
    refresh();
  });
  document.addEventListener('click', e => {
    if (e.target.closest?.('#lm-add')) {
      const g = S().categories.find(c => c.code !== 'X')?.group;
      setBeta('limitRules', [...(B().limitRules || []), { target: `group:${g}`, hours: 8, period: 'week' }]);
      redraw();
    }
    const del = e.target.closest?.('.lm-del');
    if (del) {
      const list = [...(B().limitRules || [])];
      list.splice(Number(del.closest('[data-lm]').dataset.lm), 1);
      setBeta('limitRules', list);
      redraw();
    }
  });

  api.paneHTML = paneHTML;
  api.refresh = refresh;
})(typeof window === 'undefined' ? globalThis : window);
