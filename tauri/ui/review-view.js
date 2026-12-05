'use strict';

// Weekly Review (Ctrl+8): one week at a time — total and change from the week
// before, where the time went, each day, top activities with their change,
// goals, mood and the week's notes. Export PNG saves a summary image.
let reviewOffset = 0; // 0 = this week, -1 = last week…
let reviewMode = (() => {
  try {
    return localStorage.getItem('chrono.review.mode') || 'week';
  } catch {
    return 'week';
  }
})();
// Month or year containing today, moved by offset (0 = this one).
function reviewPeriod(offset = reviewOffset, mode = reviewMode) {
  if (mode === 'week') return reviewWeek(offset);
  const t = dateObj(localDateKey());
  const start =
    mode === 'month' ? new Date(t.getFullYear(), t.getMonth() + offset, 1) : new Date(t.getFullYear() + offset, 0, 1);
  const end =
    mode === 'month' ? new Date(start.getFullYear(), start.getMonth() + 1, 0) : new Date(start.getFullYear(), 11, 31);
  const dates = [];
  for (const d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) dates.push(localDateKey(d));
  return {
    dates,
    days: state.days.filter(d => d.date >= dates[0] && d.date <= dates[dates.length - 1] && d.date <= localDateKey()),
  };
}
// The same dates a year earlier (29 Feb → 28 Feb), the first `count` of `dates`, or null
// while older history hasn't loaded that far back yet (1.2).
function lastYearDays(dates, count) {
  const back = key => {
    const [y, m, d] = key.split('-').map(Number);
    return localDateKey(new Date(y - 1, m - 1, Math.min(d, new Date(y - 1, m, 0).getDate()), 12));
  };
  const from = back(dates[0]),
    to = back(dates[Math.max(0, Math.min(count, dates.length) - 1)]);
  if (!state.days.length || state.days[0].date > from) return null;
  return Core.withoutExcluded(
    state,
    state.days.filter(d => d.date >= from && d.date <= to),
  );
}
// "▲ 12 h vs the same days last year", or '' with nothing logged then.
function lastYearDeltaHTML(dates, count, total, unit) {
  if (window.ChronoFeatures?.on('lastYear') === false) return '';
  const days = count ? lastYearDays(dates, count) : null;
  if (!days) return '';
  const before = [...reviewCounts(days).values()].reduce((n, h) => n + h, 0);
  if (!before) return '';
  const d = total - before,
    digits = unit === 'week' ? 1 : 0;
  return (
    '<span class="rv-delta rv-delta-year ' +
    (d >= 0 ? 'up' : 'down') +
    '">' +
    (d >= 0 ? '▲ ' : '▼ ') +
    Math.abs(d).toFixed(digits) +
    ' h vs ' +
    (count < dates.length ? 'the same days last year' : 'the same ' + unit + ' last year') +
    '</span>'
  );
}
function reviewModeSwitch() {
  return (
    '<div class="segmented rv-mode">' +
    [
      ['week', 'Week'],
      ['month', 'Month'],
      ['year', 'Year'],
    ]
      .map(
        ([m, l]) =>
          '<button data-review-mode="' +
          m +
          '" class="' +
          (reviewMode === m ? 'active' : '') +
          '" aria-pressed="' +
          (reviewMode === m) +
          '">' +
          l +
          '</button>',
      )
      .join('') +
    '</div>'
  );
}
function renderPeriodReview() {
  const mode = reviewMode,
    { dates, days } = reviewPeriod(),
    prev = reviewPeriod(reviewOffset - 1);
  const n = days.length,
    sameDays = reviewOffset === 0 ? prev.days.filter(d => prev.dates.indexOf(d.date) < n) : prev.days;
  // Days a tag leaves out count like they do in Overview (audit 2026-12-01 #2, D-07).
  // The bars, complete days and per day too (final audit 2026-12-05, DT-03).
  const counted = Core.withoutExcluded(state, days);
  const counts = reviewCounts(counted),
    before = reviewCounts(Core.withoutExcluded(state, sameDays));
  const sum = m => [...m.values()].reduce((a, h) => a + h, 0);
  const total = sum(counts),
    totalBefore = sum(before),
    delta = total - totalBefore;
  const first = dateObj(dates[0]);
  const label =
    mode === 'month'
      ? first.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })
      : String(first.getFullYear());
  const title =
    reviewOffset === 0 ? 'This ' + mode : reviewOffset === -1 ? 'Last ' + mode : -reviewOffset + ' ' + mode + 's ago';
  const vs = reviewOffset === 0 ? 'the same days last ' + mode : 'the ' + mode + ' before';
  const col = reviewColor,
    name = key => esc(reviewName(key));
  const rows = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  const Cap = mode === 'month' ? 'Month' : 'Year';
  const head =
    '<header class="page-head"><div><h1><span class="page-icon" style="--tint:var(--t-red)">' +
    icon('calendarCheck', 18) +
    '</span>' +
    (mode === 'month' ? 'Monthly' : 'Yearly') +
    ' Review</h1><div class="page-sub">' +
    esc(title) +
    ' · ' +
    esc(label) +
    '</div></div><div class="toolbar">' +
    reviewModeSwitch() +
    '<div class="segmented icon-segmented"><button data-review-step="-1" aria-label="Previous ' +
    mode +
    '">' +
    icon('chevronLeft') +
    '</button><button data-review-step="1" aria-label="Next ' +
    mode +
    '" ' +
    (reviewOffset >= 0 ? 'disabled' : '') +
    '>' +
    icon('chevronRight') +
    '</button></div>' +
    (reviewOffset ? '<button class="button" data-review-step="0">This ' + Cap + '</button>' : '') +
    '</div></header>';
  if (!total)
    return (
      '<div class="page page-overview page-review">' +
      head +
      emptyPageCard(
        'Nothing logged ' + (reviewOffset ? 'then' : 'yet'),
        'Log time on the Timeline and this ' + mode + ' appears here.',
        '<button class="button primary" data-go-view="tracker">Open the Timeline</button>',
      ) +
      '</div>'
    );
  const bar =
    '<div class="rv-weekbar">' +
    rows
      .map(
        ([c, h]) =>
          '<i style="flex:' + h + ';background:' + col(c) + '" title="' + name(c) + ' · ' + h.toFixed(1) + ' h"></i>',
      )
      .join('') +
    '</div>';
  const legend =
    '<div class="ovh-legend">' +
    rows
      .slice(0, 7)
      .map(
        ([c, h]) =>
          '<span><i style="background:' + col(c) + '"></i>' + name(c) + '<b>' + Math.round(h) + ' h</b></span>',
      )
      .join('') +
    '</div>';
  const deltaHTML = totalBefore
    ? '<span class="rv-delta ' +
      (delta >= 0 ? 'up' : 'down') +
      '">' +
      (delta >= 0 ? '▲ ' : '▼ ') +
      Math.abs(delta).toFixed(0) +
      ' h vs ' +
      vs +
      '</span>'
    : '';
  const yearHTML = lastYearDeltaHTML(dates, reviewOffset === 0 ? n : dates.length, total, mode);
  // Buckets: weeks of the month, or months of the year.
  const buckets = [];
  if (mode === 'month') {
    for (let i = 0; i < dates.length; i += 7)
      buckets.push({
        label: dateObj(dates[i]).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }),
        dates: dates.slice(i, i + 7),
      });
  } else
    for (let m = 0; m < 12; m++)
      buckets.push({
        label: new Date(first.getFullYear(), m, 1).toLocaleDateString(undefined, { month: 'short' }),
        dates: dates.filter(d => Number(d.slice(5, 7)) === m + 1),
      });
  const filled = buckets.map(b => {
    const set = new Set(b.dates);
    return { ...b, counts: reviewCounts(counted.filter(d => set.has(d.date))) };
  });
  const maxB = Math.max(1, ...filled.map(b => sum(b.counts)));
  const chart =
    '<div class="rv-buckets">' +
    filled
      .map(b => {
        const t = sum(b.counts);
        return (
          '<div class="rv-bucket" title="' +
          esc(b.label) +
          ' · ' +
          t.toFixed(0) +
          ' h"><div class="rv-bucket-bar" style="height:' +
          ((t / maxB) * 100).toFixed(1) +
          '%">' +
          [...b.counts.entries()]
            .sort((x, y) => y[1] - x[1])
            .map(([c, h]) => '<i style="flex:' + h + ';background:' + col(c) + '"></i>')
            .join('') +
          '</div><span>' +
          esc(b.label) +
          '</span></div>'
        );
      })
      .join('') +
    '</div>';
  const top = rows
    .slice(0, 12)
    .map(([c, h]) => {
      const d = h - (before.get(c) || 0),
        max = rows[0][1] || 1;
      return (
        '<div class="rv-act"><span class="swatch" style="background:' +
        col(c) +
        '"></span><span class="rv-act-name">' +
        name(c) +
        '</span><i class="rv-act-bar"><b style="width:' +
        ((h / max) * 100).toFixed(1) +
        '%;background:' +
        col(c) +
        '"></b></i><strong>' +
        h.toFixed(0) +
        '<small>h</small></strong><span class="rv-act-d ' +
        (Math.abs(d) < 1 ? '' : d > 0 ? 'up' : 'down') +
        '">' +
        (Math.abs(d) < 1 ? '—' : (d > 0 ? '+' : '−') + Math.abs(d).toFixed(0)) +
        '</span></div>'
      );
    })
    .join('');
  const complete = counted.filter(d => Core.completion(d).ratio === 1).length;
  const moods = days.filter(d => typeof d.mood === 'number');
  const card = (l, v, u, f) =>
    '<div class="ov-card"><div class="ov-label">' +
    l +
    '</div><div class="ov-value">' +
    v +
    (u ? '<span class="ov-unit">' + u + '</span>' : '') +
    '</div><div class="ov-foot">' +
    f +
    '</div></div>';
  const cards =
    '<div class="rv-cards">' +
    card('Per day', (counted.length ? total / counted.length : 0).toFixed(1), 'h', 'tracked on average') +
    card('Complete days', complete, '', 'of ' + counted.length + ' so far') +
    card(
      'Mood',
      moods.length ? signalText(Number((moods.reduce((a, d) => a + d.mood, 0) / moods.length).toFixed(1))) : '—',
      '',
      moods.length ? moods.length + ' check-ins' : 'No check-ins',
    ) +
    '</div>';
  return (
    '<div class="page page-overview page-review">' +
    head +
    '<section class="ovh"><div class="ov-label">Tracked</div><div class="ovh-value">' +
    total.toFixed(0) +
    '<span>h</span></div><div class="ov-foot">' +
    deltaHTML +
    yearHTML +
    '</div>' +
    bar +
    legend +
    '</section>' +
    cards +
    '<section class="panel"><div class="panel-head"><h2>' +
    (mode === 'month' ? 'Each week' : 'Each month') +
    '</h2><span class="panel-meta">hours by activity</span></div>' +
    chart +
    '</section>' +
    '<section class="panel rv-top"><div class="panel-head"><h2>Top activities</h2><span class="panel-meta">change vs ' +
    vs +
    '</span></div><div class="rv-acts">' +
    top +
    '</div></section></div>'
  );
}

