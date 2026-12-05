'use strict';

// Insights › Mood and energy (1.0.3). Plain sentences about what goes with
// better or worse days, from your whole history:
//   "Mood is 0.6 higher on days after 7 h or more of sleep (41 days vs 23)."
//
// Kept honest on purpose:
//  • at least 14 days with a mood (or energy) before anything is said;
//  • every comparison needs 6+ days on each side;
//  • a difference is only reported if a Welch t-test says it is unlikely to be
//    chance, after a Benjamini–Hochberg correction for testing many things at once
//    (false discovery rate 10%), and it is at least 0.25 points on the −2…+2 scale;
//  • a rank correlation (Spearman) has to agree in direction;
//  • nothing claims cause: "goes with", never "makes".
(function (root) {
  const SLOTS = 48;

  /* ---------- statistics ---------- */
  const mean = a => a.reduce((n, v) => n + v, 0) / a.length;
  const variance = a => {
    const m = mean(a);
    return a.reduce((n, v) => n + (v - m) ** 2, 0) / (a.length - 1);
  };

  // Regularized incomplete beta I_x(a, b) (Numerical Recipes, continued fraction).
  function betacf(a, b, x) {
    const MAXIT = 200,
      EPS = 3e-12,
      FPMIN = 1e-300;
    let qab = a + b,
      qap = a + 1,
      qam = a - 1,
      c = 1,
      d = 1 - (qab * x) / qap;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    d = 1 / d;
    let h = d;
    for (let m = 1; m <= MAXIT; m++) {
      const m2 = 2 * m;
      let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
      d = 1 + aa * d;
      if (Math.abs(d) < FPMIN) d = FPMIN;
      c = 1 + aa / c;
      if (Math.abs(c) < FPMIN) c = FPMIN;
      d = 1 / d;
      h *= d * c;
      aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
      d = 1 + aa * d;
      if (Math.abs(d) < FPMIN) d = FPMIN;
      c = 1 + aa / c;
      if (Math.abs(c) < FPMIN) c = FPMIN;
      d = 1 / d;
      const del = d * c;
      h *= del;
      if (Math.abs(del - 1) < EPS) break;
    }
    return h;
  }
  function lgamma(z) {
    const g = [
      76.18009172947146, -86.50532032941678, 24.01409824083091, -1.231739572450155, 0.001208650973866179,
      -0.5395239384953e-5,
    ];
    let x = z,
      y = z,
      tmp = x + 5.5;
    tmp -= (x + 0.5) * Math.log(tmp);
    let ser = 1.000000000190015;
    for (const c of g) ser += c / ++y;
    return -tmp + Math.log((2.5066282746310007 * ser) / x);
  }
  function ibeta(x, a, b) {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    const bt = Math.exp(lgamma(a + b) - lgamma(a) - lgamma(b) + a * Math.log(x) + b * Math.log(1 - x));
    return x < (a + 1) / (a + b + 2) ? (bt * betacf(a, b, x)) / a : 1 - (bt * betacf(b, a, 1 - x)) / b;
  }
  /** Two-sided p-value of Student's t with df degrees of freedom. */
  const tTwoSided = (t, df) => ibeta(df / (df + t * t), df / 2, 0.5);

  /** Welch's t-test: { diff, t, df, p }. */
  function welch(a, b) {
    const va = variance(a) / a.length,
      vb = variance(b) / b.length,
      diff = mean(a) - mean(b);
    const se = Math.sqrt(va + vb);
    if (!(se > 0)) return { diff, t: 0, df: a.length + b.length - 2, p: diff === 0 ? 1 : 0 };
    const t = diff / se,
      df = (va + vb) ** 2 / (va ** 2 / (a.length - 1) + vb ** 2 / (b.length - 1));
    return { diff, t, df, p: tTwoSided(t, df) };
  }

  function ranks(a) {
    const order = a.map((v, i) => [v, i]).sort((x, y) => x[0] - y[0]),
      out = new Array(a.length);
    for (let i = 0; i < order.length;) {
      let j = i;
      while (j + 1 < order.length && order[j + 1][0] === order[i][0]) j++;
      const r = (i + j) / 2 + 1;
      for (let k = i; k <= j; k++) out[order[k][1]] = r;
      i = j + 1;
    }
    return out;
  }
  function spearman(x, y) {
    const rx = ranks(x),
      ry = ranks(y),
      mx = mean(rx),
      my = mean(ry);
    let num = 0,
      dx = 0,
      dy = 0;
    for (let i = 0; i < x.length; i++) {
      num += (rx[i] - mx) * (ry[i] - my);
      dx += (rx[i] - mx) ** 2;
      dy += (ry[i] - my) ** 2;
    }
    return dx && dy ? num / Math.sqrt(dx * dy) : 0;
  }

  /** Benjamini–Hochberg: which of the p-values are discoveries at false discovery rate q. */
  function bh(ps, q = 0.1) {
    const order = ps.map((p, i) => [p, i]).sort((a, b) => a[0] - b[0]),
      keep = new Array(ps.length).fill(false);
    let cut = -1;
    order.forEach(([p], k) => {
      if (p <= ((k + 1) / ps.length) * q) cut = k;
    });
    for (let k = 0; k <= cut; k++) keep[order[k][1]] = true;
    return keep;
  }

  /* ---------- features per day ---------- */
  const key = d =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const addDays = (k, n) => {
    const d = new Date(`${k}T12:00:00`);
    d.setDate(d.getDate() + n);
    return key(d);
  };
  const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

  // A day's tags: its own, and those repeating on its weekday it hasn't turned off (as
  // Core.dayTagIds, which this file doesn't load).
  const tagIdsOf = (s, d) => {
    const weekday = new Date(`${d.date}T12:00:00`).getDay();
    return (s.dayTags || [])
      .filter(t => d.tags?.includes(t.id) || (t.weekdays?.includes(weekday) && !d.tags?.includes(`-${t.id}`)))
      .map(t => t.id);
  };

  function features(s, today) {
    const sleepCodes = new Set(s.categories.filter(c => /sleep|nap/i.test(`${c.name} ${c.group}`)).map(c => c.code));
    const groupOf = new Map(s.categories.filter(c => c.code !== 'X').map(c => [c.code, c.group]));
    const byDate = new Map(s.days.map(d => [d.date, d]));
    const real = (d, i) => d && d.slots[i] && d.slots[i] !== 'X' && !(d.planned?.[i] && d.date >= today);
    const rows = [];
    for (const d of s.days) {
      if (d.date >= today) continue; // today isn't over yet
      const prev = byDate.get(addDays(d.date, -1));
      let sleep = 0;
      if (sleepCodes.size) {
        for (let i = 36; i < SLOTS; i++) if (real(prev, i) && sleepCodes.has(prev.slots[i])) sleep += 0.5; // from 6 PM the day before
        for (let i = 0; i < 24; i++) if (real(d, i) && sleepCodes.has(d.slots[i])) sleep += 0.5; // until noon
      }
      const groups = new Map(),
        yGroups = new Map();
      let logged = 0;
      for (let i = 0; i < SLOTS; i++) {
        if (real(d, i)) {
          logged++;
          const g = groupOf.get(d.slots[i]);
          if (g && !sleepCodes.has(d.slots[i])) groups.set(g, (groups.get(g) || 0) + 0.5);
        }
        if (real(prev, i)) {
          const g = groupOf.get(prev.slots[i]);
          if (g && !sleepCodes.has(prev.slots[i])) yGroups.set(g, (yGroups.get(g) || 0) + 0.5);
        }
      }
      rows.push({
        date: d.date,
        tags: new Set(tagIdsOf(s, d)),
        mood: d.mood ?? null,
        energy: d.energy ?? null,
        sleep: sleepCodes.size && (prev || sleep) ? sleep : null,
        logged: logged / 2,
        groups,
        yGroups,
        weekday: new Date(`${d.date}T12:00:00`).getDay(),
      });
    }
    return { rows, hasSleep: sleepCodes.size > 0 };
  }

  const fmtH = h => (h % 1 ? h.toFixed(1) : String(h));

  /**
   * Findings for one outcome ('mood' or 'energy'). Each finding:
   * { text, diff, p, q, n: [high, low], kind }.
   */
  function analyze(s, outcome = 'mood', today = key(new Date())) {
    const { rows, hasSleep } = features(s, today);
    const rated = rows.filter(r => Number.isFinite(r[outcome]));
    const out = {
      outcome,
      days: rated.length,
      mean: rated.length ? mean(rated.map(r => r[outcome])) : null,
      findings: [],
      weekdays: [],
      trend: null,
      enough: rated.length >= 14,
    };
    if (!out.enough) return out;
    const tests = [];
    const test = (label, xs, kind, describe) => {
      const pairs = rated.map(r => [xs(r), r[outcome]]).filter(([x]) => Number.isFinite(x));
      if (pairs.length < 14) return;
      const values = pairs.map(p => p[0]).sort((a, b) => a - b),
        median = values[Math.floor(values.length / 2)];
      // Split at the median; when most days are 0 (an activity some days only), split "any" vs "none".
      // With many equal values (sleep is often exactly 7 or 8 h) "at least the median" can
      // hold for every day; then the split is "more than the median", whichever is more even.
      const zeroShare = values.filter(v => v === 0).length / values.length;
      let cut = zeroShare >= 0.4 ? 0 : median;
      if (cut !== 0) {
        const above = values.find(v => v > median);
        const evenness = c => Math.min(values.filter(v => v >= c).length, values.filter(v => v < c).length);
        if (above !== undefined && evenness(above) > evenness(median)) cut = above;
      }
      const high = pairs.filter(([x]) => (cut === 0 ? x > 0 : x >= cut)).map(p => p[1]),
        low = pairs.filter(([x]) => (cut === 0 ? x === 0 : x < cut)).map(p => p[1]);
      if (high.length < 6 || low.length < 6) return;
      const w = welch(high, low),
        rho = spearman(
          pairs.map(p => p[0]),
          pairs.map(p => p[1]),
        );
      tests.push({ label, kind, cut, w, rho, n: [high.length, low.length], describe });
    };
    if (hasSleep)
      test(
        'sleep',
        r => r.sleep,
        'sleep',
        (cut, up) => (cut === 0 ? `on days after any sleep logged` : `on days after ${fmtH(cut)} h or more of sleep`),
      );
    const groups = [...new Set(rows.flatMap(r => [...r.groups.keys()]))];
    for (const g of groups) {
      test(
        `same:${g}`,
        r => r.groups.get(g) || 0,
        'group',
        cut => (cut === 0 ? `on days with any ${g}` : `on days with ${fmtH(cut)} h or more of ${g}`),
      );
      test(
        `prev:${g}`,
        r => r.yGroups.get(g) || 0,
        'lag',
        cut => (cut === 0 ? `the day after any ${g}` : `the day after ${fmtH(cut)} h or more of ${g}`),
      );
    }
    // Day tags (1.2): how tagged days (sick, travel…) compare, with the same checks as the rest.
    for (const tag of s.preferences?.beta?.features?.dayTags === false ? [] : s.dayTags || [])
      test(
        `tag:${tag.id}`,
        r => (r.tags.has(tag.id) ? 1 : 0),
        'tag',
        () => `on days tagged ${tag.name}`,
      );
    if (outcome === 'mood')
      test(
        'energy',
        r => r.energy,
        'energy',
        cut => `on days your energy is ${cut > 0 ? '+' : ''}${cut} or more`,
      );
    if (tests.length) {
      const keep = bh(
        tests.map(t => t.w.p),
        0.1,
      );
      tests.forEach((t, i) => {
        const agree = Math.sign(t.rho) === Math.sign(t.w.diff) || t.cut === 0;
        if (!keep[i] || Math.abs(t.w.diff) < 0.25 || !agree) return;
        const word = outcome === 'mood' ? 'Mood' : 'Energy',
          dir = t.w.diff > 0 ? 'higher' : 'lower';
        const sure = t.w.p < 0.01 ? 'clearly' : 'noticeably';
        out.findings.push({
          text: `${word} is ${sure} ${dir} (${t.w.diff > 0 ? '+' : '−'}${Math.abs(t.w.diff).toFixed(1)}) ${t.describe(t.cut)}.`,
          detail: `${t.n[0]} days vs ${t.n[1]} · p = ${t.w.p < 0.001 ? '<0.001' : t.w.p.toFixed(3)}`,
          diff: t.w.diff,
          p: t.w.p,
          n: t.n,
          kind: t.kind,
          label: t.label,
        });
      });
      out.findings.sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff));
      out.tested = tests.length;
    }
    // Weekdays: averages only, no claims.
    for (let wd = 0; wd < 7; wd++) {
      const v = rated.filter(r => r.weekday === wd).map(r => r[outcome]);
      if (v.length >= 3) out.weekdays.push({ day: WEEKDAYS[wd], mean: mean(v), n: v.length });
    }
    // Last 30 days against the 30 before, if both have enough.
    const last = rated.filter(r => r.date >= addDays(today, -30)).map(r => r[outcome]);
    const before = rated
      .filter(r => r.date < addDays(today, -30) && r.date >= addDays(today, -60))
      .map(r => r[outcome]);
    if (last.length >= 8 && before.length >= 8) {
      const w = welch(last, before);
      out.trend = {
        diff: w.diff,
        p: w.p,
        n: [last.length, before.length],
        real: w.p < 0.05 && Math.abs(w.diff) >= 0.25,
      };
    }
    return out;
  }

  const api = { analyze, welch, spearman, bh, tTwoSided, features };
  root.ChronoMoodInsights = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (typeof document === 'undefined') return;

  /* ---------- Insights page card ---------- */
  const esc = v =>
    String(v ?? '').replace(
      /[&<>"']/g,
      ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch],
    );
  const sign = v => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(1)}`;
  function block(r) {
    const word = r.outcome === 'mood' ? 'mood' : 'energy';
    if (!r.enough)
      return `<div class="mi-col"><h3>${word === 'mood' ? 'Mood' : 'Energy'}</h3><div class="panel-empty">Log your ${word} on at least 14 days to see patterns (${r.days} so far). Click a day’s ${word} cell on the Timeline to set it.</div></div>`;
    const findings =
      r.findings
        .slice(0, 5)
        .map(f => `<li><span>${esc(f.text)}</span><small>${esc(f.detail)}</small></li>`)
        .join('') ||
      `<li class="mi-none"><span>Nothing stands out yet: no difference passed the checks across ${r.tested || 0} comparisons.</span><small>More days make smaller patterns visible.</small></li>`;
    const max = Math.max(0.5, ...r.weekdays.map(w => Math.abs(w.mean)));
    const week = r.weekdays
      .map(
        w =>
          `<div class="mi-wd" title="${w.day}: ${sign(w.mean)} average over ${w.n} days"><i style="--h:${Math.round((Math.abs(w.mean) / max) * 100)}%" class="${w.mean < 0 ? 'neg' : ''}"></i><span>${w.day.slice(0, 2)}</span></div>`,
      )
      .join('');
    const trend = r.trend
      ? `<p class="mi-trend">Last 30 days: ${sign(r.trend.diff)} against the 30 before${r.trend.real ? '' : ' (within normal ups and downs)'}.</p>`
      : '';
    return `<div class="mi-col"><h3>${word === 'mood' ? 'Mood' : 'Energy'} <small>average ${sign(r.mean)} · ${r.days} days</small></h3><ul class="mi-list">${findings}</ul>${week ? `<div class="mi-week" aria-label="Average by weekday">${week}</div>` : ''}${trend}</div>`;
  }
  function mount() {
    if (document.body.dataset.page !== 'analysis' || typeof state === 'undefined' || !state?.days) return;
    const page = document.querySelector('.page-wide');
    if (!page || page.querySelector('.mood-insights')) return;
    const today = typeof localDateKey === 'function' ? localDateKey() : key(new Date());
    const mood = analyze(state, 'mood', today),
      energy = analyze(state, 'energy', today);
    const loading = typeof Storage !== 'undefined' && Storage.historyFrom?.() ? ' · older days still loading' : '';
    const html = `<section class="panel mood-insights"><div class="panel-head"><h2>Mood and energy</h2><span class="panel-meta">From all your days${loading}. What goes with better or worse days, not what causes them.</span></div><div class="mi-grid">${block(mood)}${block(energy)}</div></section>`;
    const summary = page.querySelector('.insights-summary');
    summary ? summary.insertAdjacentHTML('afterend', html) : page.insertAdjacentHTML('beforeend', html);
  }
  if (typeof onRendered === 'function') onRendered(mount);
  window.addEventListener('chrono:history', () => {
    document.querySelector('.mood-insights')?.remove();
    mount();
  });
})(typeof window === 'undefined' ? globalThis : window);
