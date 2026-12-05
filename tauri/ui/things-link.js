'use strict';

// Things 3 for a ChatGPT dot (part of "Link with ChatGPT dot", Settings › Beta). Chronus already
// syncs Things through Things Cloud (things-panel.js and the Rust engine); this lets a dot that's
// allowed to use the PC read the lists and change to-dos through Chronus:
//   things.md (in the assistant folder)   Today, This Evening, Upcoming, the Inbox and open
//       projects, each to-do with its id; rewritten when the Things panel or a command changes
//       them, and every 10 minutes (from Things Cloud).
//   Chrono.exe --things "<command>"   add, done, reopen, when, deadline, rename, note, checklist,
//       cancel, refresh. Each leaves a line in receipts.md, like --log. There is no delete:
//       cancel is the way to drop a to-do.
(function (root) {
  const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const DAY_NAMES = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
  const dateOf = key => new Date(`${key}T12:00:00`);
  const keyOf = d =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const addDays = (key, n) => {
    const d = dateOf(key);
    d.setDate(d.getDate() + n);
    return keyOf(d);
  };
  const dayLabel = key => {
    const d = dateOf(key);
    return `${WEEKDAYS[d.getDay()]} ${MONTHS[d.getMonth()]} ${d.getDate()}`;
  };
  const oneLine = (text, max) => {
    const t = String(text ?? '')
      .replace(/\s+/g, ' ')
      .trim();
    return t.length > max ? t.slice(0, max - 1) + '…' : t;
  };
  const asMessage = e => (e && typeof e === 'object' && 'message' in e ? String(e.message) : String(e));

  /** A day word as a date: today, tomorrow, a weekday (the next one) or YYYY-MM-DD; else null. */
  function dayOf(word, today) {
    const w = String(word || '')
      .trim()
      .toLowerCase();
    if (w === 'today') return today;
    if (w === 'tomorrow') return addDays(today, 1);
    if (/^\d{4}-\d{2}-\d{2}$/.test(w) && !Number.isNaN(dateOf(w).getTime())) return w;
    const n = DAY_NAMES.findIndex(name => w.length >= 3 && name.startsWith(w));
    if (n < 0) return null;
    const ahead = (n - dateOf(today).getDay() + 7) % 7 || 7;
    return addDays(today, ahead);
  }
  /** Where a to-do goes, as the Things engine names it. */
  function whenOf(word, today) {
    const w = String(word || '')
      .trim()
      .toLowerCase();
    if (['today', 'anytime', 'someday', 'inbox', 'tomorrow'].includes(w)) return w;
    if (['evening', 'tonight', 'this evening'].includes(w)) return 'evening';
    return dayOf(w, today);
  }
  const WHEN_HELP = 'today, evening, tomorrow, a weekday, YYYY-MM-DD, anytime, someday or inbox';
  const VERBS = ['add', 'done', 'reopen', 'when', 'deadline', 'rename', 'note', 'checklist', 'cancel', 'refresh'];

  /** A --things command: { verb, id, title, when, deadline, text } or { error }. */
  function parseCommand(input, today) {
    const match = /^\s*(\S+)\s*([\s\S]*)$/.exec(String(input || ''));
    const verb = match?.[1].toLowerCase(),
      rest = (match?.[2] || '').trim();
    if (!verb || !VERBS.includes(verb))
      return { error: `Unknown command "${oneLine(match?.[1], 30)}". Use ${VERBS.join(', ')}.` };
    if (verb === 'refresh') return { verb };
    if (verb === 'add') {
      const [title, ...options] = rest.split(/\s+\|\s+/);
      const out = { verb, title: title.trim(), when: 'inbox', deadline: undefined, notes: null };
      if (!out.title) return { error: 'Add what? Give the to-do a title: add Buy milk.' };
      for (const option of options) {
        const [, key = '', value = ''] = /^(\S+)\s*([\s\S]*)$/.exec(option.trim()) || [];
        const k = key.toLowerCase();
        if (k === 'when') {
          out.when = whenOf(value, today);
          if (!out.when) return { error: `Unknown day "${oneLine(value, 30)}". Use ${WHEN_HELP}.` };
        } else if (k === 'deadline') {
          out.deadline = dayOf(value, today);
          if (!out.deadline)
            return {
              error: `Unknown deadline "${oneLine(value, 30)}". Use a date: today, tomorrow, a weekday or YYYY-MM-DD.`,
            };
        } else if (k === 'notes') out.notes = value.trim() || null;
        else return { error: `Unknown option "${oneLine(key, 30)}". Use | when, | deadline or | notes.` };
      }
      return out;
    }
    const [, id = '', more = ''] = /^(\S+)\s*([\s\S]*)$/.exec(rest) || [];
    if (!id) return { error: `${verb} which to-do? Give its id from things.md: ${verb} <id>.` };
    const text = more.trim();
    if (['done', 'reopen', 'cancel'].includes(verb)) return { verb, id };
    if (verb === 'when') {
      const when = whenOf(text, today);
      return when ? { verb, id, when } : { error: `Unknown day "${oneLine(text, 30)}". Use ${WHEN_HELP}.` };
    }
    if (verb === 'deadline') {
      if (['none', 'clear', 'remove', 'no'].includes(text.toLowerCase())) return { verb, id, deadline: null };
      const deadline = dayOf(text, today);
      return deadline
        ? { verb, id, deadline }
        : { error: `Unknown deadline "${oneLine(text, 30)}". Use a date or none.` };
    }
    if (!text) return { error: `${verb} needs text after the id: ${verb} <id> <text>.` };
    return { verb, id, text: text.slice(0, 500) };
  }

  /** Every to-do the view shows, with the list it's in. */
  function itemsOf(view) {
    return [
      ...(view?.day || []).map(item => ({ item, list: 'Today' })),
      ...(view?.evening || []).map(item => ({ item, list: 'This Evening' })),
      ...(view?.upcoming || []).flatMap(d => d.items.map(item => ({ item, list: dayLabel(d.date) }))),
      ...(view?.inbox || []).map(item => ({ item, list: 'the Inbox' })),
    ];
  }
  /** The to-do with this id, or the only one whose id starts with it (4 characters or more). */
  function findItem(view, id) {
    const all = itemsOf(view);
    const exact = all.find(x => x.item.id === id);
    if (exact) return exact;
    const starts = id.length >= 4 ? all.filter(x => x.item.id.startsWith(id)) : [];
    if (starts.length === 1) return starts[0];
    if (starts.length > 1) return { error: `More than one to-do starts with "${id}"; give more of its id.` };
    return {
      error: `No to-do with id "${oneLine(id, 30)}" in Today, Upcoming or the Inbox. Run refresh and read things.md again.`,
    };
  }

  /** The Markdown in things.md. */
  function thingsMarkdown(view, { Core, now = new Date() }) {
    const clock = minutes => Core.clockText(minutes);
    const today = keyOf(now);
    const at = ms => {
      const d = new Date(ms);
      return `${keyOf(d) === today ? '' : `${dayLabel(keyOf(d))} `}${clock(d.getHours() * 60 + d.getMinutes())}`;
    };
    const head = [
      '# Things',
      '',
      `Written ${dayLabel(today)} ${now.getFullYear()}, ${clock(now.getHours() * 60 + now.getMinutes())}.`,
    ];
    if (!view?.status?.connected)
      return [
        ...head,
        '',
        "Things isn't connected in Chronus, so there's nothing here. Connect it in Chronus's Things panel (View › Things).",
        '',
      ].join('\n');
    head[2] += ` From Things Cloud as Chronus last synced it${view.status.lastSyncAt ? ` (${at(view.status.lastSyncAt)})` : ''}. Chronus rewrites this when it or the Things panel changes a to-do, and every 10 minutes while it's open; \`--things refresh\` gets the latest first.`;
    head.push(
      "It has Today, This Evening, Upcoming, the Inbox and the open projects; Anytime and Someday to-dos aren't listed. Each to-do ends with its id, which the --things commands in README.md take.",
    );
    if (view.status.canWrite === false) head.push('Chronus can read this Things account but not change it.');
    if (view.status.lastError) head.push(`The last sync failed: ${oneLine(view.status.lastError, 200)}`);
    const lines = [...head, ''];
    const itemLines = item => {
      const parts = [`- [${item.done ? 'x' : ' '}] ${oneLine(item.title, 200) || '(no title)'}`];
      if (item.context) parts.push(oneLine(item.context, 80));
      if (item.deadline)
        parts.push(
          item.deadline < today
            ? `overdue: deadline ${dayLabel(item.deadline)}`
            : item.deadline === today
              ? 'deadline today'
              : `deadline ${dayLabel(item.deadline)}`,
        );
      if (item.dueOnly) parts.push('in Today for its deadline');
      if (item.reminder) {
        const [h, m] = item.reminder.split(':').map(Number);
        parts.push(`reminder ${clock(h * 60 + m)}`);
      }
      if (item.tags?.length) parts.push(item.tags.map(t => `#${t}`).join(' '));
      if (item.checklistTotal) parts.push(`checklist ${item.checklistDone}/${item.checklistTotal}`);
      if (item.repeats) parts.push('repeats');
      parts.push(`id \`${item.id}\``);
      const out = [parts.join(' · ')];
      if (item.notes) out.push(`  Notes: ${oneLine(item.notes, 300)}${item.notesTruncated ? ' (cut short)' : ''}`);
      for (const c of (item.checklist || []).slice(0, 12))
        out.push(`  - [${c.done ? 'x' : ' '}] ${oneLine(c.title, 120)}`);
      return out;
    };
    const section = (title, items, empty) => {
      lines.push(`## ${title}`);
      lines.push(...(items.length ? items.flatMap(itemLines) : [empty]), '');
    };
    section(`Today, ${dayLabel(view.today || today)}`, view.day || [], 'Nothing in Today.');
    section('This Evening', view.evening || [], 'Nothing this evening.');
    lines.push('## Upcoming');
    const upcoming = (view.upcoming || []).filter(d => d.items.length);
    for (const d of upcoming) lines.push(`### ${dayLabel(d.date)}`, ...d.items.flatMap(itemLines));
    if (!upcoming.length) lines.push('Nothing scheduled.');
    if (view.later) lines.push(`(${view.later} more scheduled further out.)`);
    lines.push('');
    section('Inbox', view.inbox || [], 'The Inbox is empty.');
    lines.push(
      '## Projects',
      ...((view.projects || []).length
        ? view.projects.map(p => `- ${oneLine(p.title, 120)}${p.area ? ` (${oneLine(p.area, 60)})` : ''}`)
        : ['No open projects.']),
    );
    return (
      lines
        .join('\n')
        .replace(/\n{3,}/g, '\n\n')
        .trimEnd() + '\n'
    );
  }

  /** One line for receipts.md, with the request id an assistant gave with --id (1.2.2). */
  function receiptLine(text, message, { Core, now = new Date(), id = null }) {
    const tag = root.ChronoAssistant?.idTag?.(id) ?? (id ? ` · [${id}]` : '');
    return `${keyOf(now)} ${Core.clockText(now.getHours() * 60 + now.getMinutes())}${tag} · things "${oneLine(text, 200)}" · ${message}`;
  }

  /** Where `add` and `when` put a to-do, in words. */
  const placeOf = (when, today) => {
    const named = {
      today: 'to Today',
      evening: 'to This Evening',
      anytime: 'to Anytime',
      someday: 'to Someday',
      inbox: 'to the Inbox',
      tomorrow: 'to tomorrow',
    }[when];
    if (named) return named;
    if (when === addDays(today, 1)) return 'to tomorrow';
    // The engine puts a date that has come into Today.
    return when <= today ? 'to Today' : `to ${dayLabel(when)}`;
  };

  /**
   * Runs one command against `call` (the Things commands; tests pass a fake). Returns
   * { message, view } where message starts "Not done:" when nothing changed.
   */
  async function execute(input, { call, today }) {
    const cmd = parseCommand(input, today);
    if (cmd.error) return { message: `Not done: ${cmd.error}` };
    let view;
    try {
      view = await call(cmd.verb === 'refresh' ? 'things_refresh' : 'things_view');
    } catch (e) {
      return { message: `Not done: ${asMessage(e)}` };
    }
    if (!view?.status?.connected)
      return {
        message: "Not done: Things isn't connected in Chronus. Connect it in the Things panel (View › Things).",
        view,
      };
    if (cmd.verb === 'refresh')
      return { message: `Refreshed: ${itemsOf(view).length} to-dos in Today, Upcoming and the Inbox.`, view };
    if (view.status.canWrite === false)
      return { message: 'Not done: Chronus can read this Things account but not change it.', view };
    try {
      if (cmd.verb === 'add') {
        const before = new Set(itemsOf(view).map(x => x.item.id));
        view = await call('things_create', { title: cmd.title, evening: false, when: cmd.when, notes: cmd.notes });
        const added = itemsOf(view).find(x => !before.has(x.item.id) && x.item.title === cmd.title)?.item;
        let message = `Added "${oneLine(cmd.title, 120)}" ${placeOf(cmd.when, today)}${added ? ` (id ${added.id})` : ''}`;
        if (cmd.deadline && added) {
          view = await call('things_update', { id: added.id, baseRev: added.rev, deadline: cmd.deadline });
          message += `, deadline ${dayLabel(cmd.deadline)}`;
        } else if (cmd.deadline)
          message += "; the deadline wasn't set, since Chronus can't see to-dos in Anytime or Someday";
        return { message: message + '.', view };
      }
      const found = findItem(view, cmd.id);
      if (found.error) return { message: `Not done: ${found.error}`, view };
      const { item } = found,
        name = `"${oneLine(item.title, 120)}"`,
        base = { id: item.id, baseRev: item.rev };
      switch (cmd.verb) {
        case 'done':
          view = await call('things_set_done', { ...base, done: true });
          return { message: `Done: ${name}.`, view };
        case 'reopen':
          view = await call('things_set_done', { ...base, done: false });
          return { message: `Reopened: ${name}.`, view };
        case 'cancel':
          view = await call('things_set_canceled', { ...base, canceled: true });
          return { message: `Canceled: ${name}.`, view };
        case 'when':
          view = await call('things_schedule', { ...base, when: cmd.when });
          return { message: `Moved ${name} ${placeOf(cmd.when, today)}.`, view };
        case 'deadline':
          view = await call('things_update', { ...base, deadline: cmd.deadline });
          return {
            message: cmd.deadline
              ? `Deadline for ${name}: ${dayLabel(cmd.deadline)}.`
              : `Removed the deadline from ${name}.`,
            view,
          };
        case 'rename':
          view = await call('things_update', { ...base, title: cmd.text });
          return { message: `Renamed ${name} to "${oneLine(cmd.text, 120)}".`, view };
        case 'note': {
          if (item.notesTruncated)
            return { message: `Not done: ${name} has notes too long to change here; edit them in Things.`, view };
          view = await call('things_update', { ...base, notes: item.notes ? `${item.notes}\n${cmd.text}` : cmd.text });
          return { message: `Added a note to ${name}.`, view };
        }
        case 'checklist':
          view = await call('things_add_checklist', { taskId: item.id, title: cmd.text });
          return { message: `Added "${oneLine(cmd.text, 120)}" to the checklist of ${name}.`, view };
      }
    } catch (e) {
      return { message: `Not done: ${asMessage(e)}`, view };
    }
    return { message: 'Not done: nothing to do.', view };
  }

  const api = { parseCommand, whenOf, dayOf, findItem, thingsMarkdown, receiptLine, execute };
  root.ChronoThingsLink = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (typeof document === 'undefined') return;

  // ---------- In the desktop app ----------
  const tauri = root.__TAURI__;
  const call = (command, args) => tauri.core.invoke(command, args);
  const linked = () => Boolean(tauri) && root.ChronoFeatures?.on('assistantLink') !== false;
  let writing = Promise.resolve(),
    timer = null;

  function write(viewOrFetch) {
    writing = writing
      .then(async () => {
        if (!linked()) return;
        const view = typeof viewOrFetch === 'function' ? await viewOrFetch() : viewOrFetch;
        // Again after the wait: the link may have been switched off meanwhile, and writing
        // would make the folder again (final audit 2026-12-05, SP-4).
        if (!view || !linked()) return;
        await call('assistant_write', {
          name: 'things.md',
          text: thingsMarkdown(view, { Core: root.TimeTrackerCore, now: new Date() }),
        });
      })
      .catch(() => {});
    return writing;
  }
  const fromCache = () => call('things_view');
  // Every 10 minutes the latest from Things Cloud (the panel only syncs while it's open).
  const fromCloud = async () => {
    const view = await call('things_view');
    return view?.status?.connected ? call('things_refresh').catch(() => view) : view;
  };
  root.addEventListener('chrono:ready', () => write(fromCache));
  root.addEventListener('chrono:things', () => {
    clearTimeout(timer);
    timer = setTimeout(() => write(root.ChronoThings?.view || fromCache), 1000);
  });
  root.addEventListener('chrono:features', event => {
    if (event.detail?.key === 'assistantLink' && event.detail.on) setTimeout(() => write(fromCache), 2500);
  });
  setInterval(() => write(fromCloud), 10 * 60 * 1000);

  /** A --things request from the command line (automation.js). */
  api.run = async (text, id = null) => {
    const notify =
      root.ChronoAutomation?.notify || ((title, body) => typeof toast === 'function' && toast(`${title}: ${body}`));
    if (!linked()) {
      notify('Chronus didn’t change Things', 'Link with ChatGPT dot is off (Settings › Beta › New features).');
      return;
    }
    const now = new Date();
    const { message, view } = await execute(text, { call, today: keyOf(now) });
    await call('assistant_receipt', {
      line: receiptLine(text, message, { Core: root.TimeTrackerCore, now, id }),
    }).catch(() => {});
    if (view) await write(view);
    if (!message.startsWith('Not done') && !message.startsWith('Refreshed')) {
      notify('Things changed by your assistant', message);
      root.dispatchEvent(new Event('chrono:things-changed'));
    } else if (message.startsWith('Not done')) notify('Chronus didn’t change Things', message.slice(10));
  };
})(typeof window === 'undefined' ? globalThis : window);
