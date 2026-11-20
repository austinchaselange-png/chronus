'use strict';

// "With someone": who a half-hour was spent with (day.withSlots[i], a name such as
// "Family" or "Sam"). It is not a second activity. A second activity is something done at
// the same time (dinner while watching a show) and reports count that time under the main
// activity only. Company changes what the activity is: dinner with family and dinner alone
// are different things you will repeat, so reports list "Meals with Family" as an activity
// of its own, next to plain "Meals".
//
// Pure helpers; the page and the Node tests both load this file.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ChronoWith = api;
})(typeof window === 'undefined' ? globalThis : window, function () {
  const SLOT_COUNT = 48;
  const MAX = 40;
  const SEP = '\u0001';

  // Trimmed, single-spaced, at most 40 characters; '' and non-strings become null.
  function clean(value) {
    if (typeof value !== 'string') return null;
    const text = value.replace(/\s+/g, ' ').trim().slice(0, MAX).trim();
    return text || null;
  }

  // A cell can only be "with" someone while it holds a real activity.
  function cleanFor(code, value) {
    return code && code !== 'X' ? clean(value) : null;
  }

  // Report key for an activity: the code alone, or code + company.
  const key = (code, withName) => (withName ? `${code}${SEP}${withName}` : String(code));
  function parse(reportKey) {
    const text = String(reportKey ?? ''),
      at = text.indexOf(SEP);
    return at < 0 ? { code: text, with: null } : { code: text.slice(0, at), with: text.slice(at + 1) };
  }
  const label = (activityName, withName) => (withName ? `${activityName} with ${withName}` : activityName);

  // A lighter tone of the activity's colour for its "with" variant, so a chart can tell
  // "Meals" and "Meals with Family" apart while keeping them visibly related.
  function tone(color, withName) {
    const match = /^#?([0-9a-f]{6})$/i.exec(String(color || ''));
    if (!withName || !match) return color;
    // Different people get slightly different tones of the same colour.
    let hash = 0;
    for (const ch of withName.toLowerCase()) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
    const amount = 0.28 + (hash % 4) * 0.08;
    const n = parseInt(match[1], 16);
    const mix = shift => Math.round(((n >> shift) & 255) + (255 - ((n >> shift) & 255)) * amount);
    return `#${[16, 8, 0].map(s => mix(s).toString(16).padStart(2, '0')).join('')}`;
  }

  // Everyone time has been logged with, most used and most recent first:
  // [{ name, slots, last }]. Spelling is the most recent one used.
  function people(days, { limit = 50 } = {}) {
    const byKey = new Map();
    const list = Array.isArray(days) ? days : [];
    for (let d = list.length - 1, age = 0; d >= 0; d--, age++) {
      const day = list[d],
        withSlots = day?.withSlots;
      if (!Array.isArray(withSlots)) continue;
      for (let i = 0; i < SLOT_COUNT; i++) {
        const name = clean(withSlots[i]);
        if (!name || !day.slots?.[i] || day.slots[i] === 'X') continue;
        const k = name.toLowerCase();
        const hit = byKey.get(k) || { name, slots: 0, last: day.date, score: 0 };
        hit.slots++;
        hit.score += 1 / (1 + age / 21);
        byKey.set(k, hit);
      }
    }
    return [...byKey.values()]
      .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name))
      .slice(0, limit)
      .map(({ name, slots, last }) => ({ name, slots, last }));
  }

  // The spelling already in use for a name typed in another case ("family" → "Family").
  function canonical(name, known) {
    const text = clean(name);
    if (!text) return null;
    const hit = (known || []).find(p => p.name.toLowerCase() === text.toLowerCase());
    return hit ? hit.name : text;
  }

  // Words that name company even without a capital letter ("lunch with mom").
  const KIN =
    /^(family|friends?|mom|mum|dad|parents|kids|children|partner|wife|husband|girlfriend|boyfriend|team|coworkers?|colleagues?|roommates?|flatmates?|brother|sister|siblings|grandma|grandpa|grandparents|cousins?|classmates|neighbou?rs?|the family|the kids|the team)$/i;
  const cap = text => text.charAt(0).toUpperCase() + text.slice(1);

  // Who a note says the time was spent with: "Dinner with Sam" → "Sam",
  // "lunch with my family" → "Family". Known people win; otherwise a capitalised name or
  // a family word after "with". Returns null when the note names nobody.
  function fromNote(note, known = []) {
    const text = String(note || '');
    const after = /\bwith\s+(.+)$/i.exec(text.replace(/\n.*/s, ''));
    if (!after) return null;
    const rest = after[1].trim();
    for (const person of known) {
      const re = new RegExp(
        `^(?:my\\s+|the\\s+)?${person.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w'’])`,
        'i',
      );
      if (re.test(rest)) return person.name;
    }
    const words = rest
      .replace(/^(?:my|our)\s+/i, '')
      .match(/^[\p{L}][\p{L}'’-]*(?:\s+(?:and|&)\s+[\p{L}][\p{L}'’-]*)?/u);
    if (!words) return null;
    const first = words[0].split(/\s+/)[0];
    if (KIN.test(first)) return cap(first.toLowerCase());
    if (!/^\p{Lu}/u.test(first) || /^(?:The|A|An|It|This|That|My|Our|Some)$/.test(first)) return null;
    return clean(words[0]);
  }

  return { SLOT_COUNT, MAX, SEP, clean, cleanFor, key, parse, label, tone, people, canonical, fromNote };
});
