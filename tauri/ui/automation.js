'use strict';

// Command-line logging (1.2.1, Settings › Beta › New features). For scripts, Stream Deck,
// AutoHotkey or Task Scheduler:
//   Chrono.exe --log "2-4pm study"     anything the quick log understands
//   Chrono.exe --log Work              this half-hour, as Work (a name or a code)
// The running Chronus logs it without coming to the front, and a Windows notification says
// what was logged or what it didn't understand. If Chronus isn't running, it starts and logs
// once it has loaded.
(function (root) {
  /** Entries for one command-line text: what the quick log understands, else an activity now. */
  function entriesFor(text, categories, now = new Date()) {
    const pad = n => String(n).padStart(2, '0');
    const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
    const parsed = root.ChronoNL.parse(text, { categories, now, today });
    if (parsed.entries.length || parsed.errors.length) return parsed;
    const wanted = text.trim().toLowerCase();
    const category =
      categories.find(c => String(c.code).toLowerCase() === wanted) || root.ChronoNL.matchActivity(text, categories);
    if (!category) return { entries: [], errors: [`Which activity is “${text.trim()}”?`] };
    const slot = now.getHours() * 2 + (now.getMinutes() >= 30 ? 1 : 0);
    return {
      entries: [
        {
          code: category.code,
          name: category.name,
          with: null,
          startDate: today,
          start: slot * 30,
          end: slot * 30 + 30,
          cells: [{ date: today, index: slot }],
          text,
        },
      ],
      errors: [],
    };
  }

  const api = { entriesFor };
  root.ChronoAutomation = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (typeof document === 'undefined') return;

  const tauri = root.__TAURI__;
  async function notify(title, body) {
    try {
      const granted = await tauri.core.invoke('plugin:notification|is_permission_granted');
      if (granted === false && (await tauri.core.invoke('plugin:notification|request_permission')) !== 'granted')
        return;
      await tauri.core.invoke('plugin:notification|notify', { options: { title, body } });
    } catch {
      toast(`${title}: ${body}`);
    }
  }

  api.notify = notify;

  function handle(text, id = null) {
    // Each outcome also goes to receipts.md for a ChatGPT dot, which can't see notifications
    // (assistant-link.js; nothing when that feature is off), with the dot's request id.
    const receipt = outcome => root.ChronoAssistant?.receipt?.(text, outcome, id);
    if (root.ChronoFeatures?.on('commandLine') === false) {
      notify('Chronus didn’t log that', 'Command-line logging is off (Settings › Beta › New features).');
      receipt({ reason: 'command-line logging is off (Settings › Beta › New features).' });
      return;
    }
    const categories = state.categories.filter(c => c.active && c.code !== 'X');
    const { entries, errors } = entriesFor(text, categories);
    if (errors.length) {
      notify('Chronus didn’t log that', errors.join(' '));
      receipt({ reason: errors.join(' ') });
      return;
    }
    const changes = root.ChronoNL.applyEntries(entries, 'Command line');
    if (!changes) {
      notify('Chronus didn’t log that', 'Those days aren’t in your tracker.');
      receipt({ reason: 'those days aren’t in the tracker.' });
      return;
    }
    notify('Logged in Chronus', `${entries.map(e => e.name).join(', ')} (${changes.length / 2} h)`);
    receipt({ entries });
  }

  async function take() {
    if (!tauri || typeof state === 'undefined' || !state?.days) return;
    let requests = [];
    try {
      requests = await tauri.core.invoke('cli_pending');
    } catch {
      return;
    }
    // { kind: 'log' | 'things', text, id? }: `--things` is for a ChatGPT dot (things-link.js),
    // and `id` is the request id it gave with --id (1.2.2).
    for (const request of requests) {
      if (request?.kind === 'things') await root.ChronoThingsLink?.run?.(request.text, request.id ?? null);
      else if (typeof request === 'string') handle(request);
      else handle(request.text, request.id ?? null);
    }
  }

  if (tauri?.event) tauri.event.listen('cli:log', take);
  root.addEventListener('chrono:ready', () => setTimeout(take, 1500));
})(typeof window === 'undefined' ? globalThis : window);
