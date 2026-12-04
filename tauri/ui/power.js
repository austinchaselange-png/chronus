'use strict';

// Sleep from PC sleep, and Save when hidden (1.2.1, Settings › Beta › New features).
//  • When the PC slept overnight (or Chronus was closed overnight), offers to log that
//    stretch as Sleep: only complete, empty half-hours, and only when you say so. Rust gives
//    the exact times (Windows' suspend and resume, or the last line of the previous run's
//    log). If idle detection is already asking about the same time, this keeps quiet.
//  • Saves straight away when Chronus is hidden or loses focus, so a shutdown has less to save.
(function (root) {
  const HALF_HOUR = 30 * 60 * 1000;

  /**
   * Whether a stretch looks like a night: three to sixteen hours, ending in the morning, and
   * taking in at least two hours between midnight and 7 AM. Quitting Chronus at 9 AM and
   * opening it at 1 PM ends in the morning too, but it isn't sleep (audit 2026-12-03, E-04).
   */
  function overnight(from, to) {
    const hours = (to - from) / 3600000;
    const endHour = to.getHours() + to.getMinutes() / 60;
    if (!(hours >= 3 && hours <= 16 && endHour >= 3 && endHour <= 13)) return false;
    const midnight = new Date(to.getFullYear(), to.getMonth(), to.getDate()),
      seven = new Date(to.getFullYear(), to.getMonth(), to.getDate(), 7);
    const night = Math.min(to, seven) - Math.max(from, midnight);
    return night >= 2 * 3600000;
  }

  /**
   * The complete half-hours between `from` and `to` as { date, index } cells, in wall-clock
   * order. A spring-forward hour gives none; an autumn repeated hour gives each cell once.
   */
  function cellsBetween(from, to, key) {
    const into = (from.getMinutes() % 30) * 60000 + from.getSeconds() * 1000 + from.getMilliseconds();
    const cells = new Map();
    for (let at = from.getTime() + (into ? HALF_HOUR - into : 0); at + HALF_HOUR <= to.getTime(); at += HALF_HOUR) {
      const clock = new Date(at),
        index = clock.getHours() * 2 + Math.floor(clock.getMinutes() / 30),
        date = key(clock);
      cells.set(`${date}|${index}`, { date, index });
    }
    return [...cells.values()];
  }

  const api = { overnight, cellsBetween };
  root.ChronoPower = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (typeof document === 'undefined') return;

  const tauri = root.__TAURI__;
  const esc = v =>
    String(v ?? '').replace(
      /[&<>"']/g,
      ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch],
    );
  const S = () => (typeof state !== 'undefined' && state?.days ? state : null);
  let banner = null,
    gap = null;

  function emptyCells() {
    if (!gap || !S()) return [];
    return cellsBetween(gap.from, gap.to, localDateKey)
      .map(c => ({ ...c, day: dayByDate(c.date) }))
      .filter(c => c.day && !c.day.slots[c.index]);
  }

  function dismiss() {
    banner?.remove();
    banner = null;
    gap = null;
  }

  function offer(found) {
    if (!found || root.ChronoFeatures?.on('pcSleep') === false || !S()) return;
    const from = new Date(found.from),
      to = new Date(found.to);
    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || !overnight(from, to)) return;
    // Idle detection already asking about this time away: one question is enough.
    if (document.querySelector('.idle-banner')) return;
    gap = { from, to, kind: found.kind };
    const cells = emptyCells();
    if (cells.length < 4) {
      dismiss();
      return;
    }
    const sleep = S().categories.find(
      c => c.active && c.code !== 'X' && (/sleep/i.test(c.group) || /sleep/i.test(c.name)),
    );
    const first = cells[0],
      last = cells[cells.length - 1];
    const label = `${Core.clockText(first.index * 30)} – ${Core.clockText((last.index + 1) * 30)}`;
    banner?.remove();
    banner = document.createElement('div');
    banner.className = 'idle-banner pc-sleep-banner';
    banner.setAttribute('role', 'status');
    // "off" is measured from the previous run's last log line, so it is only known that
    // Chronus wasn't running: the PC may have stayed on (E-04).
    banner.innerHTML = `<span>${gap.kind === 'off' ? 'Chronus was closed' : 'Your PC slept'} <b>${(cells.length / 2).toFixed(1).replace(/\.0$/, '')} h</b> (${esc(label)}).</span>${sleep ? `<button data-pc-sleep="${esc(sleep.code)}">Log as ${esc(sleep.name)}</button>` : ''}<button data-pc-sleep="pick">Choose…</button><button class="x" data-pc-sleep="x" aria-label="Dismiss">×</button>`;
    document.body.appendChild(banner);
    banner.addEventListener('click', async e => {
      const v = e.target.closest('[data-pc-sleep]')?.dataset.pcSleep;
      if (!v) return;
      e.stopPropagation();
      if (v === 'x') return dismiss();
      const remaining = emptyCells();
      if (!remaining.length) return dismiss();
      if (v === 'pick') {
        const head = remaining[0];
        let end = head.index;
        for (const c of remaining.slice(1)) {
          if (c.date !== head.date || c.index !== end + 1) break;
          end = c.index;
        }
        dismiss();
        await selectSlots(head.date, head.index, end, { pick: true });
        return;
      }
      const changes = performEdit({
        label: 'Log PC sleep',
        affectedKeys: remaining.map(c => `${c.date}|${c.index}`),
        apply: items => {
          for (const { day, index } of items) {
            if (day.slots[index]) continue;
            day.slots[index] = v;
            Core.ensureSecondarySlots(day)[index] = null;
            day.planned[index] = false;
          }
        },
      });
      dismiss();
      if (changes.length) {
        Core.updateRecent(S(), v);
        toast(`Logged ${changes.length / 2} h of sleep`);
        if (typeof render === 'function') render();
      }
    });
  }

  async function lastGap() {
    if (!tauri) return;
    try {
      offer(await tauri.core.invoke('power_last_gap'));
    } catch {
      /* nothing to offer */
    }
  }
  if (tauri?.event) tauri.event.listen('power:gap', event => setTimeout(() => offer(event.payload), 2000));
  root.addEventListener('chrono:ready', () => setTimeout(lastGap, 8000));
  root.addEventListener('chrono:features', e => {
    if (e.detail?.key === 'pcSleep' && !e.detail.on) dismiss();
  });

  // ---------- Save when hidden ----------
  function saveSoon() {
    if (root.ChronoFeatures?.on('saveOnHide') === false || typeof saveNow !== 'function') return;
    if (typeof savePending !== 'undefined' && savePending) saveNow('Saving…');
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) saveSoon();
  });
  root.addEventListener('blur', saveSoon);
})(typeof window === 'undefined' ? globalThis : window);
