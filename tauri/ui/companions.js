'use strict';

// "With someone": the activity a half-hour was shared with (day.withSlots[i] holds an activity
// code, such as Family or Friends). It is not a second activity. A second activity is something
// done at the same time (dinner while watching a show), and reports count that time under the
// main activity only. Company changes what the activity is: dinner with family and dinner alone
// are different things you will repeat, so reports list "Meals with Family" as an activity of
// its own, next to plain "Meals".
//
// Pure helpers; the page and the Node tests both load this file.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ChronoWith = api;
})(typeof window === 'undefined' ? globalThis : window, function () {
  const SLOT_COUNT = 48;
  const SEP = '\u0001';

  const code = value =>
    typeof value === 'string' || (typeof value === 'number' && Number.isFinite(value))
      ? String(value).trim().replace(/\.0$/, '') || null
      : null;

  // The company code for a cell whose activity is `primary`, or null. Company needs a real
  // activity, is never that same activity and, when `isKnown` is given, must be one.
  function cleanFor(primary, value, isKnown) {
    const next = code(value);
    if (!primary || primary === 'X' || !next || next === 'X' || next === primary) return null;
    return !isKnown || isKnown(next) ? next : null;
  }

  // Report key for an activity: the code alone, or code + company code.
  const key = (activity, withCode) => (withCode ? `${activity}${SEP}${withCode}` : String(activity));
  function parse(reportKey) {
    const text = String(reportKey ?? ''),
      at = text.indexOf(SEP);
    return at < 0 ? { code: text, with: null } : { code: text.slice(0, at), with: text.slice(at + 1) };
  }
  // "Meals" + "Family" → "Meals with Family". "Friends / Socialization" reads as "Friends".
  const short = name =>
    String(name || '')
      .split(/\s+\/\s+|\s*\(/)[0]
      .trim() || String(name || '');
  const label = (activityName, withName) => (withName ? `${activityName} with ${short(withName)}` : activityName);

  // A lighter tone of the activity's colour for its "with" variant, so a chart can tell
  // "Meals" and "Meals with Family" apart while keeping them visibly related.
  function tone(color, withCode) {
    const match = /^#?([0-9a-f]{6})$/i.exec(String(color || ''));
    if (!withCode || !match) return color;
    // Different company gets slightly different tones of the same colour.
    let hash = 0;
    for (const ch of String(withCode).toLowerCase()) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
    const amount = 0.28 + (hash % 4) * 0.08;
    const n = parseInt(match[1], 16);
    const mix = shift => Math.round(((n >> shift) & 255) + (255 - ((n >> shift) & 255)) * amount);
    return `#${[16, 8, 0].map(s => mix(s).toString(16).padStart(2, '0')).join('')}`;
  }

  // The activities time has been shared with, most used and most recent first:
  // [{ code, slots, last }]. A second activity from the "Social" group (Meals + Family logged
  // before company existed) counts at half weight, so those show up straight away.
  function companions(days, { limit = 50, social = null } = {}) {
    const byCode = new Map();
    const list = Array.isArray(days) ? days : [];
    const add = (c, day, weight) => {
      const hit = byCode.get(c) || { code: c, slots: 0, last: day.date, score: 0 };
      hit.slots++;
      hit.score += weight;
      byCode.set(c, hit);
    };
    for (let d = list.length - 1, age = 0; d >= 0; d--, age++) {
      const day = list[d];
      if (!day || !Array.isArray(day.slots)) continue;
      const recency = 1 / (1 + age / 21);
      for (let i = 0; i < SLOT_COUNT; i++) {
        const primary = day.slots[i];
        const company = cleanFor(primary, day.withSlots?.[i]);
        if (company) add(company, day, recency);
        const second = cleanFor(primary, day.secondarySlots?.[i]);
        if (second && social?.(second)) add(second, day, recency / 2);
      }
    }
    return [...byCode.values()]
      .sort((a, b) => b.score - a.score || a.code.localeCompare(b.code))
      .slice(0, limit)
      .map(({ code: c, slots, last }) => ({ code: c, slots, last }));
  }

  // Words that point at an activity named for family, friends or work even though the
  // activity's own name isn't used ("lunch with mom" → Family).
  const KIN = {
    family:
      /^(family|fam|mom|mum|mother|dad|father|parents|kids|children|son|daughter|wife|husband|partner|brother|sister|siblings|grandma|grandpa|grandparents|grandmother|grandfather|aunt|uncle|cousins?|relatives|in-laws)$/i,
    friends: /^(friends?|mates|buddies|pals|boys|girls|guys|roommates?|flatmates?|classmates?)$/i,
    work: /^(team|coworkers?|co-workers?|colleagues?|boss|manager|clients?)$/i,
  };
  const words = name =>
    String(name || '')
      .toLowerCase()
      .split(/\s*[/(),&+]\s*|\s+and\s+|\s+/)
      .map(w => w.trim())
      .filter(w => w.length >= 3);
  const singular = w => w.replace(/(?<=\w{3})s$/, '');

  // Which activity a note says the time was shared with: "Dinner with family" → the Family
  // activity, "lunch with mom" → Family, "drinks with friends" → Friends / Socialization.
  // `activities` are { code, name } (most likely first); `exclude` is the cell's own activity.
  // Returns a code, or null when the note names nothing that matches an activity.
  function fromNote(note, activities = [], exclude = null) {
    const text = String(note || '').replace(/\n.*/s, '');
    const after = /\bwith\s+(?:my\s+|the\s+|our\s+|some\s+)?([\p{L}][\p{L}'’-]*)/iu.exec(text);
    if (!after) return null;
    const said = after[1].toLowerCase();
    const candidates = activities.filter(a => a && a.code && a.code !== 'X' && a.code !== exclude);
    for (const a of candidates)
      if (words(a.name).some(w => w === said || singular(w) === singular(said))) return a.code;
    for (const [word, re] of Object.entries(KIN)) {
      if (!re.test(said)) continue;
      const hit = candidates.find(a => words(a.name).some(w => singular(w) === singular(word)));
      if (hit) return hit.code;
    }
    return null;
  }

  return { SLOT_COUNT, SEP, cleanFor, key, parse, short, label, tone, companions, fromNote };
});
