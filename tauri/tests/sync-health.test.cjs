'use strict';
// Sync health (1.2): what Settings › Sync and the sidebar say about the copy off this PC.
const test = require('node:test');
const assert = require('node:assert/strict');
const { summarize, ago, folderCovers, notices } = require('../ui/sync-health.js');

const now = Date.parse('2026-12-01T12:00:00Z');
const at = hoursAgo => new Date(now - hoursAgo * 3600 * 1000).toISOString();
const drive = (extra = {}) => ({ on: true, current: false, lastSyncAt: null, lastError: null, ...extra });
const folder = (extra = {}) => ({ folder: 'G:/My Drive/Chronus', current: false, lastSyncAt: null, ...extra });

test('nothing copies the tracker: said plainly', () => {
  const s = summarize({ hasTracker: true, drive: { on: false }, folder: { folder: null } }, false, now);
  assert.equal(s.level, 'off');
  assert.match(s.detail, /same disk/);
  // Folder sync needs its Beta switch as well as a folder.
  assert.equal(summarize({ hasTracker: true, drive: { on: false }, folder: folder() }, false, now).level, 'off');
});

test('a copy that matches this PC is ok, naming where it is', () => {
  const s = summarize(
    { hasTracker: true, drive: drive(), folder: folder({ current: true, lastSyncAt: at(0.1) }) },
    true,
    now,
  );
  assert.equal(s.level, 'ok');
  assert.equal(s.detail, 'Your latest changes are in the sync folder (checked 6 min ago).');
});

test('minutes behind after an edit is normal; a day behind is stale', () => {
  const behind = summarize({ hasTracker: true, drive: drive({ lastSyncAt: at(0.5) }), folder: {} }, false, now);
  assert.equal(behind.level, 'behind');
  // The 2026-11-30 case: Drive for desktop wasn't running, every push failed.
  const error = "The sync folder G:\\My Drive\\Chronus isn't available. Is Google Drive for desktop running?";
  const stale = summarize(
    { hasTracker: true, drive: { on: false }, folder: folder({ lastSyncAt: at(30), lastError: error }) },
    true,
    now,
  );
  assert.equal(stale.level, 'stale');
  assert.equal(stale.title, 'Recent changes are only on this PC');
  assert.match(stale.detail, /^Last copied off this PC 30 h ago\. Last error: The sync folder/);
  assert.equal(summarize({ hasTracker: true, drive: drive(), folder: {} }, false, now).level, 'stale', 'never synced');
  assert.match(
    summarize({ hasTracker: true, drive: drive({ conflict: true, lastSyncAt: at(2) }) }, false, now).detail,
    /paused/,
  );
});

test('ago', () => {
  assert.equal(ago(at(0), now), 'just now');
  assert.equal(ago(at(3), now), '3 h ago');
  assert.equal(ago(at(72), now), '3 days ago');
  assert.equal(ago('not a date', now), null);
});

test('it says since when changes have been only on this PC (D-02)', () => {
  const stale = summarize(
    { hasTracker: true, unsyncedSince: at(30), drive: { on: false }, folder: folder({ lastSyncAt: at(31) }) },
    true,
    now,
  );
  assert.equal(stale.level, 'stale');
  assert.match(stale.detail, /^Changes from 30 h ago are only on this PC\. Last copied off this PC 31 h ago\./);
  // Off over a weekend, then one change an hour ago: an hour behind, not two days.
  const fresh = summarize(
    { hasTracker: true, unsyncedSince: at(1), drive: { on: false }, folder: folder({ lastSyncAt: at(40) }) },
    true,
    now,
  );
  assert.equal(fresh.level, 'behind');
});

test('folder sync covers for a lost Drive sign-in only while it works (I-07)', () => {
  const ok = folder({ lastSyncAt: at(1), lastError: null });
  assert.equal(folderCovers(ok, true, now), true);
  assert.equal(folderCovers(ok, false, now), false, 'the Beta switch is off');
  assert.equal(folderCovers({ ...ok, lastError: 'not available' }, true, now), false);
  assert.equal(folderCovers({ ...ok, conflict: true }, true, now), false);
  assert.equal(folderCovers({ ...ok, lastSyncAt: at(30) }, true, now), false);
  assert.equal(folderCovers(folder(), true, now), false, 'never synced');
  assert.equal(folderCovers(null, true, now), false);
});

test('notices: nothing when all is well, the most urgent first otherwise', () => {
  assert.deepEqual(notices({ disk: { low: false, freeBytes: 9e9 }, sync: { level: 'ok' } }), []);
  const all = notices({
    save: 'The disk is full: free up some space.',
    recovery: 'Access is denied.',
    disk: { low: true, freeBytes: 1.5 * 1024 ** 3 },
    sync: { level: 'stale', title: 'Recent changes are only on this PC', detail: '' },
    calendar: { signedOut: true },
  });
  assert.deepEqual(
    all.map(n => n.id),
    ['save', 'disk', 'recovery', 'sync', 'calendar'],
  );
  assert.match(all[0].detail, /The disk is full/);
  assert.match(all[1].detail, /^1\.5 GB left/);
});
