'use strict';

// Notes view: every note in the tracker, newest day first, with search. A note
// covers a stretch of half-hours; each stretch is one row. Clicking a row opens
// the Timeline at that time with the note editor ready. Read-only here: all edits
// go through the note editor in app.js.

let notesQuery = '';
let notesActivity = null; // activity code the list is narrowed to, or null for all
let notesLimit = 120;
const NOTES_STEP = 120;

function collectNotes() {
  const out = [];
  const days = allTimelineDays();
  for (let d = days.length - 1; d >= 0; d--) {
    const day = days[d];
    if (!day.notes.some(Boolean)) continue;
    let start = -1;
    for (let i = 0; i <= Core.SLOT_COUNT; i++) {
      const note = i < Core.SLOT_COUNT ? day.notes[i] : null;
      if (start >= 0 && note !== day.notes[start]) {
        out.push({
          date: day.date,
          start,
          end: i - 1,
          note: day.notes[start],
          code: day.slots[start],
          with: Core.withAt(day, start),
        });
        start = -1;
      }
      if (note && start < 0) start = i;
    }
  }
  return out;
}

function notesMatching(entries, query, code = notesActivity) {
  if (code) entries = entries.filter(entry => (entry.code ?? '_') === code);
  const q = query.trim().toLowerCase();
  if (!q) return entries;
  return entries.filter(entry => {
    const activity = cat(entry.code)?.name || '';
    return (
      entry.note.toLowerCase().includes(q) ||
      activity.toLowerCase().includes(q) ||
      (entry.with ? withName(entry.with) || '' : '').toLowerCase().includes(q) ||
      dateLabel(entry.date).toLowerCase().includes(q)
    );
  });
}

function noteLength(entry) {
  const hours = (entry.end - entry.start + 1) / 2;
  return hours >= 1 ? `${hours % 1 ? hours.toFixed(1) : hours} hr` : '30 min';
}

function noteRowHTML(entry, query) {
  const c = cat(entry.code),
    color = c && entry.code !== 'X' ? uiColor(c.color) : null;
  const name = entry.code === 'X' ? 'Not tracked' : c?.name || 'Unlogged';
  const time = `${slotLabels[entry.start]} – ${slotLabels[entry.end + 1] || '12:00 AM'}`;
  return `<button type="button" class="nv-row" data-note-open="${esc(entry.date)}|${entry.start}" style="--note-tint:${color || 'var(--label-3)'}">
    <span class="nv-bar" aria-hidden="true"></span>
    <span class="nv-main"><span class="nv-text">${highlight(entry.note, query)}</span><span class="nv-meta"><span class="nv-tag">${esc(name)}</span>${entry.with ? `<span class="nv-with">${icon('people', 12)}${esc(withName(entry.with))}</span>` : ''}<span class="nv-time">${esc(time)}</span><span class="nv-dot" aria-hidden="true">·</span><span>${noteLength(entry)}</span></span></span>
    <span class="nv-go" aria-hidden="true">${icon('chevronRight', 12)}</span>
  </button>`;
}

// Activity filter: the activities that have notes, most-noted first.
function notesFilterHTML(all) {
  const counts = new Map();
  for (const entry of all) counts.set(entry.code ?? '_', (counts.get(entry.code ?? '_') || 0) + 1);
  if (counts.size < 2) return '';
  const chip = (code, label, count, color) =>
    `<button type="button" class="nv-chip${notesActivity === code ? ' is-on' : ''}" data-note-filter="${esc(code ?? '')}" aria-pressed="${notesActivity === code}"${color ? ` style="--note-tint:${color}"` : ''}>${color ? '<i aria-hidden="true"></i>' : ''}${esc(label)}<b>${count}</b></button>`;
  const chips = [...counts]
    .sort((a, b) => b[1] - a[1])
    .map(([code, count]) => {
      const c = code === '_' ? null : cat(code);
      const label = code === 'X' ? 'Not tracked' : c?.name || 'Unlogged';
      return chip(code, label, count, c && code !== 'X' ? uiColor(c.color) : 'var(--label-3)');
    });
  return `<div class="nv-filters" role="group" aria-label="Filter notes by activity">${chip(null, 'All', all.length, null)}${chips.join('')}</div>`;
}

// Marks the search text inside an (escaped) note.
function highlight(text, query) {
  const q = query.trim();
  if (!q) return esc(text);
  const lower = text.toLowerCase(),
    needle = q.toLowerCase();
  let out = '',
    at = 0,
    hit;
  while ((hit = lower.indexOf(needle, at)) >= 0) {
    out += esc(text.slice(at, hit)) + `<mark>${esc(text.slice(hit, hit + q.length))}</mark>`;
    at = hit + q.length;
  }
  return out + esc(text.slice(at));
}

