(function (root) {
  const key = 'time-tracker-state';
  const desktop = () => root.desktop;

  // The store generation the page last loaded. Saves carry it, so a save based on
  // data that Google Drive sync has since replaced is refused instead of undoing it.
  let generation = null;
  // The page opens with recent days only (from this date on) and adds the older
  // ones a moment later; null once it holds the whole history.
  let historyFrom = null;

  root.TimeTrackerStorage = {
    async load() {
      if (desktop()?.loadState) {
        const loaded = await desktop().loadState();
        generation = loaded.generation;
        historyFrom = loaded.historyFrom || null;
        return loaded.payload;
      }
      if (desktop()?.load) return desktop().load();
      return JSON.parse(localStorage.getItem(key) || 'null');
    },
    // Like load(), but the page's generation only changes when the caller calls
    // adopt(), at the moment it actually replaces its state with this payload.
    // Until then, saves of the old state keep the old generation and are refused,
    // instead of being accepted on top of data the page has not shown yet.
    async loadDeferred() {
      if (desktop()?.loadState) {
        const loaded = await desktop().loadState();
        return {
          payload: loaded.payload,
          adopt: () => {
            generation = loaded.generation;
            historyFrom = loaded.historyFrom || null;
          },
        };
      }
      return { payload: await this.load(), adopt: () => {} };
    },
    async loadInitial() {
      if (desktop()?.loadInitial) return desktop().loadInitial();
      const response = await fetch('data/initial-data.json');
      return response.json();
    },
    // The date the page's days start from while its older history isn't loaded yet.
    historyFrom() {
      return historyFrom;
    },
    // The stored days before historyFrom(), or null when there is nothing to load
    // or the stored tracker has changed since the page loaded (a reload follows).
    async loadHistory() {
      if (!historyFrom || !desktop()?.loadHistory) return null;
      const before = historyFrom,
        own = generation;
      const loaded = await desktop().loadHistory(before);
      if (loaded.generation !== own || historyFrom !== before) return null;
      return { before, days: Array.isArray(loaded.days) ? loaded.days : [] };
    },
    // The page now holds every day (history merged, a backup imported, a version restored).
    markFullHistory() {
      historyFrom = null;
    },
    // The generation a snapshot was taken from. Callers capture it when they
    // copy the state, so a save that waits in a queue still carries its own.
    currentGeneration() {
      return generation;
    },
    // payload is the tracker object, or (from the edit autosave) its JSON text.
    async save(payload, metadata) {
      const own = metadata && Number.isInteger(metadata.generation) ? metadata.generation : generation;
      if (typeof payload === 'string') {
        const meta = Number.isInteger(own) ? { ...(metadata || {}), generation: own } : metadata;
        if (desktop()?.saveText) return desktop().saveText(payload, meta);
        payload = JSON.parse(payload);
      }
      if (desktop()?.save)
        return desktop().save(payload, Number.isInteger(own) ? { ...(metadata || {}), generation: own } : metadata);
      localStorage.setItem(key, JSON.stringify(payload));
      return { savedAt: new Date().toISOString() };
    },
    async export(payload) {
      if (desktop()?.export) return desktop().export(payload);
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const anchor = document.createElement('a');
      anchor.href = URL.createObjectURL(blob);
      const now = new Date();
      anchor.download = `time-tracker-${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}.json`;
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(anchor.href), 1000);
      return { canceled: false };
    },
    async import() {
      if (desktop()?.import) return desktop().import();
      return new Promise(resolve => {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = '.json,application/json';
        input.onchange = async () => {
          try {
            const file = input.files?.[0];
            if (!file) return resolve({ canceled: true });
            resolve({ canceled: false, payload: JSON.parse(await file.text()), filePath: file.name });
          } catch (error) {
            resolve({ canceled: false, error: String(error) });
          }
        };
        input.oncancel = () => resolve({ canceled: true });
        input.click();
      });
    },
    async listRevisions() {
      return desktop()?.listRecoveryRevisions ? desktop().listRecoveryRevisions() : [];
    },
    async keepUnsavedEdits(payload) {
      return desktop()?.keepUnsavedEdits ? desktop().keepUnsavedEdits(payload) : null;
    },
    // Whether the page has anything not on disk yet, and the open note's draft (audit
    // 2026-12-03, E-02). The browser build has neither: nothing ends it the way Windows does.
    async reportUnsaved(unsaved) {
      return desktop()?.reportUnsaved ? desktop().reportUnsaved(unsaved) : null;
    },
    async keepNoteDraft(draft) {
      return desktop()?.keepNoteDraft ? desktop().keepNoteDraft(draft) : null;
    },
    async loadNoteDraft() {
      return desktop()?.loadNoteDraft ? desktop().loadNoteDraft() : null;
    },
    async createRecoveryPoint(payload) {
      return desktop()?.createRecoveryPoint ? desktop().createRecoveryPoint(payload) : null;
    },
    async restoreRevision(revisionId) {
      if (!desktop()?.restoreRecoveryRevision)
        throw new Error('Recovery restore is available in the installed desktop app.');
      const restored = await desktop().restoreRecoveryRevision(revisionId);
      // A restore replaces the stored tracker and moves its generation on; the page
      // shows restored.payload, so later saves must carry the new generation.
      if (Number.isInteger(restored?.generation)) generation = restored.generation;
      historyFrom = null;
      return restored;
    },
    async protectRevision(revisionId, isProtected) {
      if (!desktop()?.protectRecoveryRevision) return null;
      return desktop().protectRecoveryRevision(revisionId, isProtected);
    },
    async exportRevision(revisionId) {
      if (!desktop()?.exportRecoveryRevision) return { canceled: true };
      return desktop().exportRecoveryRevision(revisionId);
    },
    async openRecoveryFolder() {
      if (!desktop()?.openRecoveryFolder) return false;
      return desktop().openRecoveryFolder();
    },
    async dataPath() {
      if (!desktop()?.getDataPath) return 'This browser stores data in local storage.';
      return desktop().getDataPath();
    },
    async version() {
      if (!desktop()?.getVersion) return '';
      return desktop().getVersion();
    },
    onPrepareClose(callback) {
      desktop()?.onPrepareClose?.(callback);
    },
    async completeClose(result) {
      if (desktop()?.completeClose) return desktop().completeClose(result);
      return false;
    },
    get drive() {
      return desktop()?.drive || null;
    },
    trace(message) {
      desktop()?.trace?.(message);
    },
    get mode() {
      return desktop()?.isDesktop ? 'desktop' : 'web';
    },
  };
})(window);
