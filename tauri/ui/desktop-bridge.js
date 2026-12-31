'use strict';

// window.desktop for Chronus 2 (Tauri). Same API as the Electron preload in
// Chrono 1.x, so the rest of the page is unchanged. Two things differ:
// - Tauri has no synchronous IPC, so the system clipboard text is kept in a
//   cache that a paste refreshes first (clipboardRefresh) and then reads;
// - the frameless window is dragged from the same regions 1.x marked with
//   -webkit-app-region, which WebView2 ignores.
(function () {
  const tauri = window.__TAURI__;
  if (!tauri) return;
  const { invoke } = tauri.core;
  const { listen } = tauri.event;
  const appWindow = tauri.window.getCurrentWindow();
  const isMac = /Mac/.test(navigator.platform || navigator.userAgent);

  // Electron rejected with Error objects; Tauri rejects with the Rust message.
  const call = (command, args, options) =>
    invoke(command, args, options).catch(error => {
      throw error instanceof Error
        ? error
        : new Error(typeof error === 'string' ? error : (error && error.message) || String(error));
    });

  // The system clipboard is read only when the person pastes, never on focus, keys or
  // clicks: whatever was copied elsewhere (a password, say) stays out of this page until
  // they paste it here (audit 2026-11-21, H-03). Every clipboard call also waits its turn
  // in one queue, so no two are ever in flight together (two at once corrupted the heap
  // and crashed Chronus, C-01), and a paste right after a copy reads what was just written.
  let clipboardText = '';
  let cellClipboard = null;
  let clipboardQueue = Promise.resolve();
  const queueClipboard = run => (clipboardQueue = clipboardQueue.then(run, run));
  // Pastes close together share one read. A copy starts a new count: a read that began
  // before it must not put the older clipboard text back over what was just copied.
  let pendingRead = null,
    writes = 0;
  const refreshClipboard = () => {
    if (pendingRead) return pendingRead;
    const read = queueClipboard(() => {
      const seen = writes;
      return invoke('clipboard_read')
        .then(text => {
          if (seen === writes) clipboardText = text || '';
        })
        .catch(() => {});
    }).finally(() => {
      if (pendingRead === read) pendingRead = null;
    });
    return (pendingRead = read);
  };

  window.desktop = {
    load: () => call('store_load'),
    loadState: () => call('store_load_state'),
    loadHistory: before => call('store_load_history', { before: String(before) }),
    loadInitial: () => call('store_load_initial'),
    save: (payload, metadata) => call('store_save', { payload, metadata: metadata || {} }),
    // The everyday save: the tracker already as JSON text, sent as bytes (no second
    // serialisation on the way to Rust). Metadata rides in a header, ASCII-escaped.
    saveText: (text, metadata) =>
      call('store_save_raw', new TextEncoder().encode(text), {
        headers: {
          'x-chrono-metadata': JSON.stringify(metadata || {}).replace(
            /[^\x20-\x7e]/g,
            c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'),
          ),
        },
      }),
    export: payload => call('file_export', { payload }),
    import: () => call('file_import'),
    clipboardReadText: () => clipboardText,
    // Reads the system clipboard into clipboardReadText's cache. Call it just before pasting.
    clipboardRefresh: () => refreshClipboard(),
    clipboardWriteText: value => {
      const text = (clipboardText = String(value ?? ''));
      writes += 1;
      pendingRead = null;
      queueClipboard(() => invoke('clipboard_write', { text }).catch(() => {}));
      return true;
    },
    clipboardWriteCells: value => {
      cellClipboard = value || null;
      return true;
    },
    clipboardReadCells: () => cellClipboard,
    listRecoveryRevisions: () => call('recovery_list'),
    createRecoveryPoint: payload => call('recovery_create', { payload: payload ?? null }),
    keepUnsavedEdits: payload => call('recovery_keep_unsaved', { payload }),
    // E-02: whether the page has anything not on disk yet, and the open note's draft.
    reportUnsaved: unsaved => call('page_unsaved', { unsaved: Boolean(unsaved) }),
    keepNoteDraft: draft => call('note_draft_keep', { draft: draft ?? null }),
    loadNoteDraft: () => call('note_draft_load'),
    restoreRecoveryRevision: revisionId => call('recovery_restore', { revisionId }),
    protectRecoveryRevision: (revisionId, isProtected) =>
      call('recovery_protect', { revisionId, isProtected: Boolean(isProtected) }),
    exportRecoveryRevision: revisionId => call('recovery_export_revision', { revisionId }),
    openRecoveryFolder: () => call('recovery_open_folder'),
    recoveryStats: () => call('recovery_stats'),
    recoveryCleanup: () => call('recovery_cleanup'),
    getDataPath: () => call('recovery_data_path'),
    getVersion: () => call('app_version'),
    appInfo: () => call('app_info'),
    openDataFolder: () => call('app_open_data_folder'),
    onPrepareClose: callback => {
      listen('app:prepare-close', event => callback(event?.payload ?? null));
    },
    completeClose: result => call('app_close_ready', { result: result ?? null }),
    isDesktop: true,
    platform: isMac ? 'darwin' : 'win32',
    setAppearance: value => call('app_set_appearance', { value: String(value) }),
    windowControl: action => {
      invoke('window_control', { action: String(action) }).catch(() => {});
    },
    onWindowState: callback => {
      listen('window:state', event => callback(event.payload));
    },
    drive: {
      status: () => call('drive_status'),
      setCredentials: value =>
        call('drive_set_credentials', {
          value: { clientId: String(value?.clientId ?? ''), clientSecret: String(value?.clientSecret ?? '') },
        }),
      setAutoSync: enabled => call('drive_set_auto', { enabled: Boolean(enabled) }),
      connect: () => call('drive_connect'),
      disconnect: () => call('drive_disconnect'),
      // merge: Settings › Beta › Merge changes from both sides (read when each sync starts).
      sync: options =>
        call('drive_sync', {
          options: {
            interactive: Boolean(options?.interactive),
            pushOnly: Boolean(options?.pushOnly),
            merge: Boolean(
              options?.merge ?? (typeof state !== 'undefined' && state?.preferences?.beta?.smartMerge === true),
            ),
          },
        }),
      openConflicts: () => call('drive_open_conflicts'),
      onStatus: callback => {
        listen('drive:status', event => callback(event.payload));
      },
      onApplied: callback => {
        listen('drive:applied', event => callback(event.payload));
      },
    },
  };

  document.documentElement.dataset.frame = isMac ? 'darwin' : 'custom';

  // Drag regions: the areas 1.x marked `-webkit-app-region: drag`, minus their controls.
  const DRAG = '.app-titlebar, .topbar, .side-top, .titlebar, .tracker-toolbar, .rail-title';
  const NO_DRAG =
    'button, input, select, textarea, label, a, .selection-summary, .window-controls, .menu-pop, [contenteditable]';
  document.addEventListener('mousedown', event => {
    if (event.button !== 0 || event.detail !== 1) return;
    const target = event.target;
    if (!(target instanceof Element) || !target.closest(DRAG) || target.closest(NO_DRAG)) return;
    appWindow.startDragging().catch(() => {});
  });

  // Links to the web open in the default browser, never inside the app.
  document.addEventListener(
    'click',
    event => {
      const link = event.target instanceof Element ? event.target.closest('a[href]') : null;
      if (!link || !/^https:\/\//i.test(link.getAttribute('href') || '')) return;
      event.preventDefault();
      invoke('open_external', { url: link.href }).catch(() => {});
    },
    true,
  );

  // Renderer errors go to startup.log, as 1.x did for console errors.
  const report = message => {
    invoke('renderer_log', { message: String(message) }).catch(() => {});
  };
  // A step the page reached, for startup.log (the session-end save, C-01).
  window.desktop.trace = message => invoke('renderer_log', { message: String(message), kind: 'trace' }).catch(() => {});
  window.addEventListener('error', event => report(event.message || event.error));
  window.addEventListener('unhandledrejection', event =>
    report((event.reason && (event.reason.stack || event.reason.message)) || event.reason),
  );
  for (const level of ['warn', 'error']) {
    const original = console[level].bind(console);
    console[level] = (...args) => {
      report(args.map(a => (a && a.stack) || (typeof a === 'object' ? JSON.stringify(a) : String(a))).join(' '));
      original(...args);
    };
  }

  // The window stays hidden until the page has loaded, like Electron's
  // ready-to-show. (Not requestAnimationFrame: a hidden window never paints.)
  const ready = () => setTimeout(() => invoke('app_ready').catch(() => {}), 0);
  if (document.readyState === 'complete') ready();
  else window.addEventListener('load', ready, { once: true });
})();