function notesListHTML() {
  const all = collectNotes(),
    matches = notesMatching(all, notesQuery),
    shown = matches.slice(0, notesLimit);
  if (!all.length) {
    return emptyPageCard(
      'No notes yet',
      `Select time on the Timeline, then press <kbd>${esc(shortcutLabel('Alt+N'))}</kbd> or right-click and choose Add Note. Notes you write show up here, searchable.`,
      '<button class="button primary" data-go-view="tracker">Open the Timeline</button>',
    );
  }
  if (notesActivity && !all.some(e => (e.code ?? '_') === notesActivity)) notesActivity = null;
  const filters = notesFilterHTML(all);
  if (!matches.length) {
    const what = notesQuery.trim() ? `matches “${esc(notesQuery.trim())}”` : 'matches this filter';
    return `${filters}<div class="nv-empty"><span class="nv-empty-art">${icon('search', 20)}</span><strong>No matches</strong><span>Nothing in your notes ${what}.</span></div>`;
  }
  const today = localDateKey(),
    perDay = new Map();
  for (const e of matches) perDay.set(e.date, (perDay.get(e.date) || 0) + 1);
  const found = notesQuery.trim()
    ? `<div class="nv-found" role="status">${matches.length} match${matches.length === 1 ? '' : 'es'} for “${esc(notesQuery.trim())}”</div>`
    : '';
  let html = filters + found,
    lastDate = null,
    lastMonth = null;
  for (const entry of shown) {
    if (entry.date !== lastDate) {
      if (lastDate) html += '</div></section>';
      const month = entry.date.slice(0, 7),
        d = dateObj(entry.date),
        count = perDay.get(entry.date);
      if (month !== lastMonth) {
        html += `<h2 class="nv-month">${esc(d.toLocaleDateString(undefined, { month: 'long', year: 'numeric' }))}</h2>`;
        lastMonth = month;
      }
      html += `<section class="nv-day${entry.date === today ? ' is-today' : ''}"><h3 class="nv-date" title="${esc(FORMAT.long.format(d))}"><span class="nv-wd">${esc(FORMAT.weekday.format(d))}</span><span class="nv-dn">${d.getDate()}</span>${count > 1 ? `<span class="nv-dc" aria-hidden="true">${count} notes</span>` : ''}<span class="nv-sr">${esc(FORMAT.long.format(d))}, ${count} note${count === 1 ? '' : 's'}</span></h3><div class="nv-list">`;
      lastDate = entry.date;
    }
    html += noteRowHTML(entry, notesQuery);
  }
  html += '</div></section>';
  if (matches.length > shown.length)
    html += `<div class="nv-more"><button type="button" class="button" id="nv-more">Show ${Math.min(NOTES_STEP, matches.length - shown.length)} More</button></div>`;
  return html;
}

function renderNotesV3() {
  const all = collectNotes(),
    days = new Set(all.map(e => e.date)).size;
  const sub = all.length
    ? `${all.length} note${all.length === 1 ? '' : 's'} across ${days} day${days === 1 ? '' : 's'}`
    : 'What you wrote about your time';
  return `<div class="page notes-page"><header class="page-head"><div><h1><span class="page-icon" style="--tint:var(--t-tan)">${icon('notes', 18)}</span>Notes</h1><div class="page-sub">${esc(sub)}</div></div>
    <label class="search-field nv-search">${icon('search', 14)}<input id="nv-search" type="search" placeholder="Search notes" aria-label="Search notes" value="${esc(notesQuery)}"><kbd class="nv-key" aria-hidden="true">Esc</kbd></label></header>
    <div id="nv-results">${notesListHTML()}</div></div>`;
}

function bindNotes() {
  const search = document.getElementById('nv-search'),
    results = document.getElementById('nv-results');
  if (!search || !results) return;
  let timer = null;
  // Only the list redraws while typing, never the page around the search box.
  search.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      notesQuery = search.value;
      notesLimit = NOTES_STEP;
      results.innerHTML = notesListHTML();
    }, 60);
  });
  search.addEventListener('keydown', e => {
    if (e.key === 'Escape' && search.value) {
      e.stopPropagation();
      search.value = '';
      notesQuery = '';
      results.innerHTML = notesListHTML();
    }
  });
  results.addEventListener('click', e => {
    const filter = e.target.closest('[data-note-filter]');
    if (filter) {
      const code = filter.dataset.noteFilter || null;
      notesActivity = notesActivity === code ? null : code;
      notesLimit = NOTES_STEP;
      results.innerHTML = notesListHTML();
      // Keep keyboard focus on the chip that was pressed, now redrawn.
      results.querySelector(`[data-note-filter="${CSS.escape(notesActivity ?? '')}"]`)?.focus();
      return;
    }
    if (e.target.closest('#nv-more')) {
      notesLimit += NOTES_STEP;
      results.innerHTML = notesListHTML();
      return;
    }
    const row = e.target.closest('[data-note-open]');
    if (row) openNoteInTimeline(...row.dataset.noteOpen.split('|'));
  });
}

// Opens the Timeline at a note's first half-hour with that note's editor open.
async function openNoteInTimeline(date, start) {
  const days = trackerDays(),
    at = days.findIndex(d => d.date === date);
  if (at < 0) {
    if (timelineStart() && date < timelineStart())
      toast(
        `That note is before your Timeline start date (${dateLabel(timelineStart())}). Change it in Settings › Timeline.`,
      );
    return;
  }
  // Make sure the day is painted: the Timeline starts with recent days only.
  timelineWindow = Math.max(timelineWindow, days.length - at + 2);
  await switchView('tracker');
  if (currentView !== 'tracker') return;
  const key = `${date}|${start}`,
    cell = cellByKey(key);
  if (!cell) return;
  cell.scrollIntoView({ block: 'center', inline: 'nearest' });
  selection = new Set([key]);
  activePoint = pointForCell(cell);
  paintSelection();
  updateSelectionUI();
  openNoteEditor('run');
}