function reviewWeek(offset = reviewOffset) {
  const today = dateObj(localDateKey()),
    start = new Date(today);
  start.setDate(start.getDate() - weekdayOffset(start) + offset * 7);
  const dates = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(start);
    d.setDate(d.getDate() + i);
    return localDateKey(d);
  });
  return { dates, days: state.days.filter(d => d.date >= dates[0] && d.date <= dates[6] && d.date <= localDateKey()) };
}
// Hours per activity as reports show it: time with someone ("Meals with Family") is its own
// activity, while second-activity time stays with the main one (analysis.js).
// With fewer than three goals the card has room to say what goals do, and where to add one.
function reviewGoalsHint() {
  const goals = state.goals || {},
    count =
      (goals.groupTargets || []).filter(g => g.weeklyHours > 0).length +
      (goals.activityTargets || []).filter(g => g.hours > 0).length;
  if (count >= 3) return '';
  return (
    '<div class="rv-goals-hint"><span class="rv-goals-icon" aria-hidden="true">' +
    icon('target', 16) +
    '</span><p>Give any activity or group a weekly target and its progress shows up here.</p><button type="button" class="button" data-review-goals>Add a Goal…</button></div>'
  );
}
function reviewCounts(days) {
  const counts = new Map();
  for (const d of Core.realizedDays(days))
    for (let i = 0; i < d.slots.length; i++) {
      const key = Analysis.activityKey(d, i);
      if (key) counts.set(key, (counts.get(key) || 0) + 0.5);
    }
  return counts;
}
const reviewActivity = key => Analysis.keyCategory(key, state.categories, '#8e8e93');
const reviewColor = key => uiColor(reviewActivity(key).color) || '#8e8e93';
const reviewName = key => reviewActivity(key).name;
function renderReviewV3() {
  if (reviewMode !== 'week') return renderPeriodReview();
  const { dates, days } = reviewWeek(),
    prev = reviewWeek(reviewOffset - 1);
  // Mid-week, compare with the same days of the week before, not the whole week.
  const sameDays = reviewOffset === 0 ? prev.days.filter(d => prev.dates.indexOf(d.date) < days.length) : prev.days;
  // Days a tag leaves out count like they do in Overview (audit 2026-12-01 #2, D-07).
  const counted = Core.withoutExcluded(state, days);
  const counts = reviewCounts(counted),
    before = reviewCounts(Core.withoutExcluded(state, sameDays));
  const total = [...counts.values()].reduce((n, h) => n + h, 0),
    totalBefore = [...before.values()].reduce((n, h) => n + h, 0);
  const delta = total - totalBefore;
  const rangeLabel =
    dateObj(dates[0]).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) +
    ' – ' +
    dateObj(dates[6]).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  const title = reviewOffset === 0 ? 'This week' : reviewOffset === -1 ? 'Last week' : `${-reviewOffset} weeks ago`;
  const elapsed = counted.length
    ? Math.min(
        7 * 24,
        counted.reduce(
          (n, d) => n + (d.date === localDateKey() ? new Date().getHours() + new Date().getMinutes() / 60 : 24),
          0,
        ),
      )
    : 0;
  const rows = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  const col = reviewColor,
    name = key => esc(reviewName(key));
  const bar = rows.length
    ? '<div class="rv-weekbar">' +
      rows
        .map(
          ([c, h]) =>
            '<i style="flex:' + h + ';background:' + col(c) + '" title="' + name(c) + ' · ' + h.toFixed(1) + ' h"></i>',
        )
        .join('') +
      (elapsed > total
        ? '<i class="gap" style="flex:' +
          (elapsed - total) +
          '" title="Not logged · ' +
          (elapsed - total).toFixed(1) +
          ' h"></i>'
        : '') +
      '</div>'
    : '<div class="rv-weekbar empty"></div>';
  const legend =
    '<div class="ovh-legend">' +
    rows
      .slice(0, 7)
      .map(
        ([c, h]) =>
          '<span><i style="background:' +
          col(c) +
          '"></i>' +
          name(c) +
          '<b>' +
          h.toFixed(h % 1 ? 1 : 0) +
          ' h</b></span>',
      )
      .join('') +
    '</div>';
  const deltaHTML = totalBefore
    ? '<span class="rv-delta ' +
      (delta >= 0 ? 'up' : 'down') +
      '">' +
      (delta >= 0 ? '▲ ' : '▼ ') +
      Math.abs(delta).toFixed(1) +
      ' h vs ' +
      (reviewOffset === 0 ? 'the same days last week' : 'the week before') +
      '</span>'
    : '';
  const yearHTML = lastYearDeltaHTML(dates, reviewOffset === 0 ? days.length : 7, total, 'week');
  const top =
    rows
      .slice(0, 10)
      .map(([c, h]) => {
        const was = before.get(c) || 0,
          d = h - was,
          max = rows[0][1] || 1;
        return (
          '<div class="rv-act"><span class="swatch" style="background:' +
          col(c) +
          '"></span><span class="rv-act-name">' +
          name(c) +
          '</span><i class="rv-act-bar"><b style="width:' +
          ((h / max) * 100).toFixed(1) +
          '%;background:' +
          col(c) +
          '"></b></i><strong>' +
          h.toFixed(1) +
          '<small>h</small></strong><span class="rv-act-d ' +
          (Math.abs(d) < 0.25 ? '' : d > 0 ? 'up' : 'down') +
          '">' +
          (Math.abs(d) < 0.25 ? '—' : (d > 0 ? '+' : '−') + Math.abs(d).toFixed(1)) +
          '</span></div>'
        );
      })
      .join('') || '<div class="panel-empty">Nothing logged this week.</div>';
  // Notes written this week
  const notes = [];
  for (const d of days)
    d.notes?.forEach((n, i) => {
      if (n && (i === 0 || d.notes[i - 1] !== n)) notes.push({ date: d.date, i, n });
    });
  const report = Analysis.dashboard(
    Core,
    days,
    state.categories,
    state.goals,
    state.preferences.accent,
    undefined,
    Core.excludedDates(state),
    Core.excludedDates(state, 'goals'),
  );
  // The week's goal targets are for its 7 days less those a tag takes off goals (1.2.1).
  const goalOff = Core.excludedDates(state, 'goals'),
    goalWeek = dates.filter(date => !goalOff.has(date));
  const moods = days.filter(d => typeof d.mood === 'number');
  // Coverage and mood share one compact card; Goals runs from the top beside them.
  const cov = elapsed ? Math.round(Math.min(1, total / elapsed) * 100) : 0;
  const moodAvg = moods.length
    ? signalText(Number((moods.reduce((n, d) => n + d.mood, 0) / moods.length).toFixed(1)))
    : '—';
  const pair =
    '<div class="ov-card rv-pair"><div><div class="ov-label">Coverage</div><div class="ov-value">' +
    cov +
    '<span class="ov-unit">%</span></div><div class="ov-foot">of the time so far</div></div><div><div class="ov-label">Mood</div><div class="ov-value">' +
    moodAvg +
    '</div><div class="ov-foot">' +
    (moods.length ? moods.length + ' check-in' + (moods.length === 1 ? '' : 's') : 'No check-ins yet') +
    '</div></div></div>';
  if (!total)
    return (
      '<div class="page page-overview page-review"><header class="page-head"><div><h1><span class="page-icon" style="--tint:var(--t-red)">' +
      icon('calendarCheck', 18) +
      '</span>Weekly Review</h1><div class="page-sub">' +
      esc(title) +
      ' · ' +
      esc(rangeLabel) +
      '</div></div><div class="toolbar">' +
      reviewModeSwitch() +
      '<div class="segmented icon-segmented"><button data-review-step="-1" aria-label="Previous week">' +
      icon('chevronLeft') +
      '</button><button data-review-step="1" aria-label="Next week" ' +
      (reviewOffset >= 0 ? 'disabled' : '') +
      '>' +
      icon('chevronRight') +
      '</button></div>' +
      (reviewOffset ? '<button class="button" data-review-step="0">This Week</button>' : '') +
      '</div></header>' +
      emptyPageCard(
        reviewOffset === 0 ? 'Nothing logged this week yet' : 'Nothing logged that week',
        'Log time on the Timeline and your week appears here — totals, each day, goals and your top activities.',
        '<button class="button primary" data-go-view="tracker">Open the Timeline</button>',
      ) +
      '</div>'
    );
  const perDay = dates.map(
    date => dayGroupHours(days.filter(d => d.date === date))[0] || { date, by: new Map(), total: 0 },
  );
  return (
    '<div class="page page-overview page-review"><header class="page-head"><div><h1><span class="page-icon" style="--tint:var(--t-red)">' +
    icon('calendarCheck', 18) +
    '</span>Weekly Review</h1><div class="page-sub">' +
    esc(title) +
    ' · ' +
    esc(rangeLabel) +
    esc(window.ChronoDayTags?.note(report.excludedDays) || '') +
    '</div></div><div class="toolbar">' +
    reviewModeSwitch() +
    '<div class="segmented icon-segmented"><button data-review-step="-1" aria-label="Previous week">' +
    icon('chevronLeft') +
    '</button><button data-review-step="1" aria-label="Next week" ' +
    (reviewOffset >= 0 ? 'disabled' : '') +
    '>' +
    icon('chevronRight') +
    '</button></div>' +
    (reviewOffset ? '<button class="button" data-review-step="0">This Week</button>' : '') +
    '<button class="button" id="review-export">Export PNG…</button></div></header>' +
    '<div class="rv-layout"><div class="rv-left"><section class="ovh"><div class="ov-label">Tracked</div><div class="ovh-value">' +
    total.toFixed(1) +
    '<span>h</span></div><div class="ov-foot">' +
    deltaHTML +
    yearHTML +
    '</div>' +
    bar +
    legend +
    '</section>' +
    '<section class="panel"><div class="panel-head"><h2>Each day</h2><span class="panel-meta">hours by group</span></div><div class="ov-chart">' +
    stackedDays(
      perDay,
      report.groups.map(g => g.label),
    ) +
    '</div></section></div>' +
    '<div class="rv-right">' +
    pair +
    '<section class="panel rv-goals"><div class="panel-head"><h2>Goals</h2><span class="panel-meta">this week</span></div>' +
    groupGoalRows(report.goalCounts, goalWeek) +
    activityGoalRows(report.goalCounts, goalWeek) +
    reviewGoalsHint() +
    '</section>' +
    (window.ChronoGoalHistory?.panel?.() || '') +
    '</div></div>' +
    '<section class="panel rv-top"><div class="panel-head"><h2>Top activities</h2><span class="panel-meta">change vs ' +
    (reviewOffset === 0 ? 'the same days last week' : 'the week before') +
    '</span></div><div class="rv-acts">' +
    top +
    '</div></section></div>'
  );
}
function bindReview() {
  document.querySelectorAll('[data-review-mode]').forEach(
    b =>
      (b.onclick = () => {
        reviewMode = b.dataset.reviewMode;
        reviewOffset = 0;
        try {
          localStorage.setItem('chrono.review.mode', reviewMode);
        } catch {}
        render();
      }),
  );
  document.querySelectorAll('[data-review-step]').forEach(
    b =>
      (b.onclick = () => {
        const v = Number(b.dataset.reviewStep);
        reviewOffset = v === 0 ? 0 : Math.min(0, reviewOffset + v);
        render();
      }),
  );
  document.querySelectorAll('[data-review-note]').forEach(
    b =>
      (b.onclick = () => {
        const [date, i] = b.dataset.reviewNote.split('|');
        selectSlots(date, Number(i), Number(i));
      }),
  );
  document.getElementById('review-export')?.addEventListener('click', exportReviewPNG);
  document.querySelector('[data-review-goals]')?.addEventListener('click', () => openSettings('goals'));
}
// A summary card drawn on a canvas: title, total, the week bar and top activities.
async function exportReviewPNG() {
  // As on the page: without the days a tag leaves out (final audit 2026-12-05, DT-02).
  const { dates, days } = reviewWeek(),
    counts = reviewCounts(Core.withoutExcluded(state, days)),
    rows = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8);
  const total = rows.length ? [...counts.values()].reduce((n, h) => n + h, 0) : 0;
  const W = 1200,
    H = 630,
    c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d'),
    dark = document.documentElement.dataset.theme !== 'light';
  const fg = dark ? '#f2f2f7' : '#1d1d1f',
    sub = dark ? 'rgba(235,235,245,.6)' : 'rgba(60,60,67,.65)';
  g.fillStyle = dark ? '#1e1e1e' : '#f5f5f7';
  g.fillRect(0, 0, W, H);
  g.fillStyle = dark ? '#2a2a2c' : '#ffffff';
  g.beginPath();
  g.roundRect(40, 40, W - 80, H - 80, 28);
  g.fill();
  g.fillStyle = sub;
  g.font = '600 26px "Segoe UI", system-ui';
  g.fillText('Chronus · Weekly Review', 84, 104);
  g.fillStyle = fg;
  g.font = '700 44px "Segoe UI", system-ui';
  g.fillText(
    dateObj(dates[0]).toLocaleDateString(undefined, { month: 'long', day: 'numeric' }) +
      ' – ' +
      dateObj(dates[6]).toLocaleDateString(undefined, { month: 'long', day: 'numeric' }),
    84,
    160,
  );
  g.font = '700 96px "Segoe UI", system-ui';
  g.fillText(total.toFixed(1), 84, 270);
  const tw = g.measureText(total.toFixed(1)).width;
  g.font = '600 34px "Segoe UI", system-ui';
  g.fillStyle = sub;
  g.fillText('h tracked', 96 + tw, 270);
  let x = 84;
  const bw = W - 168;
  for (const [code, h] of rows) {
    const w = Math.max(3, (h / (total || 1)) * bw);
    g.fillStyle = reviewColor(code);
    g.beginPath();
    g.roundRect(x, 300, Math.max(1, w - 4), 22, 6);
    g.fill();
    x += w;
  }
  rows.slice(0, 6).forEach(([code, h], i) => {
    const cx = 84 + (i % 2) * 520,
      cy = 380 + Math.floor(i / 2) * 58;
    g.fillStyle = reviewColor(code);
    g.beginPath();
    g.roundRect(cx, cy - 18, 20, 20, 6);
    g.fill();
    g.fillStyle = fg;
    g.font = '500 28px "Segoe UI", system-ui';
    g.fillText(reviewName(code).slice(0, 26), cx + 34, cy);
    g.fillStyle = sub;
    g.font = '600 28px "Segoe UI", system-ui';
    g.textAlign = 'right';
    g.fillText(h.toFixed(1) + ' h', cx + 470, cy);
    g.textAlign = 'left';
  });
  const data = c.toDataURL('image/png').split(',')[1],
    name = 'chrono-week-' + dates[0] + '.png';
  if (window.__TAURI__) {
    try {
      const saved = await window.__TAURI__.core.invoke('save_png', { name, data });
      if (saved) toast('Weekly review saved');
    } catch (e) {
      toast(e?.message || String(e));
    }
  } else {
    const a = document.createElement('a');
    a.href = 'data:image/png;base64,' + data;
    a.download = name;
    a.click();
  }
}
