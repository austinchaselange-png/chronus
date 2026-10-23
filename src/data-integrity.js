'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const CURRENT_SCHEMA = 7;
const SLOT_COUNT = 48;
const COLOR_PATTERN = /^#[\da-f]{6}$/i;

function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T12:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function validTime(value) {
  return typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

function inspectSerializable(value, errors, pathName = '$', seen = new Set()) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) errors.push(`${pathName} must be a finite number.`);
    return;
  }
  if (typeof value !== 'object') {
    errors.push(`${pathName} contains a non-JSON value.`);
    return;
  }
  if (seen.has(value)) {
    errors.push(`${pathName} contains a circular reference.`);
    return;
  }
  if (!Array.isArray(value) && Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) {
    errors.push(`${pathName} must contain plain objects only.`);
    return;
  }
  seen.add(value);
  for (const [key, child] of Object.entries(value)) {
    if (child === undefined) errors.push(`${pathName}.${key} is undefined.`);
    else inspectSerializable(child, errors, `${pathName}.${key}`, seen);
  }
  seen.delete(value);
}

function summarize(payload) {
  const categoryCounts = Object.create(null);
  const secondaryCategoryCounts = Object.create(null);
  let assignedBlocks = 0;
  let secondaryBlocks = 0;
  let noteCount = 0;
  let plannedCount = 0;
  for (const day of (Array.isArray(payload?.days) ? payload.days : [])) {
    for (let index = 0; index < SLOT_COUNT; index++) {
      const code = day?.slots?.[index];
      if (code !== null && code !== undefined && String(code) !== 'X') {
        assignedBlocks++;
        const normalized = String(code);
        categoryCounts[normalized] = (categoryCounts[normalized] || 0) + 1;
      }
      const secondary = day?.secondarySlots?.[index];
      if (secondary !== null && secondary !== undefined && String(secondary) !== 'X') {
        secondaryBlocks++;
        const normalized = String(secondary);
        secondaryCategoryCounts[normalized] = (secondaryCategoryCounts[normalized] || 0) + 1;
      }
      if (typeof day?.notes?.[index] === 'string' && day.notes[index].trim()) noteCount++;
      if (Boolean(day?.planned?.[index])) plannedCount++;
    }
  }
  return {
    dateCount: Array.isArray(payload?.days) ? payload.days.length : 0,
    assignedBlocks,
    secondaryBlocks,
    noteCount,
    plannedCount,
    categoryCounts,
    secondaryCategoryCounts,
  };
}

