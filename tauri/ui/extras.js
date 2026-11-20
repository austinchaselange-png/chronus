'use strict';

// Mood insights (Insights page), CSV export/import and the phone summary
// (Settings › Backups).
(function () {
  const tauri = window.__TAURI__;
  const $ = (s, r = document) => r.querySelector(s);
  const esc = v =>
    String(v ?? '').replace(
      /[&<>"']/g,
      ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch],
    );
  const S = () => (typeof state !== 'undefined' && state?.days ? state : null);
  const colorOf = code => (typeof uiColor === 'function' ? uiColor(cat(code)?.color) : null) || '#8e8e93';
  const slotTime24 = i => `${String(Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`;

  /* ---------- Mood insights ---------- */
  // Days with a mood check-in: how mood differs on days with 2+ hours of an
  // activity versus days without it, and by weekday.
  // A word for an average on the −2…+2 scale, so 0 doesn't read as 'no data'.
  const moodWord = v =>
    v <= -1.25 ? 'Low' : v < -0.4 ? 'Below par' : v < 0.4 ? 'Neutral' : v < 1.25 ? 'Good' : 'Great';
  function moodPanel() {
    const s = S(),
      days = s.days.filter(d => typeof d.mood === 'number' && d.date <= localDateKey()).slice(-180);
    if (days.length < 6)
      return `<section class="panel mood-panel"><div class="panel-head"><h2>Mood</h2><span class="panel-meta">${days.length} check-ins</span></div><div class="panel-empty">After a few more mood check-ins, this shows which activities go with better days.</div></section>`;
    const avg = a => a.reduce((n, d) => n + d.mood, 0) / (a.length || 1);
    const overall = avg(days);
    const hoursOf = (d, c) => d.slots.filter(v => v === c).length / 2;
    const codes = s.categories.filter(c => c.active && c.code !== 'X').map(c => c.code);
    const rows = codes
      .map(c => {
        const withIt = days.filter(d => hoursOf(d, c) >= 2),
          without = days.filter(d => hoursOf(d, c) < 2);
        return withIt.length >= 3 && without.length >= 3
          ? { c, diff: avg(withIt) - avg(without), n: withIt.length }
          : null;
      })
      .filter(Boolean)
      .sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff))
      .slice(0, 6);
    const max = Math.max(0.1, ...rows.map(r => Math.abs(r.diff)));
    const wd = Array.from({ length: 7 }, (_, i) => {
      const a = days.filter(d => new Date(`${d.date}T12:00:00`).getDay() === i);
      return { i, n: a.length, m: a.length ? avg(a) : null };
    });
    const names = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const ms = wd.filter(w => w.m != null).map(w => w.m),
      lo = Math.min(...ms) - 0.15,
      hi = Math.max(...ms),
      span = Math.max(0.1, hi - lo);
    const fmt = v => (typeof signalText === 'function' ? signalText(Number(v.toFixed(1))) : v.toFixed(1));
    return `<section class="panel mood-panel"><div class="panel-head"><h2>Mood</h2><span class="panel-meta">average ${moodWord(overall)} (${fmt(overall)}) · ${days.length} check-ins</span></div>
      <div class="mood-cols"><div><div class="mood-sub">With 2+ hours of…</div>${rows.length ? rows.map(r => `<div class="mood-row"><span class="swatch" style="background:${colorOf(r.c)}"></span><span class="mood-name">${esc(cat(r.c)?.name || r.c)}</span><span class="mood-bar"><i class="${r.diff >= 0 ? 'up' : 'down'}" style="width:${((Math.abs(r.diff) / max) * 50).toFixed(1)}%"></i></span><b class="${r.diff >= 0 ? 'up' : 'down'}">${r.diff >= 0 ? '+' : '−'}${Math.abs(r.diff).toFixed(1)}</b></div>`).join('') : '<div class="panel-empty">No clear pattern yet.</div>'}</div>
      <div><div class="mood-sub">By weekday</div><div class="mood-week">${[1, 2, 3, 4, 5, 6, 0]
        .map(i => {
          const w = wd[i];
          return `<div title="${names[i]} · ${w.m == null ? 'no check-ins' : fmt(w.m) + ' over ' + w.n}"><i style="height:${w.m == null ? 0 : (8 + ((w.m - lo) / span) * 92).toFixed(0)}%"></i><span>${names[i][0]}</span></div>`;
        })
        .join('')}</div></div></div>
      <p class="mood-foot">Differences in average mood. Patterns, not causes.</p></section>`;
  }
  onRendered(() => {
    if (document.body.dataset.page !== 'analysis' || !S()) return;
    const page = document.querySelector('#app > .page');
    if (!page || page.querySelector('.mood-panel')) return;
    page.insertAdjacentHTML('beforeend', moodPanel());
  });

  /* ---------- CSV ---------- */
  const cell = v => {
    const t = String(v ?? '');
    return /[",\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
  };
  function toCSV() {
    const s = S(),
      out = ['date,time,code,activity,secondary,planned,note,project,with'];
    const proj = id => s.projects?.find(p => p.id === id)?.name || '';
    for (const d of [...s.days].sort((a, b) => (a.date < b.date ? -1 : 1)))
      for (let i = 0; i < 48; i++) {
        const code = d.slots[i];
        if (!code && !d.notes?.[i]) continue;
        out.push(
          [
            d.date,
            slotTime24(i),
            code || '',
            cat(code)?.name || '',
            d.secondarySlots?.[i] || '',
            d.planned?.[i] ? 'yes' : '',
            d.notes?.[i] || '',
            proj(d.projects?.[i]),
            d.withSlots?.[i] || '',
          ]
            .map(cell)
            .join(','),
        );
      }
    return '﻿' + out.join('\r\n') + '\r\n';
  }
  function parseCSV(text) {
    const rows = [];
    let row = [],
      v = '',
      q = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (q) {
        if (ch === '"' && text[i + 1] === '"') {
          v += '"';
          i++;
        } else if (ch === '"') q = false;
        else v += ch;
        continue;
      }
      if (ch === '"') q = true;
      else if (ch === ',') {
        row.push(v);
        v = '';
      } else if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && text[i + 1] === '\n') i++;
        row.push(v);
        rows.push(row);
        row = [];
        v = '';
      } else v += ch;
    }
    if (v || row.length) {
      row.push(v);
      rows.push(row);
    }
    return rows.filter(r => r.some(x => x.trim()));
  }
  async function exportCSV() {
    if (!tauri) {
      toast('CSV export needs the desktop app');
      return;
    }
    // The export covers every day, so the older history must be on the page first.
    if (typeof requireFullHistory === 'function' && !(await requireFullHistory('the CSV'))) return;
    try {
      if (await tauri.core.invoke('save_text', { name: `chronus-${localDateKey()}.csv`, kind: 'csv', text: toCSV() }))
        toast('CSV saved');
    } catch (e) {
      toast(String(e));
    }
  }
  async function importCSV() {
    if (!tauri) {
      toast('CSV import needs the desktop app');
      return;
    }
    if (typeof requireFullHistory === 'function' && !(await requireFullHistory('importing a CSV'))) return;
    let text;
    try {
      text = await tauri.core.invoke('open_text');
    } catch (e) {
      toast(String(e));
      return;
    }
    if (!text) return;
    const rows = parseCSV(text),
      head = rows.shift()?.map(h => h.trim().toLowerCase()) || [];
    const at = k => head.indexOf(k),
      iDate = at('date'),
      iTime = at('time'),
      iCode = at('code'),
      iName = at('activity');
    if (iDate < 0 || iTime < 0 || (iCode < 0 && iName < 0)) {
      toast('The CSV needs date, time and code (or activity) columns');
      return;
    }
    const s = S(),
      byName = new Map(s.categories.map(c => [c.name.toLowerCase(), c.code]));
    const items = [],
      skipped = [],
      outside = [];
    for (const r of rows) {
      const date = (r[iDate] || '').trim(),
        m = /^(\d{1,2}):(\d{2})/.exec((r[iTime] || '').trim());
      let code = iCode >= 0 ? (r[iCode] || '').trim() : '';
      if (!cat(code) && iName >= 0) code = byName.get((r[iName] || '').trim().toLowerCase()) || '';
      const idx = m ? Number(m[1]) * 2 + (Number(m[2]) >= 30 ? 1 : 0) : -1;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || idx < 0 || idx > 47 || !cat(code)) {
        skipped.push(r);
        continue;
      }
      // A date the tracker has no day for (before it starts, or too far ahead).
      if (!dayByDate(date)) {
        outside.push(date);
        continue;
      }
      items.push({ key: `${date}|${idx}`, code });
    }
    const range = outside.length
      ? (() => {
          const sorted = [...outside].sort();
          return sorted[0] === sorted.at(-1) ? sorted[0] : `${sorted[0]} to ${sorted.at(-1)}`;
        })()
      : '';
    const outsideNote = outside.length
      ? `\n${outside.length} rows are dated ${range}, outside your tracker (${state.days[0]?.date} to ${state.days.at(-1)?.date}), and will be skipped.`
      : '';
    if (!items.length) {
      toast(
        `Nothing to import (${skipped.length + outside.length} rows skipped${outside.length ? `, ${outside.length} outside your tracker's dates` : ''})`,
      );
      return;
    }
    const replaced = items.filter(x => {
      const [d, i] = x.key.split('|');
      const v = dayByDate(d).slots[Number(i)];
      return v && v !== x.code;
    }).length;
    if (
      !confirm(
        `Import ${items.length / 2} hours from the CSV?${replaced ? `\n\n${replaced / 2} hours you already logged will be replaced.` : ''}${skipped.length ? `\n${skipped.length} rows have no usable date, time or activity and will be skipped.` : ''}${outsideNote}\n\nYou can undo this with Ctrl+Z.`,
      )
    )
      return;
    const codeFor = new Map(items.map(x => [x.key, x.code]));
    performEdit({
      label: 'Import CSV',
      affectedKeys: [...codeFor.keys()],
      apply: list => {
        for (const { key, day, index } of list) {
          day.slots[index] = codeFor.get(key);
          Core.ensureSecondarySlots(day)[index] = null;
          day.planned[index] = false;
        }
      },
    });
    toast(`Imported ${items.length / 2} hours`);
  }

  /* ---------- Phone summary ---------- */
  // A single read-only web page (no scripts, no data beyond the summary) you can
  // save to Google Drive and open on your phone.
  function phoneHTML() {
    const s = S(),
      today = localDateKey();
    const week = typeof reviewWeek === 'function' ? reviewWeek(0) : { days: [] };
    const tally = days => {
      const m = new Map();
      for (const d of days)
        d.slots.forEach(v => {
          if (v && v !== 'X') m.set(v, (m.get(v) || 0) + 0.5);
        });
      return [...m.entries()].sort((a, b) => b[1] - a[1]);
    };
    const t = s.days.find(d => d.date === today);
    const runs = [];
    if (t)
      for (let i = 0; i < 48;) {
        const c = t.slots[i];
        let j = i;
        while (j + 1 < 48 && t.slots[j + 1] === c) j++;
        if (c) runs.push({ c, a: i, b: j + 1 });
        i = j + 1;
      }
    const list = rows =>
      rows
        .slice(0, 10)
        .map(
          ([c, h]) =>
            `<li><i style="background:${colorOf(c)}"></i>${esc(cat(c)?.name || c)}<b>${h.toFixed(1)} h</b></li>`,
        )
        .join('');
    const total = rows => rows.reduce((n, r) => n + r[1], 0).toFixed(1);
    const wk = tally(week.days),
      td = tally(t ? [t] : []);
    return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Chronus summary</title><style>
:root{color-scheme:light dark;--bg:#f2f2f7;--card:#fff;--fg:#1c1c1e;--mute:#8e8e93}@media(prefers-color-scheme:dark){:root{--bg:#000;--card:#1c1c1e;--fg:#f2f2f7}}
body{margin:0;padding:16px;background:var(--bg);color:var(--fg);font:15px/1.4 -apple-system,system-ui,"Segoe UI",sans-serif}h1{font-size:22px;margin:4px 0 2px}.sub{color:var(--mute);font-size:13px;margin-bottom:14px}
section{background:var(--card);border-radius:12px;padding:14px 16px;margin-bottom:12px}h2{font-size:13px;color:var(--mute);margin:0 0 8px;font-weight:600}.big{font-size:30px;font-weight:700}
ul{list-style:none;margin:0;padding:0}li{display:flex;align-items:center;gap:8px;padding:5px 0}li i{width:10px;height:10px;border-radius:50%}li b{margin-left:auto;font-weight:600}
.run{display:flex;gap:8px;padding:4px 0;font-size:14px}.run span{color:var(--mute);width:96px;flex:none}</style></head><body>
<h1>Chronus</h1><div class="sub">Updated ${esc(new Date().toLocaleString())} · read-only</div>
<section><h2>Today</h2><div class="big">${total(td)} h</div><ul>${list(td)}</ul></section>
${runs.length ? `<section><h2>Today, in order</h2>${runs.map(r => `<div class="run"><span>${slotTime24(r.a)}–${r.b === 48 ? '24:00' : slotTime24(r.b)}</span>${esc(cat(r.c)?.name || r.c)}</div>`).join('')}</section>` : ''}
<section><h2>This week</h2><div class="big">${total(wk)} h</div><ul>${list(wk)}</ul></section></body></html>`;
  }
  async function exportPhone() {
    if (!tauri) {
      toast('Needs the desktop app');
      return;
    }
    try {
      if (await tauri.core.invoke('save_text', { name: 'chronus-summary.html', kind: 'html', text: phoneHTML() }))
        toast('Summary saved. Put it in Google Drive to open it on your phone.');
    } catch (e) {
      toast(String(e));
    }
  }

  // Settings › Backups: CSV and phone rows.
  onRendered(() => {
    const pane = document.querySelector('[data-pane="data"]');
    if (!pane || $('#extras-group', pane) || typeof settingsRow !== 'function') return;
    pane.insertAdjacentHTML(
      'afterbegin',
      `<div class="settings-group" id="extras-group"><h2>Spreadsheet and phone</h2><div class="form-group">${settingsRow('Export CSV', 'Every logged half-hour as a row: date, time, activity, note, project. Opens in Excel or Google Sheets.', '<button class="button" id="csv-export">Export CSV…</button>')}${settingsRow('Import CSV', 'Log time from a CSV with date, time and code (or activity) columns. Shows what will change first; Ctrl+Z undoes it.', '<button class="button" id="csv-import">Import CSV…</button>')}${settingsRow('Phone summary', 'A read-only page with today and this week. Save it to Google Drive to view it on your phone.', '<button class="button" id="phone-export">Save summary…</button>')}</div></div>`,
    );
    $('#csv-export', pane).onclick = exportCSV;
    $('#csv-import', pane).onclick = importCSV;
    $('#phone-export', pane).onclick = exportPhone;
  });

  window.ChronoExtras = { toCSV, parseCSV, phoneHTML, moodPanel, exportCSV, importCSV };
})();
