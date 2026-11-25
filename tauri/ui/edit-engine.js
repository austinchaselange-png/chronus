// The one path every cell edit takes (audit 2026-11-14, #1 part 3). It snapshots the cells an
// edit may touch, applies it, works out what really changed, validates the result, and rolls
// everything back if any step throws. The page supplies what it owns (state, repainting,
// history, saving) through `env`, so this module has no globals and Node tests load it with
// require().
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.EditEngine = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const SLOT_COUNT = 48;
  const FIELDS = ['slot', 'secondarySlot', 'note', 'planned', 'plan', 'project', 'with'];

  // What one half-hour cell holds, read the same way before and after an edit.
  function cellState(day, index) {
    return {
      slot: day.slots[index] ?? null,
      secondarySlot: day.secondarySlots?.[index] ?? null,
      note: day.notes[index] ?? null,
      planned: Boolean(day.planned?.[index]),
      plan: day.plan?.[index] ?? null,
      project: day.projects?.[index] ?? null,
      with: day.withSlots?.[index] ?? null,
    };
  }

  // Per-cell extras: planned code and project tag (Beta), and the activity it was shared with.
  // Arrays are created only when needed, and `undefined` leaves a field alone.
  function setCellExtras(day, index, plan, project, withCode) {
    if (plan !== undefined && (plan !== null || Array.isArray(day.plan))) {
      if (!Array.isArray(day.plan)) day.plan = Array(SLOT_COUNT).fill(null);
      day.plan[index] = plan;
    }
    if (project !== undefined && (project !== null || Array.isArray(day.projects))) {
      if (!Array.isArray(day.projects)) day.projects = Array(SLOT_COUNT).fill(null);
      day.projects[index] = project;
    }
    if (withCode !== undefined && (withCode !== null || Array.isArray(day.withSlots))) {
      if (!Array.isArray(day.withSlots)) day.withSlots = Array(SLOT_COUNT).fill(null);
      day.withSlots[index] = withCode;
    }
  }

  // Keys are "YYYY-MM-DD|slot". Duplicates and keys for days that aren't loaded are dropped.
  function snapshot(keys, dayByDate) {
    return [...new Set(keys)]
      .map(key => {
        const [date, raw] = String(key).split('|'),
          day = dayByDate(date),
          index = Number(raw);
        return day && index >= 0 && index < SLOT_COUNT ? { key, day, index, before: cellState(day, index) } : null;
      })
      .filter(Boolean);
  }

  function changed(before, after) {
    return FIELDS.some(field => before[field] !== after[field]);
  }

  function diff(snapshots) {
    return snapshots
      .map(item => ({ key: item.key, before: item.before, after: cellState(item.day, item.index) }))
      .filter(change => changed(change.before, change.after));
  }

  // isKnown(code): the code belongs to an activity. validSecondary(primary, secondary): the pair
  // is allowed.
  function validate(changes, { isKnown, validSecondary }) {
    for (const { after } of changes) {
      if (after.slot !== null && after.slot !== undefined && !isKnown(after.slot))
        throw new Error(`Edit contains unknown activity code “${after.slot}”.`);
      if (
        after.secondarySlot !== null &&
        (!isKnown(after.secondarySlot) || !validSecondary(after.slot, after.secondarySlot))
      )
        throw new Error('Edit contains an invalid secondary activity.');
      if (after.note !== null && typeof after.note !== 'string') throw new Error('Edit contains an invalid note.');
      if (typeof after.planned !== 'boolean') throw new Error('Edit contains an invalid planned flag.');
      if (after.with !== null && (!isKnown(after.with) || after.with === 'X' || after.with === after.slot))
        throw new Error('Edit contains an invalid "with" activity.');
    }
  }

  function restore(snapshots, ensureSecondarySlots) {
    for (const { day, index, before } of snapshots) {
      day.slots[index] = before.slot;
      ensureSecondarySlots(day)[index] = before.secondarySlot;
      day.notes[index] = before.note;
      day.planned[index] = before.planned;
      setCellExtras(day, index, before.plan, before.project, before.with);
    }
  }

  const copyCategories = categories => categories.map(category => ({ ...category }));

  // env: { dayByDate, isKnown, validSecondary, ensureSecondarySlots, syncCell(day, index),
  //        getCategories(), setCategories(list), commit({ changes, categoriesChanged,
  //        categoriesBefore }), onRollback() }
  // `apply(snapshots)` makes the edit. `commit` runs inside the same try, so a failure while
  // recording history or saving also rolls the cells back. Returns the changes.
  function perform(env, { affectedKeys, apply }) {
    const snapshots = snapshot(affectedKeys, env.dayByDate),
      categoriesBefore = copyCategories(env.getCategories());
    try {
      apply(snapshots);
      // Company needs an activity other than itself: whatever cleared the activity, or made it
      // the same as the company, clears the company too.
      for (const { day, index } of snapshots) {
        const company = day.withSlots?.[index],
          primary = day.slots[index];
        if (company && (!primary || primary === 'X' || primary === company)) day.withSlots[index] = null;
      }
      const changes = diff(snapshots);
      validate(changes, env);
      const categoriesChanged = JSON.stringify(categoriesBefore) !== JSON.stringify(env.getCategories());
      const changedKeys = new Set(changes.map(change => change.key));
      for (const item of snapshots) if (changedKeys.has(item.key)) env.syncCell(item.day, item.index);
      env.commit({ changes, categoriesChanged, categoriesBefore });
      return changes;
    } catch (error) {
      restore(snapshots, env.ensureSecondarySlots);
      env.setCategories(categoriesBefore);
      for (const item of snapshots) env.syncCell(item.day, item.index);
      env.onRollback?.();
      throw error;
    }
  }

  return { SLOT_COUNT, cellState, setCellExtras, snapshot, diff, validate, restore, perform, copyCategories };
});