function validatePayload(payload) {
  const errors = [];
  const warnings = [];
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { valid: false, errors: ['The tracker must be a JSON object.'], warnings, summary: summarize(null) };
  }

  inspectSerializable(payload, errors);
  const schema = payload.schemaVersion === undefined ? 1 : Number(payload.schemaVersion);
  if (!Number.isInteger(schema) || schema < 1) errors.push('The tracker schema version is invalid.');
  else if (schema > CURRENT_SCHEMA) errors.push(`Schema version ${schema} is newer than this Chrono build supports.`);

  if (!Array.isArray(payload.categories)) errors.push('The activity list is missing or invalid.');
  if (!Array.isArray(payload.days)) errors.push('The day list is missing or invalid.');

  const categoryCodes = new Set();
  const groups = new Set();
  for (const [index, category] of (Array.isArray(payload.categories) ? payload.categories : []).entries()) {
    const code = category?.code;
    if ((typeof code !== 'string' && typeof code !== 'number') || String(code).trim() === '') {
      errors.push(`Activity ${index + 1} has no valid code.`);
      continue;
    }
    const normalizedCode = String(code).replace(/\.0$/, '');
    if (categoryCodes.has(normalizedCode)) errors.push(`Activity code “${normalizedCode}” is duplicated.`);
    categoryCodes.add(normalizedCode);
    if (category?.name !== undefined && typeof category.name !== 'string') errors.push(`Activity “${normalizedCode}” has an invalid name.`);
    if (category?.group !== undefined && typeof category.group !== 'string') errors.push(`Activity “${normalizedCode}” has an invalid group.`);
    if (typeof category?.group === 'string') groups.add(category.group);
    if (category?.color !== undefined && !COLOR_PATTERN.test(String(category.color))) errors.push(`Activity “${normalizedCode}” has an invalid color.`);
    if (category?.textColor !== undefined && !COLOR_PATTERN.test(String(category.textColor))) errors.push(`Activity “${normalizedCode}” has an invalid text color.`);
  }

  const dates = new Set();
  for (const [dayIndex, day] of (Array.isArray(payload.days) ? payload.days : []).entries()) {
    if (!validDate(day?.date)) errors.push(`Day ${dayIndex + 1} has an invalid date.`);
    else if (dates.has(day.date)) errors.push(`Date ${day.date} appears more than once.`);
    else dates.add(day.date);
    if (!day || typeof day !== 'object' || Array.isArray(day)) {
      errors.push(`Day ${dayIndex + 1} is invalid.`);
      continue;
    }
    for (const key of ['slots', 'secondarySlots', 'notes', 'planned']) {
      const list = day[key];
      if (list !== undefined && !Array.isArray(list)) errors.push(`${day.date || `Day ${dayIndex + 1}`} has an invalid ${key} list.`);
      else if (Array.isArray(list) && list.length > SLOT_COUNT) errors.push(`${day.date || `Day ${dayIndex + 1}`} has more than 48 ${key}.`);
    }
    for (let slot = 0; slot < (Array.isArray(day.slots) ? day.slots.length : 0); slot++) {
      const value = day.slots[slot];
      if (value === null || value === undefined || value === '') continue;
      if (typeof value !== 'string' && typeof value !== 'number') {
        errors.push(`${day.date || `Day ${dayIndex + 1}`} time slot ${slot + 1} has an invalid activity code.`);
      } else {
        const code = String(value).replace(/\.0$/, '');
        if (!categoryCodes.has(code)) warnings.push(`${day.date || `Day ${dayIndex + 1}`} uses unknown activity code “${code}”.`);
      }
    }
    for (let slot = 0; slot < (Array.isArray(day.secondarySlots) ? day.secondarySlots.length : 0); slot++) {
      const value = day.secondarySlots[slot];
      if (value === null || value === undefined || value === '') continue;
      if (typeof value !== 'string' && typeof value !== 'number') {
        errors.push(`${day.date || `Day ${dayIndex + 1}`} secondary slot ${slot + 1} has an invalid activity code.`);
        continue;
      }
      const code = String(value).replace(/\.0$/, '');
      const primary = day.slots?.[slot] === null || day.slots?.[slot] === undefined ? null : String(day.slots[slot]).replace(/\.0$/, '');
      if (!categoryCodes.has(code) || code === 'X') errors.push(`${day.date || `Day ${dayIndex + 1}`} secondary slot ${slot + 1} uses invalid activity code “${code}”.`);
      if (!primary || primary === 'X') errors.push(`${day.date || `Day ${dayIndex + 1}`} secondary slot ${slot + 1} has no valid primary activity.`);
      if (primary === code) errors.push(`${day.date || `Day ${dayIndex + 1}`} slot ${slot + 1} repeats the same activity in both positions.`);
    }
    for (let slot = 0; slot < (Array.isArray(day.notes) ? day.notes.length : 0); slot++) {
      if (day.notes[slot] !== null && day.notes[slot] !== undefined && typeof day.notes[slot] !== 'string') {
        errors.push(`${day.date || `Day ${dayIndex + 1}`} note ${slot + 1} is invalid.`);
      }
    }
    for (let slot = 0; slot < (Array.isArray(day.planned) ? day.planned.length : 0); slot++) {
      const value = day.planned[slot];
      if (value !== null && value !== undefined && typeof value !== 'boolean' && value !== 0 && value !== 1) {
        errors.push(`${day.date || `Day ${dayIndex + 1}`} planned flag ${slot + 1} is invalid.`);
      }
    }
  }

  if (payload.preferences !== undefined && (!payload.preferences || typeof payload.preferences !== 'object' || Array.isArray(payload.preferences))) {
    errors.push('Tracker preferences are invalid.');
  }
  if (payload.preferences && typeof payload.preferences === 'object') {
    const accent = payload.preferences.accent;
    if (accent !== undefined && !COLOR_PATTERN.test(String(accent))) errors.push('Preference “accent” must be a #rrggbb colour.');
    for (const key of ['timelineZoom', 'textScale', 'activityRailWidth']) {
      const value = payload.preferences[key];
      if (value !== undefined && (!Number.isFinite(Number(value)) || Number(value) <= 0)) errors.push(`Preference “${key}” is invalid.`);
    }
  }

  if (payload.goals !== undefined && (!payload.goals || typeof payload.goals !== 'object' || Array.isArray(payload.goals))) {
    errors.push('Tracker goals are invalid.');
  } else if (Array.isArray(payload.goals?.groupTargets)) {
    for (const goal of payload.goals.groupTargets) {
      if (!goal || typeof goal.group !== 'string' || !Number.isFinite(Number(goal.weeklyHours)) || Number(goal.weeklyHours) < 0) {
        errors.push('A group goal is invalid.');
      } else if (groups.size && !groups.has(goal.group)) {
        warnings.push(`Goal for “${goal.group}” does not match a current activity group.`);
      }
    }
  }

  if (payload.events !== undefined) {
    if (!Array.isArray(payload.events)) errors.push('The event list is invalid.');
    else {
      const eventIds = new Set();
      for (const [index, event] of payload.events.entries()) {
        const label = `Event ${index + 1}`;
        if (!event || typeof event !== 'object' || Array.isArray(event)) {
          errors.push(`${label} is invalid.`);
          continue;
        }
        if (!validDate(event.date)) errors.push(`${label} has an invalid date.`);
        if (typeof event.title !== 'string' || !event.title.trim() || event.title.length > 120) errors.push(`${label} has an invalid title.`);
        if (event.id !== undefined) {
          if (typeof event.id !== 'string' || !event.id) errors.push(`${label} has an invalid ID.`);
          else if (eventIds.has(event.id)) errors.push(`${label} has a duplicate ID.`);
          else eventIds.add(event.id);
        }
        if (event.time !== undefined && event.time !== null && event.time !== '' && !validTime(event.time)) errors.push(`${label} has an invalid time.`);
        if (event.kind !== undefined && !['exam', 'deadline', 'trip', 'event'].includes(event.kind)) errors.push(`${label} has an invalid kind.`);
        if (event.note !== undefined && (typeof event.note !== 'string' || event.note.length > 500)) errors.push(`${label} has an invalid note.`);
        if (event.pinned !== undefined && typeof event.pinned !== 'boolean') errors.push(`${label} has an invalid pinned flag.`);
      }
    }
  }

  return { valid: errors.length === 0, errors, warnings, summary: summarize(payload) };
}

