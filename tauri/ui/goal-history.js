'use strict';

// Goal history (1.2.1, Settings › Beta › New features): Weekly Review shows, for each goal,
// whether it was met in each of its last 12 finished days, weeks, months or years. Targets
// count only the days a tag doesn't leave out, as everywhere else. A period older than the
// history Chronus has loaded so far shows as blank, not as missed.
(function (root) {
  const pad = n => String(n).padStart(2, '0');
  const key = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const at = k => new Date(`${k}T12:00:00`);
  const addDays = (k, n) => {
    const d = at(k);
    d.setDate(d.getDate() + n);
    return key(d);
  };

  /** The `count` finished periods before `today`, oldest first: [{ from, to, label }]. */
  function periods(period, today, count = 12, startsOn = 'monday') {
    const out = [];
    const t = at(today);
    for (let i = count; i >= 1; i--) {
      let from, to;
      if (period === 'day') from = to = addDays(today, -i);
      else if (period === 'week') {
        const back = startsOn === 'sunday' ? t.getDay() : (t.getDay() + 6) % 7;
        from = addDays(today, -back - 7 * i);
        to = addDays(from, 6);
      } else if (period === 'month') {
        from = key(new Date(t.getFullYear(), t.getMonth() - i, 1, 12));
        to = key(new Date(t.getFullYear(), t.getMonth() - i + 1, 0, 12));
      } else {
        from = `${t.getFullYear() - i}-01-01`;
        to = `${t.getFullYear() - i}-12-31`;
      }
      out.push({ from, to });
    }
    return out;
  }

  /**
   * Met (true), missed (false) or unknown (null, before the loaded history) for each period.
   * `codesOf(goal)` gives the activity codes a goal counts; `rate` its hours per day.
   */
  function history(s, goal, codes, rate, period, today, excluded = new Set(), count = 12) {
    const first = s.days[0]?.date || today;
    const byDate = new Map(s.days.map(d => [d.date, d]));
    return periods(period, today, count, s.preferences?.weekStartsOn).map(({ from, to }) => {
      if (from < first) return null;
      let counted = 0,
        cells = 0;
      for (let d = from; d <= to; d = addDays(d, 1)) {
        if (excluded.has(d)) continue;
        counted++;
        const day = byDate.get(d);
        if (!day) continue;
        for (let i = 0; i < 48; i++) if (codes.has(day.slots[i]) && !day.planned?.[i]) cells++;
      }
      const target = rate * counted;
      return target > 0 ? cells / 2 >= target - 1e-9 : null;
    });
  }

  const api = { periods, history };
  root.ChronoGoalHistory = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (typeof document === 'undefined') return;

  const esc = v =>
    String(v ?? '').replace(
      /[&<>"']/g,
      ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch],
    );
  const NAMES = { day: 'days', week: 'weeks', month: 'months', year: 'years' };

  /** The Weekly Review panel, or '' when the feature is off or there are no goals. */
  function panel() {
    if (root.ChronoFeatures?.on('goalHistory') === false || typeof state === 'undefined') return '';
    const s = state,
      today = localDateKey(),
      excluded = Core.excludedDates(s, 'goals');
    const goals = [
      ...(s.goals?.groupTargets || []).map(g => ({
        name: g.group,
        codes: new Set(s.categories.filter(c => c.group === g.group && c.code !== 'X').map(c => c.code)),
        spec: Core.goalSpec(g),
        rate: Core.goalRate(g),
      })),
      ...(s.goals?.activityTargets || [])
        .filter(g => cat(g.code))
        .map(g => ({
          name: cat(g.code).name,
          codes: new Set([g.code]),
          spec: Core.goalSpec(g),
          rate: Core.goalRate(g),
        })),
    ].filter(g => g.spec.hours > 0);
    if (!goals.length) return '';
    const rows = goals
      .map(g => {
        const marks = history(s, g, g.codes, g.rate, g.spec.period, today, excluded);
        const known = marks.filter(m => m !== null),
          met = known.filter(Boolean).length;
        return `<div class="gh-row"><span class="gh-name">${esc(g.name)}</span><span class="gh-marks" role="img" aria-label="${esc(`${met} of ${known.length} ${NAMES[g.spec.period]} met`)}">${marks.map(m => `<i class="${m === null ? 'is-unknown' : m ? 'is-met' : 'is-missed'}"></i>`).join('')}</span><span class="gh-count">${known.length ? `${met}/${known.length}` : '—'}</span></div>`;
      })
      .join('');
    return `<section class="panel rv-goal-history"><div class="panel-head"><h2>Goal history</h2><span class="panel-meta">the last 12 finished periods</span></div><div class="gh-list">${rows}</div></section>`;
  }
  root.ChronoGoalHistory.panel = panel;
})(typeof window === 'undefined' ? globalThis : window);
