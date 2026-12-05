'use strict';

// Reliability (1.2.1, Settings › Beta › New features): Settings › About shows how the last
// runs ended (quit, update, a shutdown the page saved for or didn't answer, a crash or power
// loss) and this week's syncs, from Chronus's own startup logs. A shutdown that didn't save in
// time shows the page's own steps, so you can see where it stopped.
(function (root) {
  const HOW = {
    running: ['Running now', 'ok'],
    quit: ['Quit', 'ok'],
    update: ['Closed to install an update', 'ok'],
    'shutdown-saved': ['Shutdown or sign-out: saved in time', 'ok'],
    'shutdown-unanswered': ['Shutdown or sign-out: Windows ended it before the save was confirmed', 'bad'],
    crash: ['Ended without closing: a crash, a forced end or a power loss', 'bad'],
  };

  /** One line per run: [text, tone]. */
  function describe(run) {
    return HOW[run.how] || ['Unknown', 'warn'];
  }

  const api = { describe, HOW };
  root.ChronoReliability = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (typeof document === 'undefined') return;

  const tauri = root.__TAURI__;
  const esc = v =>
    String(v ?? '').replace(
      /[&<>"']/g,
      ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch],
    );
  let data = null,
    loading = false;

  const when = iso => {
    const d = new Date(iso);
    return Number.isNaN(d.getTime())
      ? ''
      : d.toLocaleString(undefined, {
          weekday: 'short',
          month: 'short',
          day: 'numeric',
          hour: 'numeric',
          minute: '2-digit',
          ...(root.TimeTrackerCore?.hourCycle?.() || {}),
        });
  };

  function cardHTML() {
    const runs = data?.runs || [];
    const week = data?.week || {};
    const rows = runs
      .map(run => {
        const [text, tone] = describe(run);
        const steps = run.steps?.length
          ? `<details class="rel-steps"><summary>Steps</summary><ol>${run.steps.map(s => `<li>${esc(s)}</li>`).join('')}</ol></details>`
          : '';
        return `<div class="form-row rel-row is-${tone}"><div class="form-label"><div><span class="rel-dot" aria-hidden="true"></span>${esc(text)}</div><div class="form-detail">${esc(when(run.started))}${run.ended ? ` – ${esc(when(run.ended))}` : ''} · ${esc(run.version)}</div>${steps}</div></div>`;
      })
      .join('');
    const syncs = `Google Drive: ${week.driveOk || 0} synced, ${week.driveFailed || 0} failed · Sync folder: ${week.folderFailed || 0} failed`;
    return `<div class="settings-group" id="reliability-card"><h2>Reliability</h2><div class="form-group">${rows || '<div class="form-row"><div class="form-label"><div>No runs logged yet</div></div></div>'}</div><p class="section-foot">The last runs, newest first, and this week’s syncs (${esc(syncs)}), from Chronus’s startup logs.</p></div>`;
  }

  async function load() {
    if (!tauri || loading) return;
    loading = true;
    try {
      data = await tauri.core.invoke('app_reliability');
    } catch {
      data = null;
    } finally {
      loading = false;
    }
    paint(false);
  }

  function paint(refresh = true) {
    const pane = document.querySelector('.settings-v2 [data-pane="about"]');
    const card = pane?.querySelector('#reliability-card');
    if (!pane || root.ChronoFeatures?.on('reliability') === false) {
      card?.remove();
      return;
    }
    if (card) card.outerHTML = cardHTML();
    else pane.insertAdjacentHTML('beforeend', cardHTML());
    if (refresh) load();
  }

  if (typeof onRendered === 'function') onRendered(() => paint(true));
  root.addEventListener('chrono:features', () => paint(true));
})(typeof window === 'undefined' ? globalThis : window);