function stableValue(value) {
  if (Array.isArray(value)) return value.map(stableValue);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.keys(value).filter(key => key !== 'updatedAt' && key !== '_chrono').sort().map(key => [key, stableValue(value[key])]));
}

function contentHash(value) {
  return crypto.createHash('sha256').update(JSON.stringify(stableValue(value))).digest('hex');
}

function fileHash(bytes) {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

function comparePayloads(before, after) {
  const oldDays = new Map((before?.days || []).map(day => [day.date, day]));
  const newDays = new Map((after?.days || []).map(day => [day.date, day]));
  const dates = new Set([...oldDays.keys(), ...newDays.keys()]);
  const totals = { slotChanges: 0, secondarySlotChanges: 0, noteChanges: 0, plannedChanges: 0, notesRemoved: 0, plannedRemoved: 0, affectedDates: 0 };
  const oldCodes = summarize(before).categoryCounts;
  const newCodes = summarize(after).categoryCounts;
  const gainedByCode = Object.create(null);
  for (const date of dates) {
    const oldDay = oldDays.get(date) || {};
    const newDay = newDays.get(date) || {};
    let touched = false;
    for (let slot = 0; slot < SLOT_COUNT; slot++) {
      const oldValue = oldDay.slots?.[slot] ?? null;
      const newValue = newDay.slots?.[slot] ?? null;
      if (oldValue !== newValue) {
        totals.slotChanges++;
        touched = true;
        if (newValue !== null && newValue !== 'X') {
          const code = String(newValue);
          gainedByCode[code] = (gainedByCode[code] || 0) + 1;
        }
      }
      const oldSecondary = oldDay.secondarySlots?.[slot] ?? null;
      const newSecondary = newDay.secondarySlots?.[slot] ?? null;
      if (oldSecondary !== newSecondary) {
        totals.secondarySlotChanges++;
        touched = true;
      }
      const oldNote = oldDay.notes?.[slot] ?? null;
      const newNote = newDay.notes?.[slot] ?? null;
      if (oldNote !== newNote) {
        totals.noteChanges++;
        touched = true;
        if (oldNote && !newNote) totals.notesRemoved++;
      }
      const oldPlanned = Boolean(oldDay.planned?.[slot]);
      const newPlanned = Boolean(newDay.planned?.[slot]);
      if (oldPlanned !== newPlanned) {
        totals.plannedChanges++;
        touched = true;
        if (oldPlanned && !newPlanned) totals.plannedRemoved++;
      }
    }
    if (touched) totals.affectedDates++;
  }
  const warnings = [];
  if (totals.slotChanges > 96) warnings.push(`${totals.slotChanges} activity blocks changed.`);
  else if (totals.affectedDates > 2 && totals.slotChanges > 48) warnings.push(`${totals.slotChanges} activity blocks changed across ${totals.affectedDates} dates.`);
  if (totals.notesRemoved >= 12) warnings.push(`${totals.notesRemoved} notes would be removed.`);
  if (totals.plannedRemoved >= 12) warnings.push(`${totals.plannedRemoved} planned blocks would be cleared.`);
  const previousTotal = summarize(before).assignedBlocks;
  const nextTotal = summarize(after).assignedBlocks;
  const categoryChanges = JSON.stringify(stableValue(before?.categories || [])) !== JSON.stringify(stableValue(after?.categories || []));
  const changedValues = totals.slotChanges + totals.secondarySlotChanges + totals.noteChanges + totals.plannedChanges;
  if (previousTotal > 0 && Math.abs(nextTotal - previousTotal) > Math.max(96, Math.ceil(previousTotal * 0.5))) {
    warnings.push(`Tracked time would change from ${previousTotal} to ${nextTotal} blocks.`);
  }
  for (const [code, gained] of Object.entries(gainedByCode)) {
    if (gained >= 96 && gained >= Math.ceil((oldCodes[code] || 0) * 0.5)) warnings.push(`Activity “${code}” would gain ${gained} blocks.`);
  }
  return { ...totals, previousTotal, nextTotal, categoryChanges, changedValues, gainedByCode, warnings, requiresConfirmation: warnings.length > 0 };
}

function retainedRevisionIds(revisions, now = Date.now()) {
  const keep = new Set();
  const buckets = new Map();
  const hour = 60 * 60 * 1000;
  const day = 24 * hour;
  for (const revision of revisions) {
    const timestamp = Date.parse(revision.timestamp);
    if (revision.protected || !Number.isFinite(timestamp) || timestamp > now || now - timestamp <= hour) {
      keep.add(revision.revisionId);
      continue;
    }
    const age = now - timestamp;
    const interval = age <= day ? 15 * 60 * 1000
      : age <= 7 * day ? hour
        : age <= 365 * day ? day
          : 30 * day;
    const key = `${interval}:${Math.floor(timestamp / interval)}`;
    const newest = buckets.get(key);
    if (!newest || timestamp > newest.timestamp) buckets.set(key, { id: revision.revisionId, timestamp });
  }
  for (const bucket of buckets.values()) keep.add(bucket.id);
  return keep;
}

function parseFile(filePath) {
  const bytes = fs.readFileSync(filePath);
  let payload;
  try {
    payload = JSON.parse(bytes.toString('utf8'));
  } catch (error) {
    throw new Error(`Could not parse ${path.basename(filePath)}: ${error.message}`);
  }
  const validation = validatePayload(payload);
  if (!validation.valid) throw new Error(`Invalid tracker file ${path.basename(filePath)}: ${validation.errors.join(' ')}`);
  return { payload, bytes, validation };
}

function writeDurable(filePath, bytes) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const descriptor = fs.openSync(filePath, 'wx');
  try {
    fs.writeFileSync(descriptor, bytes);
    fs.fsyncSync(descriptor);
  } finally {
    fs.closeSync(descriptor);
  }
}

