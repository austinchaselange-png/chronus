'use strict';
// The page's store generation must follow the data it shows. A save with an
// older generation is refused by the backend (commands/store.rs, save_payload).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function loadStorage() {
  const backend = { generation: 3, payload: { days: [] }, saves: [] };
  const desktop = {
    loadState: async () => ({ payload: backend.payload, generation: backend.generation }),
    saveText: async (text, metadata) => {
      backend.saves.push(metadata);
      if (Number.isInteger(metadata?.generation) && metadata.generation !== backend.generation)
        return { cancelled: true, stale: true };
      return { savedAt: 'now' };
    },
    restoreRecoveryRevision: async () => {
      backend.generation += 1;
      return { payload: { days: ['restored'] }, generation: backend.generation };
    },
  };
  const window = { desktop };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../ui/storage.js'), 'utf8'), { window });
  return { Storage: window.TimeTrackerStorage, backend };
}

test('the first edit after a restore is saved, not refused as stale', async () => {
  const { Storage, backend } = loadStorage();
  await Storage.load();
  await Storage.restoreRevision('rev-1');
  const result = await Storage.save('{"days":[]}', {});
  assert.equal(result.cancelled, undefined);
  assert.equal(backend.saves.at(-1).generation, 4);
});

test('a deferred load keeps the old generation until the page adopts the data', async () => {
  const { Storage, backend } = loadStorage();
  await Storage.load();
  backend.generation = 4; // a Drive pull replaced the tracker
  const loaded = await Storage.loadDeferred();
  // An edit of the old state saved before the pulled data is shown is refused...
  assert.equal((await Storage.save('{"days":["old"]}', {})).stale, true);
  // ...and once adopted, saves go through.
  loaded.adopt();
  assert.equal((await Storage.save('{"days":[]}', {})).cancelled, undefined);
});
