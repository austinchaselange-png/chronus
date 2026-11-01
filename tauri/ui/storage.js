(function (root) {
  const key = 'time-tracker-state';
  const desktop = () => root.desktop;

  // The store generation the page last loaded. Saves carry it, so a save based on
  // data that Google Drive sync has since replaced is refused instead of undoing it.
  let generation = null;

  root.TimeTrackerStorage = {
    async load() {
      if (desktop()?.loadState) {
        const loaded = await desktop().loadState();
        generation = loaded.generation;
        return loaded.payload;
      }
      if (desktop()?.load) return desktop().load();
      return JSON.parse(localStorage.getItem(key) || 'null');
    },
    async loadInitial() {
      if (desktop()?.loadInitial) return desktop().loadInitial();
      const response = await fetch('data/initial-data.json');
      return response.json();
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
      if (desktop()?.save) return desktop().save(payload, Number.isInteger(own) ? { ...(metadata || {}), generation: own } : metadata);
      localStorage.setItem(key, JSON.stringify(payload));
      return { savedAt: new Date().toISOString() };
    },
    async export(payload) {
      if (desktop()?.export) return desktop().export(payload);
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const anchor = document.createElement('a');
      anchor.href = URL.createObjectURL(blob);
      anchor.download = `time-tracker-${new Date().toISOString().slice(0, 10)}.json`;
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
    async createRecoveryPoint(payload) {
      return desktop()?.createRecoveryPoint ? desktop().createRecoveryPoint(payload) : null;
    },
    async restoreRevision(revisionId) {
      if (!desktop()?.restoreRecoveryRevision) throw new Error('Recovery restore is available in the installed desktop app.');
      return desktop().restoreRecoveryRevision(revisionId);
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
    get mode() {
      return desktop()?.isDesktop ? 'desktop' : 'web';
    },
  };
})(window);
