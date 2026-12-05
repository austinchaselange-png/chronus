'use strict';

// Sleep consistency (Insights) and Year Wrapped (Weekly Review › Year › Wrapped).
(function () {
  const esc = v =>
    String(v ?? '').replace(
      /[&<>"']/g,
      ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch],
    );
  const S = () => (typeof state !== 'undefined' && state?.days ? state : null);
  const colorOf = code => (typeof uiColor === 'function' ? uiColor(cat(code)?.color) : null) || '#8e8e93';
  const addDays = (date, n) => {
    const d = new Date(`${date}T12:00:00`);
    d.setDate(d.getDate() + n);
    return localDateKey(d);
  };

  /* ---------- Sleep ---------- */
  function sleepCodes() {
    return new Set(
      S()
        .categories.filter(c => c.group === 'Sleep' || /sleep|nap/i.test(c.name))
        .map(c => c.code),
    );
  }
  // Nights: runs of 3 h or more of sleep, joined across midnight. Each night
  // belongs to the date you woke up. Times are minutes from midnight of that
  // wake date (bedtime is usually negative, e.g. -60 = 11 PM).
  function nights(daysBack = 60) {
    const s = S(),
      codes = sleepCodes(),
      byDate = new Map(s.days.map(d => [d.date, d]));
    const today = localDateKey(),
      start = addDays(today, -daysBack);
    const out = [];
    let run = null;
    const close = () => {
      if (run && run.len >= 6) out.push(run);
      run = null;
    };
    for (let date = start; date <= today; date = addDays(date, 1)) {
      const d = byDate.get(date);
      for (let i = 0; i < 48; i++) {
        const asleep = d && codes.has(d.slots[i]) && !(date === today && Core.isFuturePlanned?.(d, i));
        if (asleep) {
          if (!run) run = { startDate: date, startSlot: i, len: 0 };
          run.len++;
          run.endDate = date;
          run.endSlot = i + 1;
        } else close();
      }
    }
    close();
    return out
      .map(r => {
        const wake = r.endDate,
          bedOffset =
            r.startDate === wake
              ? 0
              : -1440 * Math.round((new Date(`${wake}T12:00:00`) - new Date(`${r.startDate}T12:00:00`)) / 864e5);
        return {
          date: wake,
          bed: bedOffset + r.startSlot * 30,
          wake: r.endSlot * 30,
          hours: r.len / 2,
          weekend: [0, 6].includes(new Date(`${wake}T12:00:00`).getDay()),
        };
      })
      .filter(n => n.wake <= 16 * 60 && n.bed >= -10 * 60); // night sleep, not long afternoon naps
  }
  const avg = a => a.reduce((n, v) => n + v, 0) / (a.length || 1);
  const sd = a => {
    const m = avg(a);
    return Math.sqrt(avg(a.map(v => (v - m) ** 2)));
  };
  const clock = mins => {
    const m = (((Math.round(mins / 5) * 5) % 1440) + 1440) % 1440,
      h = Math.floor(m / 60);
    return window.TimeTrackerCore
      ? window.TimeTrackerCore.clockText(h * 60 + (m % 60))
      : `${h % 12 || 12}:${String(m % 60).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
  };
  const dur = mins => {
    const m = Math.round(Math.abs(mins));
    return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60 ? (m % 60) + ' min' : ''}`.trim() : `${m} min`;
  };

  function sleepPanel() {
    const all = nights(60);
    if (all.length < 5)
      return `<section class="panel sleep-panel"><div class="panel-head"><h2>Sleep</h2><span class="panel-meta">last 60 days</span></div><div class="panel-empty">Log a few more nights of sleep to see how regular your bedtime and wake time are.</div></section>`;
    const beds = all.map(n => n.bed),
      wakes = all.map(n => n.wake);
    const sdBed = sd(beds),
      sdWake = sd(wakes);
    const score = Math.max(0, Math.min(100, Math.round(100 - (sdBed + sdWake) / 2 / 1.2)));
    const wk = all.filter(n => !n.weekend),
      we = all.filter(n => n.weekend);
    const mid = list => avg(list.map(n => (n.bed + n.wake) / 2));
    const jetlag = wk.length >= 3 && we.length >= 2 ? mid(we) - mid(wk) : null;
    const word =
      score >= 80 ? 'Very regular' : score >= 60 ? 'Fairly regular' : score >= 40 ? 'Irregular' : 'Very irregular';
    const card = (label, value, foot) =>
      `<div class="sl-stat"><div class="ov-label">${label}</div><div class="sl-value">${value}</div><div class="ov-foot">${foot}</div></div>`;
    // Last 14 nights as bars from bedtime to wake time (8 PM → noon).
    const last = all.slice(-14),
      lo = -4 * 60,
      hi = 12 * 60,
      pct = v => (((Math.max(lo, Math.min(hi, v)) - lo) / (hi - lo)) * 100).toFixed(1);
    const bars = last
      .map(
        n =>
          `<div class="sl-night" title="${esc(new Date(`${n.date}T12:00:00`).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }))} · ${clock(n.bed)} – ${clock(n.wake)} · ${n.hours} h"><i style="top:${pct(n.bed)}%;height:${(pct(n.wake) - pct(n.bed)).toFixed(1)}%" class="${n.weekend ? 'we' : ''}"></i><span>${new Date(`${n.date}T12:00:00`).toLocaleDateString(undefined, { weekday: 'narrow' })}</span></div>`,
      )
      .join('');
    const guide = (v, l) => `<div class="sl-guide" style="top:${pct(v)}%"><span>${l}</span></div>`;
    return `<section class="panel sleep-panel"><div class="panel-head"><h2>Sleep</h2><span class="panel-meta">${all.length} nights · last 60 days</span></div>
      <div class="sl-grid"><div class="sl-stats">
        ${card('Consistency', `${score}<small>/100</small>`, word)}
        ${card('Bedtime', clock(avg(beds)), `± ${dur(sdBed)} night to night`)}
        ${card('Wake time', clock(avg(wakes)), `± ${dur(sdWake)} night to night`)}
        ${card('Sleep', `${avg(all.map(n => n.hours)).toFixed(1)}<small> h</small>`, 'a night on average')}
        ${card('Social jet lag', jetlag === null ? '—' : dur(jetlag), jetlag === null ? 'Needs weekday and weekend nights' : `weekends ${jetlag >= 0 ? 'later' : 'earlier'} than weekdays`)}
      </div>
      <div class="sl-chart"><div class="sl-plot">${guide(-120, '10 PM')}${guide(0, '12 AM')}${guide(360, '6 AM')}${guide(600, '10 AM')}${bars}</div><div class="sl-legend"><span><i></i>Weekday</span><span><i class="we"></i>Weekend</span></div></div></div></section>`;
  }
  onRendered(() => {
    if (document.body.dataset.page !== 'analysis' || !S()) return;
    const page = document.querySelector('#app > .page');
    if (!page || page.querySelector('.sleep-panel')) return;
    const mood = page.querySelector('.mood-panel');
    mood ? mood.insertAdjacentHTML('beforebegin', sleepPanel()) : page.insertAdjacentHTML('beforeend', sleepPanel());
  });

  /* ---------- Year Wrapped ---------- */
  function wrappedData(year) {
    const s = S(),
      days = s.days.filter(d => d.date.startsWith(String(year)) && d.date <= localDateKey());
    const counts = new Map(),
      groups = new Map(),
      months = Array(12).fill(0);
    let total = 0;
    for (const d of Core.realizedDays(days))
      d.slots.forEach(v => {
        if (!v || v === 'X') return;
        counts.set(v, (counts.get(v) || 0) + 0.5);
        const g = cat(v)?.group || 'Other';
        groups.set(g, (groups.get(g) || 0) + 0.5);
        months[Number(d.date.slice(5, 7)) - 1] += 0.5;
        total += 0.5;
      });
    const top = [...counts.entries()].sort((a, b) => b[1] - a[1]);
    let best = 0,
      run = 0,
      prev = null;
    for (const d of [...days].sort((a, b) => (a.date < b.date ? -1 : 1))) {
      const ok = Core.completion(d).ratio === 1;
      run = ok ? (prev && addDays(prev, 1) === d.date ? run + 1 : 1) : 0;
      prev = ok ? d.date : null;
      best = Math.max(best, run);
    }
    const bestMonth = months.indexOf(Math.max(...months));
    const busiest = days
      .map(d => ({
        date: d.date,
        h: d.slots.filter(v => v && v !== 'X' && !/sleep/i.test(cat(v)?.name || '')).length / 2,
      }))
      .sort((a, b) => b.h - a.h)[0];
    const moods = days.filter(d => typeof d.mood === 'number');
    const notes = days.reduce((n, d) => n + (d.notes || []).filter((x, i, a) => x && x !== a[i - 1]).length, 0);
    const logged = days.filter(d => d.slots.some(v => v && v !== 'X')).length;
    return {
      year,
      total,
      top,
      groups: [...groups.entries()].sort((a, b) => b[1] - a[1]),
      months,
      best,
      bestMonth,
      busiest,
      moods: moods.length,
      notes,
      logged,
      sleep: nights(400).filter(n => n.date.startsWith(String(year))),
    };
  }
  let wrappedYear = null;
  function wrappedHTML() {
    const w = wrappedData(wrappedYear);
    const monthName = i => new Date(w.year, i, 1).toLocaleDateString(undefined, { month: 'long' });
    const head = `<header class="page-head"><div><h1><span class="page-icon" style="--tint:var(--t-red)">${icon('calendarCheck', 18)}</span>${w.year} Wrapped</h1><div class="page-sub">Your year in Chronus</div></div><div class="toolbar"><div class="segmented icon-segmented"><button data-wrapped-year="${w.year - 1}" aria-label="Previous year">${icon('chevronLeft')}</button><button data-wrapped-year="${w.year + 1}" aria-label="Next year" ${w.year >= new Date().getFullYear() ? 'disabled' : ''}>${icon('chevronRight')}</button></div><button class="button" id="wrapped-close">Back to review</button><button class="button primary" id="wrapped-export">Export image…</button></div></header>`;
    if (!w.total)
      return `<div class="page page-overview page-wrapped">${head}${emptyPageCard(`Nothing logged in ${w.year}`, 'Wrapped fills in as you log time.', '')}</div>`;
    const maxM = Math.max(1, ...w.months);
    const sleepAvg = w.sleep.length ? avg(w.sleep.map(n => n.hours)).toFixed(1) : null;
    const top5 = w.top.slice(0, 5);
    return `<div class="page page-overview page-wrapped">${head}
      <section class="wr-hero"><div class="wr-big">${Math.round(w.total).toLocaleString()}<span>hours tracked</span></div><div class="wr-sub">across ${w.logged} days${w.best ? ` · best streak ${w.best} days` : ''}</div></section>
      <div class="wr-cards">
        <div class="wr-card"><div class="ov-label">Top activity</div><div class="wr-v"><i style="background:${colorOf(top5[0][0])}"></i>${esc(cat(top5[0][0])?.name || top5[0][0])}</div><div class="ov-foot">${Math.round(top5[0][1])} h · ${Math.round((top5[0][1] / w.total) * 100)}% of your time</div></div>
        <div class="wr-card"><div class="ov-label">Biggest month</div><div class="wr-v">${monthName(w.bestMonth)}</div><div class="ov-foot">${Math.round(w.months[w.bestMonth])} h tracked</div></div>
        <div class="wr-card"><div class="ov-label">Busiest day</div><div class="wr-v">${w.busiest ? esc(new Date(`${w.busiest.date}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })) : '—'}</div><div class="ov-foot">${w.busiest ? w.busiest.h + ' h awake and logged' : ''}</div></div>
        <div class="wr-card"><div class="ov-label">Sleep</div><div class="wr-v">${sleepAvg ? sleepAvg + ' h' : '—'}</div><div class="ov-foot">${w.sleep.length} nights logged</div></div>
      </div>
      <div class="grid overview-lower two">
        <section class="panel"><div class="panel-head"><h2>Top five</h2><span class="panel-meta">hours</span></div><div class="rv-acts">${top5.map(([c, h]) => `<div class="rv-act"><span class="swatch" style="background:${colorOf(c)}"></span><span class="rv-act-name">${esc(cat(c)?.name || c)}</span><i class="rv-act-bar"><b style="width:${((h / top5[0][1]) * 100).toFixed(1)}%;background:${colorOf(c)}"></b></i><strong>${Math.round(h)}<small>h</small></strong><span class="rv-act-d"></span></div>`).join('')}</div></section>
        <section class="panel"><div class="panel-head"><h2>Month by month</h2><span class="panel-meta">hours tracked</span></div><div class="wr-months">${w.months.map((h, i) => `<div title="${monthName(i)} · ${Math.round(h)} h"><i style="height:${((h / maxM) * 100).toFixed(1)}%"${i === w.bestMonth ? ' class="best"' : ''}></i><span>${monthName(i)[0]}</span></div>`).join('')}</div></section>
      </div>
      <section class="panel"><div class="panel-head"><h2>Where the year went</h2><span class="panel-meta">by group</span></div><div class="rv-weekbar">${w.groups.map(([g, h]) => `<i style="flex:${h};background:${typeof groupColor === 'function' ? groupColor(g) : '#8e8e93'}" title="${esc(g)} · ${Math.round(h)} h"></i>`).join('')}</div><div class="ovh-legend">${w.groups.map(([g, h]) => `<span><i style="background:${typeof groupColor === 'function' ? groupColor(g) : '#8e8e93'}"></i>${esc(g)}<b>${Math.round((h / w.total) * 100)}%</b></span>`).join('')}</div></section>
      <p class="wr-foot">${w.moods} mood check-ins · ${w.notes} notes written</p></div>`;
  }
  function openWrapped(year = new Date().getFullYear()) {
    wrappedYear = year;
    const app = document.getElementById('app');
    app.innerHTML = wrappedHTML();
    app.scrollTop = 0;
    document.body.dataset.wrapped = '1';
  }
  // A "Wrapped" button on the yearly review.
  onRendered(() => {
    delete document.body.dataset.wrapped;
    if (document.body.dataset.page !== 'review' || typeof reviewMode === 'undefined' || reviewMode !== 'year') return;
    const bar = document.querySelector('.page-review .toolbar');
    if (!bar || bar.querySelector('#open-wrapped')) return;
    const year = new Date().getFullYear() + (typeof reviewOffset === 'number' ? reviewOffset : 0);
    bar.insertAdjacentHTML(
      'beforeend',
      `<button class="button primary" id="open-wrapped" data-year="${year}">${year} Wrapped</button>`,
    );
  });
  document.addEventListener('click', e => {
    if (e.target.closest('#open-wrapped')) openWrapped(Number(e.target.closest('#open-wrapped').dataset.year));
    const y = e.target.closest('[data-wrapped-year]');
    if (y && !y.disabled) openWrapped(Number(y.dataset.wrappedYear));
    if (e.target.closest('#wrapped-close')) render();
    if (e.target.closest('#wrapped-export')) exportWrapped();
  });

  // A shareable 1080×1350 image.
  async function exportWrapped() {
    const w = wrappedData(wrappedYear),
      c = document.createElement('canvas'),
      W = 1080,
      H = 1350;
    c.width = W;
    c.height = H;
    const g = c.getContext('2d'),
      font = (wt, px) => `${wt} ${px}px "Segoe UI Variable Display","Segoe UI",system-ui,sans-serif`;
    g.fillStyle = '#111113';
    g.fillRect(0, 0, W, H);
    g.fillStyle = '#8e8e93';
    g.font = font(600, 34);
    g.fillText('CHRONUS', 80, 120);
    g.fillStyle = '#f2f2f7';
    g.font = font(700, 96);
    g.fillText(`${w.year} Wrapped`, 80, 230);
    g.font = font(700, 200);
    g.fillText(Math.round(w.total).toLocaleString(), 80, 470);
    g.fillStyle = '#aeaeb2';
    g.font = font(500, 40);
    g.fillText(`hours tracked across ${w.logged} days`, 86, 530);
    let y = 640;
    g.fillStyle = '#f2f2f7';
    g.font = font(600, 42);
    g.fillText('Top five', 80, y);
    y += 40;
    const top = w.top.slice(0, 5),
      max = top[0]?.[1] || 1;
    for (const [code, h] of top) {
      y += 70;
      g.fillStyle = '#d1d1d6';
      g.font = font(500, 36);
      g.fillText(cat(code)?.name || code, 80, y);
      g.textAlign = 'right';
      g.fillText(`${Math.round(h)} h`, W - 80, y);
      g.textAlign = 'left';
      g.fillStyle = '#2c2c2e';
      g.beginPath();
      g.roundRect(80, y + 16, W - 160, 14, 7);
      g.fill();
      g.fillStyle = colorOf(code);
      g.beginPath();
      g.roundRect(80, y + 16, ((W - 160) * h) / max, 14, 7);
      g.fill();
    }
    y += 120;
    const stat = (x, label, value) => {
      g.fillStyle = '#8e8e93';
      g.font = font(500, 30);
      g.fillText(label, x, y);
      g.fillStyle = '#f2f2f7';
      g.font = font(700, 54);
      g.fillText(value, x, y + 66);
    };
    stat(80, 'Best streak', `${w.best} days`);
    stat(420, 'Biggest month', new Date(w.year, w.bestMonth, 1).toLocaleDateString(undefined, { month: 'long' }));
    stat(800, 'Sleep', w.sleep.length ? `${avg(w.sleep.map(n => n.hours)).toFixed(1)} h` : '—');
    const data = c.toDataURL('image/png').split(',')[1];
    try {
      if (window.__TAURI__) {
        if (await window.__TAURI__.core.invoke('save_png', { name: `chronus-${w.year}-wrapped.png`, data }))
          toast('Wrapped image saved');
      } else toast('Export needs the desktop app');
    } catch (err) {
      toast(String(err));
    }
  }

  window.ChronoSleep = { nights, sleepPanel };
  window.ChronoWrapped = { open: openWrapped, data: wrappedData, exportWrapped };
})();
