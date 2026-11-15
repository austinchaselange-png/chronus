// Copy and paste of timeline cells (audit 2026-11-14, #1 part 3). Clipboard text is untrusted:
// another app, or a crafted string, can put anything there, so decode() checks every field
// before it can reach the tracker or the page's markup.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CellClipboard = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const SLOT_COUNT = 48;
  const PREFIX = 'CHRONO_CELLS_V2:';
  const LEGACY_PREFIX = 'CHRONO_CELLS_V1:';
  const COLOR = /^#[\da-f]{6}$/i;

  // The same rule core.js uses for activity codes.
  const defaultNormalize = value => String(value ?? '').trim();

  function encode(value) {
    return `${PREFIX}${JSON.stringify({ width: value.width, height: value.height, rows: value.rows, categories: value.categories || [] })}`;
  }

  const isCode = code => typeof code === 'string' || (typeof code === 'number' && Number.isFinite(code));

  function decodeCategory(category, normalizeCode) {
    if (
      !category ||
      typeof category !== 'object' ||
      !isCode(category.code) ||
      !String(category.code).trim() ||
      ['name', 'group', 'notes'].some(key => category[key] !== undefined && typeof category[key] !== 'string') ||
      ['color', 'textColor'].some(key => category[key] !== undefined && !COLOR.test(String(category[key]))) ||
      (category.active !== undefined && typeof category.active !== 'boolean')
    )
      throw new Error('Invalid clipboard activity');
    const code = normalizeCode(category.code);
    return {
      code,
      name: category.name || code,
      group: category.group || 'Other',
      color: category.color || '#636366',
      textColor: category.textColor || '#ffffff',
      active: category.active !== false,
      notes: category.notes || '',
    };
  }

  // options.knownCodes: codes of the tracker's activities (an iterable).
  // options.isKnown(code): whether a plain-text cell names an activity.
  // options.normalizeCode: the tracker's code normalizer.
  // Returns { width, height, rows, categories? } or null when the text isn't cells.
  function decode(text, { knownCodes = [], isKnown = () => false, normalizeCode = defaultNormalize } = {}) {
    const raw = String(text || ''),
      prefix = raw.startsWith(PREFIX) ? PREFIX : raw.startsWith(LEGACY_PREFIX) ? LEGACY_PREFIX : null;
    if (prefix) {
      try {
        const value = JSON.parse(raw.slice(prefix.length));
        if (!Array.isArray(value.rows) || !value.rows.length) return null;
        if (value.categories !== undefined && !Array.isArray(value.categories)) return null;
        const categories = (value.categories || []).map(category => decodeCategory(category, normalizeCode));
        if (new Set(categories.map(category => category.code)).size !== categories.length) return null;
        const validCodes = new Set([...knownCodes, ...categories.map(category => category.code)]);
        const rows = value.rows.map(row => {
          if (!Array.isArray(row) || row.length > SLOT_COUNT) throw new Error('Invalid clipboard row');
          return row.map(cell => {
            if (cell !== null && (!cell || typeof cell !== 'object' || Array.isArray(cell)))
              throw new Error('Invalid clipboard cell');
            const primary = cell?.slot,
              secondary = prefix === PREFIX ? cell?.secondarySlot : null;
            if (
              [primary, secondary].some(code => code != null && !isCode(code)) ||
              (cell?.note != null && typeof cell.note !== 'string') ||
              (cell?.planned != null && typeof cell.planned !== 'boolean' && cell.planned !== 0 && cell.planned !== 1)
            )
              throw new Error('Invalid clipboard cell values');
            const slot = primary === '' || primary == null ? null : normalizeCode(primary);
            const secondarySlot = secondary === '' || secondary == null ? null : normalizeCode(secondary);
            if ((slot !== null && !validCodes.has(slot)) || (secondarySlot !== null && !validCodes.has(secondarySlot)))
              throw new Error('Invalid clipboard activity assignment');
            return { slot, secondarySlot, note: cell?.note ?? null, planned: Boolean(cell?.planned) };
          });
        });
        let width = 0;
        for (const row of rows) width = Math.max(width, row.length);
        return width ? { width, height: rows.length, rows, categories } : null;
      } catch {
        return null;
      }
    }
    // Plain text, e.g. from a spreadsheet: tab-separated codes, one row per line. Unknown codes
    // become empty cells.
    const lines = raw.trim().split(/\r?\n/);
    if (!raw.trim() || (!raw.includes('\t') && lines.length === 1)) return null;
    const rows = lines.map(line =>
      line.split('\t').map(value => {
        const code = value.trim();
        return { slot: code === '' ? null : isKnown(code) ? code : null, secondarySlot: null, note: null };
      }),
    );
    const width = Math.max(0, ...rows.map(row => row.length));
    return width ? { width, height: rows.length, rows } : null;
  }

  return { PREFIX, LEGACY_PREFIX, encode, decode };
});
