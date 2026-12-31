'use strict';

// Log from your phone (1.2.1, Settings › Beta › New features). With folder sync on, lines a
// phone adds to inbox.txt in the sync folder ("2-4pm study", "yesterday 9-5 work") are read
// like the quick log and offered for logging: a sidebar note says how many are waiting, and
// Review shows each line and what Chronus understood. Logged or discarded lines leave the
// file; lines you keep stay for next time. Nothing is logged until you choose.
// A line may start with when the phone wrote it, "2026-12-01 14:03" or "[2026-12-01 14:03]",
// so "last 2h reading" means the two hours before then.
(function (root) {
  const STAMP = /^\[?(\d{4}-\d{2}-\d{2})[ T](\d{1,2}):(\d{2})(?::\d{2})?\]?\s*[-–:|]?\s*/;
  const pad = n => String(n).padStart(2, '0');
  const key = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

  /**
   * The lines that were logged in full: every half-hour they name is on a day the tracker
   * holds (`has(date)`). A line naming a day that isn't there (before the tracker starts,
   * or more than a year ahead) wasn't logged in full, so it stays in inbox.txt
   * (audit 2026-12-03, E-03).
   */
  function loggedInFull(items, has) {
    return items.filter(item => item.entries.length && item.entries.every(e => e.cells.every(c => has(c.date))));
  }

  /** What each inbox line means: { line, text, entries, errors }. */
  function read(lines, categories, now = new Date(), dayFirst) {
    return lines.map(line => {
      const stamp = STAMP.exec(line);
      const text = stamp ? line.slice(stamp[0].length) : line;
      const at = stamp ? new Date(`${stamp[1]}T${pad(stamp[2])}:${stamp[3]}:00`) : now;
      const valid = !Number.isNaN(at.getTime());
      const parsed = root.ChronoNL.parse(text, {
        categories,
        now: valid ? at : now,
        today: valid ? key(at) : key(now),
        dayFirst,
      });
      const errors = parsed.entries.length || parsed.errors.length ? parsed.errors : ['Add a time, such as “2-4pm”.'];
      return { line, text, entries: errors.length ? [] : parsed.entries, errors };
    });
  }

  const api = { read, loggedInFull };
  root.ChronoPhoneInbox = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (typeof document === 'undefined') return;

  const tauri = root.__TAURI__;
  const $ = (s, r = document) => r.querySelector(s);
  const esc = v =>
    String(v ?? '').replace(
      /[&<>"']/g,
      ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch],
    );
  const S = () => (typeof state !== 'undefined' && state?.days ? state : null);
  const on = () =>
    !!tauri && root.ChronoFeatures?.on('phoneInbox') !== false && S()?.preferences?.beta?.folderSync === true;
  let waiting = [],
    announced = 0,
    busy = false;

  async function poll() {
    if (!on()) {
      waiting = [];
      paintChip();
      return;
    }
    try {
      const result = await tauri.core.invoke('inbox_read');
      waiting = result.lines || [];
    } catch {
      waiting = [];
    }
    if (waiting.length > announced) toast(`${waiting.length} from your phone to log. Review in the sidebar.`);
    announced = waiting.length;
    paintChip();
  }

  function paintChip() {
    const glance = $('#side-glance');
    let chip = $('#side-inbox');
    if (!glance || !waiting.length || !on()) {
      chip?.remove();
      return;
    }
    if (!chip) {
      glance.insertAdjacentHTML('afterend', '<button type="button" id="side-inbox" class="side-inbox"></button>');
      chip = $('#side-inbox');
      chip.addEventListener('click', review);
    }
    chip.innerHTML = `<b>${waiting.length} from your phone</b><span>Review and log</span>`;
  }

  const clock = minutes => Core.clockText(((minutes % 1440) + 1440) % 1440);
  const day = date =>
    date === localDateKey()
      ? 'Today'
      : new Date(`${date}T12:00:00`).toLocaleDateString(undefined, {
          weekday: 'short',
          month: 'short',
          day: 'numeric',
        });
  const describe = e => `${day(e.startDate)} ${clock(e.start)} – ${clock(e.end)} · ${e.name}`;

  function review() {
    if (!S() || !waiting.length) return;
    const categories = S().categories.filter(c => c.active && c.code !== 'X');
    const items = read(waiting, categories);
    $('#inbox-sheet')?.remove();
    document.body.insertAdjacentHTML(
      'beforeend',
      `<div class="inbox-backdrop" id="inbox-sheet"><div class="inbox-sheet" role="dialog" aria-modal="true" aria-label="From your phone"><h2>From your phone</h2><p class="inbox-sub">Lines from inbox.txt in your sync folder. Logged and discarded lines leave the file.</p><div class="inbox-list">${items
        .map(
          (item, i) =>
            `<label class="inbox-row${item.errors.length ? ' has-error' : ''}"><input type="checkbox" data-inbox="${i}" ${item.errors.length ? '' : 'checked'}><span class="inbox-line">${esc(item.line)}</span><span class="inbox-meaning">${item.errors.length ? esc(item.errors.join(' ')) : esc(item.entries.map(describe).join('; '))}</span></label>`,
        )
        .join(
          '',
        )}</div><div class="inbox-actions"><button class="button" data-inbox-act="later">Later</button><button class="button" data-inbox-act="discard">Discard Selected</button><button class="button primary" data-inbox-act="log">Log Selected</button></div></div></div>`,
    );
    const sheet = $('#inbox-sheet');
    sheet.querySelector('[data-inbox-act="log"]').focus();
    sheet.addEventListener('keydown', e => {
      if (e.key === 'Escape') sheet.remove();
    });
    sheet.addEventListener('click', async e => {
      if (e.target === sheet) sheet.remove();
      const act = e.target.closest('[data-inbox-act]')?.dataset.inboxAct;
      if (!act || busy) return;
      if (act === 'later') {
        sheet.remove();
        return;
      }
      const chosen = [...sheet.querySelectorAll('[data-inbox]:checked')].map(b => items[Number(b.dataset.inbox)]);
      if (!chosen.length) {
        toast('Tick the lines first.');
        return;
      }
      busy = true;
      try {
        let logged = 0;
        if (act === 'log') {
          // Older days arrive a moment after the page opens: a line about them waits for them.
          if (typeof historyLoad !== 'undefined' && historyLoad) await historyLoad;
          const entries = chosen.flatMap(item => item.entries);
          const changes = entries.length ? root.ChronoNL.applyEntries(entries, 'From your phone') : [];
          logged = changes ? changes.length / 2 : 0;
        }
        // Lines that couldn't be logged, or only in part, stay unless they were discarded.
        const done = act === 'log' ? loggedInFull(chosen, date => Boolean(dayByDate(date))) : chosen;
        const kept = act === 'log' ? chosen.filter(item => item.entries.length).length - done.length : 0;
        await tauri.core.invoke('inbox_remove', { lines: done.map(item => item.line) });
        sheet.remove();
        toast(
          act === 'log'
            ? `Logged ${logged} h from your phone${kept ? `. ${kept} line${kept === 1 ? ' names a day' : 's name days'} your tracker doesn’t have, so ${kept === 1 ? 'it stays' : 'they stay'} in inbox.txt` : ''}`
            : `Discarded ${done.length} line${done.length === 1 ? '' : 's'}`,
        );
        announced = 0;
        await poll();
      } catch (error) {
        toast(String(error?.message || error));
      } finally {
        busy = false;
      }
    });
  }

  root.ChronoPhoneInbox.review = review;
  root.addEventListener('chrono:synced', () => setTimeout(poll, 300));
  root.addEventListener('chrono:ready', () => setTimeout(poll, 6000));
  root.addEventListener('chrono:features', poll);
  if (typeof onRendered === 'function') onRendered(paintChip);
  setInterval(poll, 5 * 60 * 1000);
})(typeof window === 'undefined' ? globalThis : window);
