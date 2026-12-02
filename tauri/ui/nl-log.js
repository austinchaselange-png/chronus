'use strict';

// Plain-English quick log (Beta, 1.0.3). In the Ctrl+Alt+L box, type things like
//   "2-4pm study, 4:30 gym 1h, slept 11-7"   "yesterday 9 to noon work"   "last 2h reading"
// and Chronus shows what it understood; Enter logs it all as one undoable edit.
// Times in the future are logged as planned.
(function (root) {
  const DAY_NAMES = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
  const FILLER = new Set([
    'from',
    'to',
    'at',
    'for',
    'i',
    'was',
    'were',
    'did',
    'do',
    'spent',
    'spend',
    'the',
    'a',
    'an',
    'of',
    'on',
    'in',
    'my',
    'some',
    'and',
    'then',
    'log',
    'logged',
    'doing',
    'last',
    'past',
    'until',
    'till',
    'til',
    'about',
    'around',
    'had',
    'went',
    'go',
    'with',
    'this',
    'morning',
    'afternoon',
    'evening',
    'night',
    'tonight',
    'today',
    'yesterday',
    'tomorrow',
    'tmrw',
    'tmr',
    'next',
    'h',
    'hr',
    'hrs',
    'hour',
    'hours',
    'min',
    'mins',
    'minutes',
    'm',
  ]);
  const IRREGULAR = {
    slept: 'sleep',
    ate: 'eat',
    ran: 'run',
    swam: 'swim',
    read: 'read',
    wrote: 'write',
    drove: 'drive',
    went: 'go',
    met: 'meet',
    taught: 'teach',
    studied: 'study',
    napped: 'nap',
    played: 'play',
  };
  const pad = n => String(n).padStart(2, '0');
  const key = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const addDays = (k, n) => {
    const d = new Date(`${k}T12:00:00`);
    d.setDate(d.getDate() + n);
    return key(d);
  };

  function stem(word) {
    const w = word.toLowerCase();
    if (IRREGULAR[w]) return IRREGULAR[w];
    if (w.length > 5 && w.endsWith('ing')) return w.slice(0, -3).replace(/(.)\1$/, '$1');
    if (w.length > 4 && w.endsWith('ed')) return w.slice(0, -2).replace(/(.)\1$/, '$1');
    if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1);
    return w;
  }
  /** A word's stem, and the stem with an "e" back on: "driving" → driv, drive (to meet "drove"). */
  function forms(word) {
    const s = stem(word);
    return s === word.toLowerCase() || s.endsWith('e') ? [s] : [s, s + 'e'];
  }

  const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  const MONTH =
    '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
  /** A real calendar date as a key, or null ("feb 30" isn't one). */
  function dateKey(y, m, d) {
    const date = new Date(y, m - 1, d, 12);
    return date.getFullYear() === y && date.getMonth() === m - 1 && date.getDate() === d ? key(date) : null;
  }
  /** "Dec 3" with no year: the one nearest today. */
  function nearest(m, d, today) {
    const year = Number(today.slice(0, 4)),
      at = k => new Date(`${k}T12:00:00`).getTime();
    return (
      [year - 1, year, year + 1]
        .map(y => dateKey(y, m, d))
        .filter(Boolean)
        .sort((a, b) => Math.abs(at(a) - at(today)) - Math.abs(at(b) - at(today)))[0] || null
    );
  }
  /** Whether this PC writes the day before the month (3/12 for 3 December). */
  function dayFirst() {
    try {
      const parts = new Intl.DateTimeFormat(undefined).formatToParts(new Date(2026, 11, 3));
      return parts.findIndex(p => p.type === 'day') < parts.findIndex(p => p.type === 'month');
    } catch {
      return false;
    }
  }
  /**
   * A date written out: "2026-12-03", "12/3", "12/3/26", "Dec 3", "3rd of December". A slash
   * date follows this PC's order, day first where it writes the day first (audit 2026-12-01
   * #2, D-09).
   */
  function explicitDate(text, today, dmy = dayFirst()) {
    let m = /\b(\d{4})-(\d{2})-(\d{2})\b/.exec(text);
    if (m) return { date: dateKey(+m[1], +m[2], +m[3]), match: m[0] };
    m = /\b(\d{1,2})\/(\d{1,2})(?:\/(\d{4}|\d{2}))?\b/.exec(text);
    if (m) {
      const y = m[3] ? (m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3])) : null;
      const [month, day] = dmy ? [+m[2], +m[1]] : [+m[1], +m[2]];
      return { date: y ? dateKey(y, month, day) : nearest(month, day, today), match: m[0] };
    }
    // The number after a month is its day unless it reads as a time: "may 3 9-11" is a date,
    // "may 3pm" isn't.
    const notTime = '(?!\\s*(?:[-–—:]|a\\.?m\\b|p\\.?m\\b|[ap]\\b|h\\b|hrs?\\b|min))';
    m = new RegExp(`\\b${MONTH}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b${notTime}`).exec(text);
    if (m) return { date: nearest(MONTHS.indexOf(m[1].slice(0, 3)) + 1, +m[2], today), match: m[0] };
    m = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH}\\b`).exec(text);
    if (m) return { date: nearest(MONTHS.indexOf(m[2].slice(0, 3)) + 1, +m[1], today), match: m[0] };
    return null;
  }
  const DAY_FORMS = [['sun'], ['mon'], ['tue', 'tues'], ['wed', 'weds'], ['thu', 'thur', 'thurs'], ['fri'], ['sat']];
  /**
   * A weekday in the text, with any "next", "this", "last" or "on" before it. "Sat" and "sun"
   * are everyday words too ("sat in traffic"), so on their own they count only before a time
   * ("sat 9-11 gym").
   */
  function weekdayIn(text) {
    for (let dn = 0; dn < 7; dn++) {
      const names = [DAY_NAMES[dn], ...DAY_FORMS[dn]].join('|');
      const m = new RegExp(`(?:\\b(next|this|last|on)\\s+)?\\b(${names})\\b\\.?`).exec(text);
      if (!m) continue;
      const beforeTime = /^\s*\d/.test(text.slice(m.index + m[0].length));
      if ((m[2] === 'sat' || m[2] === 'sun') && !m[1] && !beforeTime) continue;
      return { dn, which: m[1] || null, match: m[0] };
    }
    return null;
  }

  /** The activity that `text` names best, or null. */
  function matchActivity(text, categories) {
    const raw = text
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s/&+-]/gu, ' ')
      .trim();
    if (!raw) return null;
    const words = raw.split(/\s+/).filter(w => !FILLER.has(w));
    if (!words.length) return null;
    const phrase = words.join(' '),
      stems = words.map(stem),
      wordForms = words.map(forms);
    let best = null;
    for (const c of categories) {
      const name = String(c.name || '').toLowerCase(),
        code = String(c.code).toLowerCase();
      const nameWords = name.split(/[\s/&+-]+/).filter(Boolean),
        nameStems = nameWords.map(stem),
        nameForms = new Set(nameWords.flatMap(forms));
      let score = 0;
      if (words.includes(code) && !/^\d+$/.test(code)) score = 100;
      if (phrase === name) score = Math.max(score, 95);
      else if (name.startsWith(phrase) && phrase.length >= 3) score = Math.max(score, 85);
      else if (phrase.includes(name) && name.length >= 3) score = Math.max(score, 80);
      const overlap = wordForms.filter(f => f.some(s => nameForms.has(s))).length;
      if (overlap) score = Math.max(score, 50 + (40 * overlap) / Math.max(nameStems.length, stems.length));
      if (!score && stems.some(s => s.length >= 3 && nameStems.some(n => n.startsWith(s) || s.startsWith(n))))
        score = 45;
      if (score && (!best || score > best.score)) best = { score, category: c };
    }
    return best && best.score >= 45 ? best.category : null;
  }

  const isPm = m => /^p/i.test(m || '');

  /** 12-hour clock with or without am/pm (and 24-hour times) → minutes after midnight. */
  function resolve(h, m, mer, other) {
    if (h > 12 || h === 0) return h * 60 + m;
    if (mer) return ((h % 12) + (isPm(mer) ? 12 : 0)) * 60 + m;
    if (other) {
      // "2-4pm": the start takes the end's half of the day unless that would put it after the end.
      const pm = isPm(other.mer) && (other.h === 12 ? h === 12 : h <= other.h && h !== 12);
      return ((h % 12) + (pm ? 12 : 0)) * 60 + m;
    }
    // No am/pm anywhere: waking hours. 7–11 is morning, 12 is noon, 1–6 is afternoon.
    return ((h % 12) + (h >= 7 && h <= 11 ? 0 : 12)) * 60 + m;
  }

  function parseSegment(segment, ctx) {
    let text = ` ${segment.toLowerCase()} `.replace(/\bnoon\b/g, ' 12pm ').replace(/\bmidnight\b/g, ' 12am ');
    // Day: yesterday, today, tomorrow, a date ("Dec 3", "12/3") or a weekday. A weekday on its
    // own is the last one (logging what happened); "next" and "this" look ahead, for planning.
    let date = null;
    if (/\byesterday\b/.test(text)) date = addDays(ctx.today, -1);
    else if (/\b(?:tomorrow|tmrw|tmr)\b/.test(text)) date = addDays(ctx.today, 1);
    else if (/\btoday\b|\btonight\b/.test(text)) date = ctx.today;
    else {
      const written = explicitDate(text, ctx.today, ctx.dayFirst);
      const named = written ? null : weekdayIn(text);
      if (written) {
        if (!written.date) return { error: `“${segment.trim()}” has a date that doesn’t exist.` };
        date = written.date;
        text = text.replace(written.match, ' ');
      } else if (named) {
        const todayIdx = new Date(`${ctx.today}T12:00:00`).getDay(),
          ahead = (named.dn - todayIdx + 7) % 7;
        date =
          named.which === 'next'
            ? addDays(ctx.today, ahead || 7)
            : named.which === 'this'
              ? addDays(ctx.today, ahead)
              : addDays(ctx.today, -((todayIdx - named.dn + 7) % 7));
        text = text.replace(named.match, ' ');
      }
    }
    // Duration
    let duration = null;
    const dur =
      /(\d+(?:\.\d+)?)\s*(?:h|hr|hrs|hour|hours)\b(?:\s*(\d+)\s*(?:m|min|mins|minutes)\b)?|(\d+)\s*(?:m|min|mins|minutes)\b/.exec(
        text,
      );
    if (dur) {
      duration = dur[3] ? Number(dur[3]) : Math.round(Number(dur[1]) * 60 + Number(dur[2] || 0));
      text = text.replace(dur[0], ' ');
    }
    // Time range, then a single start time
    const T = '(\\d{1,2})(?::(\\d{2}))?\\s*(a\\.m\\.|p\\.m\\.|am|pm|a|p)?';
    const range = new RegExp(
      `(?:\\bfrom\\s+)?\\b${T}\\s*(?:-|–|—|\\bto\\b|\\buntil\\b|\\btill\\b|\\btil\\b)\\s*${T}(?![\\d:])`,
    ).exec(text);
    let start = null,
      end = null;
    // Sleep is the one thing logged evening-to-morning: "slept 10-6" means 10 PM to 6 AM,
    // not 10 AM to 6 PM (audit F-04). Known from the verb or the matched activity's group.
    const sleepActivity = range ? matchActivity(text.replace(range[0], ' '), ctx.categories) : null;
    const sleepy =
      /\b(?:slept|sleep|sleeping|nap|naps|napped|napping)\b/.test(text) ||
      /^sleep/i.test(String(sleepActivity?.group || ''));
    if (range) {
      const a = { h: Number(range[1]), m: Number(range[2] || 0), mer: range[3] },
        b = { h: Number(range[4]), m: Number(range[5] || 0), mer: range[6] };
      if (a.h > 24 || b.h > 24 || a.m > 59 || b.m > 59)
        return { error: `“${segment.trim()}” has a time that doesn’t exist.` };
      const ah = a.h % 12,
        bh = b.h % 12,
        bare = !a.mer && !b.mer && a.h >= 1 && a.h <= 12 && b.h >= 1 && b.h <= 12;
      if (bare && b.h === 12 && a.h >= 7 && a.h < 12) {
        // "11-12": morning to noon.
        start = a.h * 60 + a.m;
        end = 12 * 60 + b.m;
      } else if (bare && sleepy && bh < ah && ah >= 7 && bh >= 1 && bh <= 6) {
        // "slept 10-6", "sleep 9-5": overnight, evening to morning.
        start = (ah + 12) * 60 + a.m;
        end = bh * 60 + b.m + 24 * 60;
      } else if (bare && bh < ah && ah >= 7 && bh >= 1 && bh <= 6) {
        // "9-5", "11-1": morning to afternoon.
        start = ah * 60 + a.m;
        end = (bh + 12) * 60 + b.m;
      } else if (bare && (bh < ah || (bh === ah && b.m <= a.m))) {
        // "11-7": overnight, evening to morning.
        start = (ah + 12) * 60 + a.m;
        end = bh * 60 + b.m + 24 * 60;
      } else {
        end = resolve(b.h, b.m, b.mer, a.mer ? { h: a.h, mer: a.mer } : null);
        start = resolve(a.h, a.m, a.mer, b.mer ? { h: b.h, mer: b.mer } : null);
        if (!b.mer && a.mer && end <= start) end += 12 * 60; // "11am-1" means 1 PM
        // "6-8", "5-7": the start reads as evening and the end as morning. The same
        // evening (6–8 PM) is meant, not 14 hours overnight.
        if (bare && end <= start && end + 12 * 60 > start) end += 12 * 60;
        if (end <= start) end += 24 * 60;
      }
      text = text.replace(range[0], ' ');
    } else {
      const single = new RegExp(
        `\\b(?:at|from)?\\s*(\\d{1,2}):(\\d{2})\\s*(am|pm|a|p)?\\b|\\b(?:at|from)?\\s*(\\d{1,2})\\s*(am|pm)\\b|\\bat\\s+(\\d{1,2})\\b`,
      ).exec(text);
      if (single) {
        const h = Number(single[1] ?? single[4] ?? single[6]),
          m = Number(single[2] || 0),
          mer = single[3] || single[5];
        if (h > 24 || m > 59) return { error: `“${segment.trim()}” has a time that doesn’t exist.` };
        start = resolve(h, m, mer, null);
        if (!duration) return { error: `How long was “${segment.trim()}”? Add a length (1h, 45m) or an end time.` };
        end = start + duration;
        text = text.replace(single[0], ' ');
      } else if (duration) {
        // "last 2h reading", "1h gym": ending now.
        end = ctx.nowMinutes;
        start = end - duration;
        if (!date) date = ctx.today;
      }
    }
    if (start == null) return null; // no time: not something to log
    if (end - start < 15) return { error: `“${segment.trim()}” is shorter than a quarter of an hour.` };
    if (end - start > 24 * 60) return { error: `“${segment.trim()}” is longer than a day.` };
    // "dinner with family": the activity it was shared with (Family) is company, not part of
    // the activity's name. It only counts when it names an activity other than the main one.
    let company = null;
    const withMatch = /\bwith\s+(.+)$/i.exec(text);
    if (withMatch) {
      const head = text.slice(0, withMatch.index),
        main = matchActivity(head, ctx.categories),
        live = ctx.categories.filter(c => c.active !== false && c.code !== 'X'),
        said = withMatch[1].trim(),
        target =
          root.ChronoWith?.fromNote(`with ${said}`, live, main?.code) ||
          matchActivity(said.replace(/^(?:my|the|our)\s+/, ''), live)?.code ||
          null;
      if (main && target && target !== main.code) {
        company = target;
        text = head;
      }
    }
    const category = matchActivity(text, ctx.categories);
    if (!category) {
      const what = text.replace(/\s+/g, ' ').trim();
      return { error: what ? `Which activity is “${what}”?` : `“${segment.trim()}” needs an activity.` };
    }
    // No day said: overnight ranges and times later than now (by more than an hour)
    // that would end tomorrow belong to the night that just ended.
    if (!date) {
      date = ctx.today;
      if (end > 24 * 60 && end - 24 * 60 <= ctx.nowMinutes + 60) date = addDays(ctx.today, -1);
    }
    while (start < 0) {
      start += 24 * 60;
      end += 24 * 60;
      date = addDays(date, -1);
    }
    // Split into cells, per date. A cell counts when the range covers at least half of it.
    const cells = [];
    for (let slot = Math.floor(start / 30); slot * 30 < end; slot++) {
      const from = Math.max(start, slot * 30),
        to = Math.min(end, slot * 30 + 30);
      if (to - from < 15) continue;
      const dayOffset = Math.floor(slot / 48);
      cells.push({ date: addDays(date, dayOffset), index: slot % 48 });
    }
    if (!cells.length) return { error: `“${segment.trim()}” doesn’t cover a half-hour.` };
    return {
      entry: {
        code: category.code,
        name: category.name,
        with: company,
        startDate: date,
        start,
        end,
        cells,
        text: segment.trim(),
      },
    };
  }

  /** { entries, errors } for a whole line. */
  function parse(input, ctx) {
    const now = ctx.now || new Date();
    const full = {
      categories: (ctx.categories || []).filter(c => c.code !== 'X' && c.active !== false),
      today: ctx.today || key(now),
      dayFirst: typeof ctx.dayFirst === 'boolean' ? ctx.dayFirst : dayFirst(),
      nowMinutes: now.getHours() * 60 + now.getMinutes(),
    };
    const entries = [],
      errors = [];
    for (const segment of String(input || '').split(/[,;\n]+|\s+(?:and then|then)\s+/i)) {
      if (!segment.trim()) continue;
      const r = parseSegment(segment, full);
      if (!r) continue;
      if (r.error) errors.push(r.error);
      else entries.push(r.entry);
    }
    return { entries, errors, looksLikeTimes: entries.length > 0 || errors.length > 0 };
  }

  const api = { parse, matchActivity, stem, explicitDate, dayFirst };
  root.ChronoNL = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (typeof document === 'undefined') return;

  /* ---------- the quick-log box ---------- */
  const esc = v =>
    String(v ?? '').replace(
      /[&<>"']/g,
      ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch],
    );
  const on = () => typeof state !== 'undefined' && state?.preferences?.beta?.nlQuickLog === true;
  const clock = m => {
    const mm = ((m % 1440) + 1440) % 1440,
      h = Math.floor(mm / 60);
    return window.TimeTrackerCore
      ? window.TimeTrackerCore.clockText(h * 60 + (mm % 60))
      : `${h % 12 || 12}:${pad(mm % 60)} ${h < 12 ? 'AM' : 'PM'}`;
  };
  let current = null;

  // "Family" for the code of the activity an entry was shared with.
  const withNameOf = code =>
    typeof withName === 'function' ? withName(code) : root.ChronoWith?.short(cat(code)?.name || code) || code;

  function preview(box, search) {
    box.querySelector('.ql-nl')?.remove();
    current = null;
    if (!on() || !box.querySelector('.ql-title')?.textContent.startsWith('Quick log')) return;
    const result = parse(search.value, {
      categories: state.categories,
      today: localDateKey(),
    });
    if (!result.looksLikeTimes) return;
    current = result;
    const nowKey = localDateKey(),
      nowSlot = new Date().getHours() * 2 + Math.floor(new Date().getMinutes() / 30);
    const rows = result.entries
      .map(e => {
        const replaced = e.cells.filter(c => {
          const d = dayByDate(c.date);
          return d?.slots[c.index] && d.slots[c.index] !== e.code;
        }).length;
        const future = e.cells.some(c => c.date > nowKey || (c.date === nowKey && c.index > nowSlot));
        const day =
          e.startDate === nowKey
            ? ''
            : e.startDate === addDays(nowKey, -1)
              ? 'Yesterday '
              : `${new Date(`${e.startDate}T12:00:00`).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })} `;
        return `<div class="ql-nl-row"><i style="background:${typeof uiColor === 'function' ? uiColor(cat(e.code)?.color) : '#888'}"></i><span>${esc(day)}${clock(e.start)} – ${clock(e.end)}</span><b>${esc(e.name)}${e.with ? `<em> with ${esc(withNameOf(e.with))}</em>` : ''}</b>${future ? '<small>planned</small>' : ''}${replaced ? `<small>replaces ${replaced / 2} h</small>` : ''}</div>`;
      })
      .join('');
    const errors = result.errors.map(t => `<div class="ql-nl-error">${esc(t)}</div>`).join('');
    const hint = result.entries.length
      ? `<div class="ql-nl-hint">Enter logs ${result.entries.length === 1 ? 'it' : `all ${result.entries.length}`}</div>`
      : '';
    search.insertAdjacentHTML('afterend', `<div class="ql-nl" role="status">${rows}${errors}${hint}</div>`);
  }

  /**
   * Logs parsed entries as one undoable edit (times after now are planned) and returns the
   * cells that changed, or null when none of their days is in the tracker. Quick log, the
   * phone inbox and command-line logging all log through this (1.2.1).
   */
  function applyEntries(entries, label = 'Quick log') {
    const nowKey = localDateKey(),
      nowSlot = new Date().getHours() * 2 + Math.floor(new Date().getMinutes() / 30);
    for (const e of entries)
      for (const c of e.cells)
        if (typeof ensureDaysThrough === 'function' && c.date > nowKey) ensureDaysThrough(c.date);
    const plan = new Map();
    for (const e of entries)
      for (const c of e.cells)
        plan.set(`${c.date}|${c.index}`, {
          code: e.code,
          with: e.with || null,
          planned: c.date > nowKey || (c.date === nowKey && c.index > nowSlot),
        });
    const keys = [...plan.keys()].filter(k => dayByDate(k.split('|')[0]));
    if (!keys.length) return null;
    const changes = performEdit({
      label,
      affectedKeys: keys,
      apply: items => {
        for (const { key: k, day, index } of items) {
          const p = plan.get(k);
          day.slots[index] = p.code;
          Core.ensureSecondarySlots(day)[index] = null;
          Core.setWith(day, index, p.with);
          day.planned[index] = p.planned;
        }
      },
    });
    for (const e of entries) Core.updateRecent?.(state, e.code);
    if (typeof render === 'function') render();
    return changes;
  }

  function apply() {
    if (!current?.entries.length) return false;
    const changes = applyEntries(current.entries);
    if (!changes) {
      toast('Those days aren’t in your tracker');
      return true;
    }
    toast(
      `Logged ${current.entries.map(e => (e.with ? `${e.name} with ${withNameOf(e.with)}` : e.name)).join(', ')} (${changes.length / 2} h)`,
    );
    return true;
  }
  root.ChronoNL.applyEntries = applyEntries;

  document.addEventListener('input', e => {
    const search = e.target.closest?.('.ql-modal .ql-search');
    if (search) preview(search.closest('.ql-modal'), search);
  });
  // Before the box's own Enter (which would pick the first activity in the list).
  document.addEventListener(
    'keydown',
    e => {
      if (e.key !== 'Enter' || !e.target.closest?.('.ql-modal .ql-search') || !current?.entries.length) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      const box = e.target.closest('.ql-modal');
      if (apply()) box.remove();
    },
    true,
  );
  // Tell people the box understands more than an activity name.
  const observer = new MutationObserver(() => {
    const search = document.querySelector('.ql-modal .ql-search');
    if (
      search &&
      on() &&
      !search.dataset.nl &&
      search.closest('.ql-modal').querySelector('.ql-title')?.textContent.startsWith('Quick log')
    ) {
      search.dataset.nl = '1';
      search.placeholder = 'Activity, or “2–4pm study, 4:30 gym 1h”…';
    }
  });
  observer.observe(document.body, { childList: true });

  /* ---------- Settings › Beta row ---------- */
  root.ChronoNL.paneRow = () =>
    typeof settingsRow === 'function'
      ? settingsRow(
          'Plain-English quick log',
          'In the quick-log box (Ctrl+Alt+L), type “2–4pm study, 4:30 gym 1h, slept 11–7” or plan ahead with “tomorrow 9–11 gym”, “next Mon 9–5 work” or “Dec 3 2–4pm study”. Chronus shows what it understood; Enter logs it all as one edit. Future times are planned.',
          `<input class="switch" type="checkbox" id="beta-nl" ${state.preferences.beta?.nlQuickLog ? 'checked' : ''}>`,
        )
      : '';
  document.addEventListener('change', e => {
    if (e.target.id === 'beta-nl') {
      state.preferences.beta = { ...(state.preferences.beta || {}), nlQuickLog: e.target.checked };
      save();
    }
  });
})(typeof window === 'undefined' ? globalThis : window);
