'use strict';

// Notes view: every note in the tracker, newest day first, with search. A note
// covers a stretch of half-hours; each stretch is one row. Clicking a row opens
// the Timeline at that time with the note editor ready. Read-only here: all edits
// go through the note editor in app.js.

let notesQuery = '';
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
        out.push({ date: day.date, start, end: i - 1, note: day.notes[start], code: day.slots[start] });
        start = -1;
      }
      if (note && start < 0) start = i;
    }
  }
  return out;
}

function notesMatching(entries, query) {
  const q = query.trim().toLowerCase();
  if (!q) return entries;
  return entries.filter(entry => {
    const activity = cat(entry.code)?.name || '';
    return (
      entry.note.toLowerCase().includes(q) ||
      activity.toLowerCase().includes(q) ||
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
  const time = `${slotLabels[entry.start]}–${slotLabels[entry.end + 1] || '12:00 AM'}`;
  return `<button type="button" class="nv-row" data-note-open="${esc(entry.date)}|${entry.start}" style="--note-tint:${color || 'var(--label-3)'}">
    <span class="nv-time">${esc(time)}</span>
    <span class="nv-main"><span class="nv-text">${highlight(entry.note, query)}</span><span class="nv-meta"><span class="note-swatch"></span>${esc(name)} · ${noteLength(entry)}</span></span>
    <span class="nv-go" aria-hidden="true">${icon('chevronRight', 12)}</span>
  </button>`;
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
  if (!matches.length)
    return `<div class="nv-empty"><strong>No matches</strong><span>Nothing in your notes matches “${esc(notesQuery.trim())}”.</span></div>`;
  let html = '',
    lastDate = null;
  for (const entry of shown) {
    if (entry.date !== lastDate) {
      if (lastDate) html += '</div></section>';
      const dayNotes = matches.filter(e => e.date === entry.date).length;
      html += `<section class="nv-day"><h2><span>${esc(FORMAT.long.format(dateObj(entry.date)))}</span><span class="nv-count">${dayNotes} note${dayNotes === 1 ? '' : 's'}</span></h2><div class="nv-list">`;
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
    <label class="search-field nv-search">${icon('search', 14)}<input id="nv-search" type="search" placeholder="Search notes" aria-label="Search notes" value="${esc(notesQuery)}"></label></header>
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