function atomicWriteVerified(filePath, payload) {
  const validation = validatePayload(payload);
  if (!validation.valid) throw new Error(`Refusing to save invalid tracker data: ${validation.errors.join(' ')}`);
  const bytes = Buffer.from(`${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  const parsed = JSON.parse(bytes.toString('utf8'));
  const serializedValidation = validatePayload(parsed);
  if (!serializedValidation.valid) throw new Error(`Serialized tracker data failed validation: ${serializedValidation.errors.join(' ')}`);

  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const temporary = `${filePath}.tmp-${process.pid}-${crypto.randomUUID()}`;
  writeDurable(temporary, bytes);
  try {
    // The bytes were validated above; reading them back and matching the hash
    // proves the disk holds exactly those bytes without re-parsing 1 MB twice.
    const expected = fileHash(bytes);
    if (fileHash(fs.readFileSync(temporary)) !== expected) throw new Error('Temporary tracker verification failed.');
    fs.renameSync(temporary, filePath);
    if (fileHash(fs.readFileSync(filePath)) !== expected) throw new Error('Saved tracker did not match the verified temporary file.');
    return { savedAt: new Date().toISOString(), checksum: expected, summary: serializedValidation.summary };
  } catch (error) {
    if (fs.existsSync(temporary)) {
      const diagnostic = `${temporary}.failed`;
      try { fs.renameSync(temporary, diagnostic); } catch { /* Keep the temp file if it cannot be moved. */ }
    }
    throw error;
  }
}

function makeRevisionId() {
  return crypto.randomUUID();
}

function safeTimestamp(value = new Date()) {
  return value.toISOString().replace(/[:.]/g, '-');
}

function withRevisionMetadata(payload, { parentRevisionId = null, appVersion, reason = 'save' } = {}) {
  return {
    ...JSON.parse(JSON.stringify(payload)),
    _chrono: {
      storageSchemaVersion: 1,
      revisionId: makeRevisionId(),
      savedAt: new Date().toISOString(),
      applicationVersion: appVersion,
      parentRevisionId,
      reason,
    },
  };
}

function createRepository({ filePath, backupsPath, appVersion = 'unknown' }) {
  if (!filePath || !backupsPath) throw new Error('Tracker file and recovery folder paths are required.');
  const PRUNE_INTERVAL_MS = 5_000;
  // Ordinary edits checkpoint the previous version at most once a minute;
  // imports, restores and protected saves always checkpoint.
  const CHECKPOINT_INTERVAL_MS = 60_000;
  let lastPruneAt = Date.now();
  let lastRoutineCheckpointAt = 0;

  function snapshotBytes(bytes, { reason = 'manual', protected: isProtected = false, sourcePath = filePath } = {}) {
    const payload = JSON.parse(bytes.toString('utf8'));
    const validation = validatePayload(payload);
    if (!validation.valid) throw new Error(`Refusing to snapshot invalid tracker data: ${validation.errors.join(' ')}`);
    fs.mkdirSync(backupsPath, { recursive: true });
    const revisionId = makeRevisionId();
    const stamp = safeTimestamp();
    const filename = `revision-${stamp}-${revisionId}.json`;
    const revisionPath = path.join(backupsPath, filename);
    writeDurable(revisionPath, bytes);
    const verify = parseFile(revisionPath);
    const checksum = fileHash(verify.bytes);
    const manifest = {
      revisionId,
      timestamp: new Date().toISOString(),
      applicationVersion: appVersion,
      schemaVersion: Number(payload.schemaVersion || 1),
      checksum,
      fileSize: bytes.length,
      summary: validation.summary,
      reason,
      protected: Boolean(isProtected),
      parentRevisionId: payload?._chrono?.revisionId || null,
      source: path.basename(sourcePath),
    };
    const manifestPath = `${revisionPath}.manifest.json`;
    const manifestTemp = `${manifestPath}.tmp-${process.pid}-${crypto.randomUUID()}`;
    writeDurable(manifestTemp, Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`, 'utf8'));
    fs.renameSync(manifestTemp, manifestPath);
    const verifiedManifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    if (verifiedManifest.revisionId !== revisionId || verifiedManifest.checksum !== checksum) {
      throw new Error('Recovery manifest did not match its verified snapshot.');
    }
    return { ...manifest, path: revisionPath };
  }

  function load() {
    if (!fs.existsSync(filePath)) return null;
    return parseFile(filePath).payload;
  }

  function createSnapshot(options = {}) {
    if (!fs.existsSync(filePath)) return null;
    const current = parseFile(filePath);
    return snapshotBytes(current.bytes, options);
  }

  function migrateFrom(sourcePath) {
    if (fs.existsSync(filePath)) return load();
    const source = parseFile(sourcePath);
    snapshotBytes(source.bytes, { reason: 'legacy-migration-source', protected: true, sourcePath });
    save(source.payload, { reason: 'legacy-migration', protectedSnapshot: true });
    return source.payload;
  }

  function save(payload, { reason = 'save', protectedSnapshot = false } = {}) {
    const nextValidation = validatePayload(payload);
    if (!nextValidation.valid) throw new Error(`Refusing to save invalid tracker data: ${nextValidation.errors.join(' ')}`);

    let previousSnapshot = null;
    let previousPayload = null;
    let previousBytes = null;
    let changedContent = true;
    let parentRevisionId = payload?._chrono?.revisionId || null;
    if (fs.existsSync(filePath)) {
      const previous = parseFile(filePath);
      previousPayload = previous.payload;
      previousBytes = previous.bytes;
      parentRevisionId = previous.payload?._chrono?.revisionId || parentRevisionId;
      changedContent = contentHash(previous.payload) !== contentHash(payload);
      const routine = reason === 'save' && !protectedSnapshot;
      if (changedContent && (!routine || Date.now() - lastRoutineCheckpointAt >= CHECKPOINT_INTERVAL_MS)) {
        previousSnapshot = snapshotBytes(previous.bytes, { reason, protected: protectedSnapshot });
        if (routine) lastRoutineCheckpointAt = Date.now();
      }
    }
    const committedPayload = !changedContent && previousPayload?._chrono
      ? { ...JSON.parse(JSON.stringify(payload)), _chrono: previousPayload._chrono }
      : withRevisionMetadata(payload, { parentRevisionId, appVersion, reason });
    let result;
    try {
      result = atomicWriteVerified(filePath, committedPayload);
    } catch (error) {
      if (previousSnapshot || previousBytes) {
        try {
          const recovery = previousSnapshot ? parseFile(previousSnapshot.path).payload : JSON.parse(previousBytes.toString('utf8'));
          atomicWriteVerified(filePath, recovery);
        } catch { /* The verified snapshot remains available for recovery if rollback also fails. */ }
      }
      throw error;
    }
    const now = Date.now();
    if (now - lastPruneAt >= PRUNE_INTERVAL_MS) {
      lastPruneAt = now;
      try { pruneRevisions(now); } catch { /* Retention cleanup must not turn a successful save into a failed save. */ }
    }
    return { ...result, metadata: committedPayload._chrono };
  }

  // Full verification of a snapshot (read, hash, and for legacy files parse and
  // validate) is cached per file version, so reopening Settings costs nothing.
  const verificationCache = new Map();
  function verifySnapshot(revisionPath, stat, manifest) {
    const key = `${revisionPath}|${stat.mtimeMs}|${stat.size}`;
    if (verificationCache.has(key)) return verificationCache.get(key);
    let result;
    try {
      if (manifest) {
        // Snapshots are validated when written; matching the recorded checksum proves the bytes are unchanged.
        const checksum = fileHash(fs.readFileSync(revisionPath));
        result = checksum === manifest.checksum ? { ok: true, checksum, summary: manifest.summary || null } : { ok: false, error: 'This recovery point no longer matches its recorded checksum.' };
      } else {
        const { bytes, validation } = parseFile(revisionPath);
        result = { ok: true, checksum: fileHash(bytes), summary: validation.summary };
      }
    } catch (error) {
      result = { ok: false, error: error.message };
    }
    if (verificationCache.size > 500) verificationCache.clear();
    verificationCache.set(key, result);
    return result;
  }

  // Lists recovery points newest first. Only the newest `verifyLimit` are fully
  // verified (the rest are verified on demand by restore/export), so the cost of
  // opening Settings does not grow with the size of the recovery folder.
  function listRevisions({ verifyLimit = Infinity } = {}) {
    if (!fs.existsSync(backupsPath)) return [];
    const entries = fs.readdirSync(backupsPath)
      .filter(name => name.endsWith('.json') && !name.endsWith('.manifest.json'))
      .map(name => {
        const revisionPath = path.join(backupsPath, name);
        let stat;
        try { stat = fs.statSync(revisionPath); } catch { return null; }
        const fallbackTimestamp = stat.mtime.toISOString();
        const manifestPath = `${revisionPath}.manifest.json`;
        let manifest = null;
        if (fs.existsSync(manifestPath)) {
          // A manifest that exists but can't be read, or carries no checksum, is a
          // damaged integrity record. It never downgrades to "legacy backup".
          try { manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')); } catch { manifest = null; }
          if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest) || typeof manifest.checksum !== 'string') {
            return { revisionId: name, timestamp: fallbackTimestamp, path: revisionPath, valid: false, error: 'This recovery point’s integrity record is damaged.' };
          }
        }
        return {
          revisionId: manifest?.revisionId || name,
          timestamp: typeof manifest?.timestamp === 'string' && Number.isFinite(Date.parse(manifest.timestamp)) ? manifest.timestamp : fallbackTimestamp,
          applicationVersion: manifest?.applicationVersion || 'legacy backup',
          schemaVersion: manifest?.schemaVersion || null,
          checksum: manifest?.checksum || null,
          // Only a checksum recorded when Chrono wrote the snapshot counts as verification.
          checksumVerified: Boolean(manifest?.checksum) && !manifest?.legacyUnverified,
          fileSize: stat.size,
          summary: manifest?.summary || null,
          reason: manifest?.reason || 'legacy backup',
          protected: Boolean(manifest?.protected),
          parentRevisionId: manifest?.parentRevisionId || null,
          path: revisionPath,
          valid: true,
          verified: false,
          _stat: stat,
          _manifest: manifest,
        };
      })
      .filter(Boolean)
      .sort((left, right) => right.timestamp.localeCompare(left.timestamp));
    let verifiedCount = 0;
    for (const entry of entries) {
      if (entry.valid && verifiedCount < verifyLimit) {
        verifiedCount++;
        const check = verifySnapshot(entry.path, entry._stat, entry._manifest);
        if (check.ok) Object.assign(entry, { checksum: check.checksum, summary: check.summary || entry.summary, verified: true });
        else Object.assign(entry, { valid: false, error: check.error });
      }
      delete entry._stat;
      delete entry._manifest;
    }
    return entries;
  }

  function pruneRevisions(now = Date.now()) {
    // Avoid listRevisions() here: it reads,
    // parses, validates, and hashes every full tracker snapshot, which makes
    // typing lag grow with the recovery folder. The small manifests are enough
    // to choose retention candidates; fully verify only a file we may delete.
    if (!fs.existsSync(backupsPath)) return [];
    const revisions = fs.readdirSync(backupsPath)
      .filter(name => name.endsWith('.json') && !name.endsWith('.manifest.json'))
      .map(name => {
        const revisionPath = path.join(backupsPath, name);
        let fallbackTimestamp;
        try { fallbackTimestamp = fs.statSync(revisionPath).mtime.toISOString(); }
        catch { return null; }
        const entry = {
          revisionId: name,
          timestamp: fallbackTimestamp,
          protected: true,
          checksum: null,
          path: revisionPath,
          hasManifest: false,
        };
        try {
          const manifest = JSON.parse(fs.readFileSync(`${revisionPath}.manifest.json`, 'utf8'));
          if (manifest && typeof manifest === 'object' && !Array.isArray(manifest)) {
            entry.revisionId = manifest.revisionId || name;
            entry.timestamp = typeof manifest.timestamp === 'string' && Number.isFinite(Date.parse(manifest.timestamp)) ? manifest.timestamp : fallbackTimestamp;
            entry.protected = Boolean(manifest.protected);
            entry.checksum = manifest.checksum || null;
            entry.hasManifest = true;
          }
        } catch { /* Unknown or damaged revisions are retained, never pruned. */ }
        return entry;
      })
      .filter(Boolean);
    const keep = retainedRevisionIds(revisions, now);
    const removed = [];
    for (const revision of revisions) {
      if (!revision.hasManifest || !revision.checksum || keep.has(revision.revisionId)) continue;
      const manifestPath = `${revision.path}.manifest.json`;
      if (!fs.existsSync(manifestPath)) continue;
      let manifest;
      try { manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')); } catch { continue; }
      if (manifest.protected || manifest.revisionId !== revision.revisionId || manifest.checksum !== revision.checksum) continue;
      let verify;
      try { verify = parseFile(revision.path); } catch { continue; }
      if (fileHash(verify.bytes) !== manifest.checksum) continue;
      fs.unlinkSync(revision.path);
      try { fs.unlinkSync(manifestPath); } catch { /* An orphan manifest is safe to leave behind. */ }
      removed.push(revision.revisionId);
      // Keep save latency bounded even when an old recovery folder has a large
    // backlog. Later pruning passes continue the verified cleanup incrementally.
      if (removed.length >= 1) break;
    }
    return removed;
  }

  function resolveRevision(revisionId) {
    const revision = listRevisions({ verifyLimit: 0 }).find(item => item.revisionId === revisionId);
    if (!revision || !revision.valid) throw new Error('That recovery revision is missing or invalid.');
    // Always a full check here: parse, validate, and match the recorded checksum.
    const parsed = parseFile(revision.path);
    if (revision.checksum && revision.checksum !== fileHash(parsed.bytes)) throw new Error('That recovery revision failed its checksum check.');
    revision.summary = parsed.validation.summary;
    revision.checksum = fileHash(parsed.bytes);
    revision.fileSize = parsed.bytes.length;
    return { revision, ...parsed };
  }

  function restore(revisionId) {
    const { revision, payload } = resolveRevision(revisionId);
    let previousSnapshot = null;
    if (fs.existsSync(filePath)) {
      try {
        previousSnapshot = createSnapshot({ reason: 'before-restore', protected: true });
      } catch {
        fs.mkdirSync(backupsPath, { recursive: true });
        const damagedCopy = path.join(backupsPath, `invalid-current-${safeTimestamp()}-${makeRevisionId()}.json`);
        const rawBytes = fs.readFileSync(filePath);
        writeDurable(damagedCopy, rawBytes);
      }
    }
    const committedPayload = withRevisionMetadata(payload, { parentRevisionId: revision.revisionId, appVersion, reason: `restore:${revision.revisionId}` });
    let result;
    try {
      result = atomicWriteVerified(filePath, committedPayload);
    } catch (error) {
      if (previousSnapshot) {
        try {
          const previous = parseFile(previousSnapshot.path);
          atomicWriteVerified(filePath, previous.payload);
        } catch { /* Preserve the pre-restore snapshot for manual recovery. */ }
      }
      throw error;
    }
    // The restore is committed at this point. A failed follow-up checkpoint is
    // reported as a warning, never as a failed restore.
    let warning = null;
    try { createSnapshot({ reason: `restored-${revision.revisionId}`, protected: true }); }
    catch (error) { warning = `The recovery point was restored, but a follow-up checkpoint could not be written (${error.message}).`; }
    return { ...result, payload: committedPayload, metadata: committedPayload._chrono, ...(warning ? { warning } : {}) };
  }

  function exportRevision(revisionId, destinationPath) {
    const { bytes } = resolveRevision(revisionId);
    atomicWriteVerified(destinationPath, JSON.parse(bytes.toString('utf8')));
    return destinationPath;
  }

  function setProtected(revisionId, isProtected) {
    const { revision } = resolveRevision(revisionId);
    const manifestPath = `${revision.path}.manifest.json`;
    let manifest;
    if (fs.existsSync(manifestPath)) manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    else manifest = {
      revisionId: makeRevisionId(),
      timestamp: revision.timestamp,
      applicationVersion: 'legacy backup',
      schemaVersion: null,
      checksum: revision.checksum,
      fileSize: revision.fileSize,
      summary: revision.summary,
      reason: 'legacy backup',
      source: path.basename(revision.path),
      // Recorded now, not when the file was written: it pins today's bytes but proves nothing about earlier ones.
      legacyUnverified: true,
    };
    manifest.protected = Boolean(isProtected);
    const temp = `${manifestPath}.tmp-${process.pid}-${crypto.randomUUID()}`;
    writeDurable(temp, Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`, 'utf8'));
    fs.renameSync(temp, manifestPath);
    return { ...manifest, path: revision.path };
  }

  return {
    filePath,
    backupsPath,
    load,
    save,
    createSnapshot,
    migrateFrom,
    listRevisions,
    pruneRevisions,
    resolveRevision,
    restore,
    exportRevision,
    setProtected,
  };
}

module.exports = { CURRENT_SCHEMA, SLOT_COUNT, validatePayload, summarize, comparePayloads, retainedRevisionIds, contentHash, fileHash, parseFile, atomicWriteVerified, createRepository };
