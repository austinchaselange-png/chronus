'use strict';

// Title bar: File / Edit / View / Help menus and the three panel buttons. The
// menus only call functions the page already has (export, undo, switchView…);
// nothing here touches tracker data directly.
(function () {
  const $ = (selector, root = document) => root.querySelector(selector);
  const desktop = window.desktop || {};
  const isMac = document.documentElement.dataset.platform === 'darwin' || /Mac/.test(navigator.platform || '');
  // Page functions are top-level declarations in classic scripts, so they are
  // properties of window; looked up at click time, never captured. (Not eval:
  // the app's content security policy blocks it, which left these menus dead.)
  const call = (name, ...args) => {
    try {
      const fn = window[name];
      if (typeof fn === 'function') return fn(...args);
      console.error(`Menu action ${name} is missing`);
    } catch (error) {
      console.error(error);
    }
  };
  const appState = () => (typeof state !== 'undefined' && state && state.days ? state : null);
  const key = spec => (typeof shortcutLabel === 'function' ? shortcutLabel(spec) : spec);
  const page = () => document.body.dataset.page;
  // Every grid view draws the activities pane, so the button works on all three.
  const RAIL_PAGES = ['tracker', 'monthly', 'range'];
  const click = id => document.getElementById(id)?.click();
  const view = name => () => call('switchView', name);

  const checkIcon =
    '<svg class="mi-check" viewBox="0 0 14 14" aria-hidden="true"><path d="m3 7.4 2.6 2.6L11 4.4"/></svg>';
  const SEP = 'sep';
  const MENUS = {
    File: () => [
      { label: 'Export Backup…', run: () => call('exportBackup') },
      { label: 'Restore from Backup…', run: () => call('restoreBackup') },
      SEP,
      {
        label: 'Create Recovery Point',
        run: async () => {
          try {
            await Storage.createRecoveryPoint();
            call('toast', 'Protected recovery point created');
          } catch (error) {
            call('toast', 'Could not create a recovery point');
          }
        },
      },
      { label: 'Open Recovery Folder', run: () => desktop.openRecoveryFolder && desktop.openRecoveryFolder() },
      SEP,
      { label: 'Settings…', shortcut: 'Mod+,', run: () => call('openSettings') },
      SEP,
      { label: 'Hide to Tray', shortcut: 'Mod+M', run: () => desktop.windowControl && desktop.windowControl('tray') },
      { label: 'Close Window', shortcut: 'Alt+F4', run: () => desktop.windowControl && desktop.windowControl('close') },
      { label: 'Quit Chronus', shortcut: 'Mod+Q', run: () => desktop.windowControl && desktop.windowControl('quit') },
    ],
    Edit: () => {
      const hist = typeof editHistory !== 'undefined' ? editHistory : null;
      return [
        { label: 'Undo', shortcut: 'Mod+Z', disabled: !(hist && hist.undo.length), run: () => call('undoEdit') },
        {
          label: 'Redo',
          shortcut: isMac ? 'Shift+Mod+Z' : 'Mod+Y',
          disabled: !(hist && hist.redo.length),
          run: () => call('redoEdit'),
        },
        SEP,
        { label: 'Copy Cells', shortcut: 'Mod+C', run: () => call('copySelection') },
        // Reads the system clipboard first, like Ctrl+V (nothing reads it in the background).
        { label: 'Paste Cells', shortcut: 'Mod+V', run: () => call('pasteFromSystem') },
        SEP,
        {
          label: 'Go to Today',
          run: () => {
            if (RAIL_PAGES.includes(page())) call('scrollToToday', 'smooth');
            else view('tracker')();
          },
        },
      ];
    },
    View: () => {
      const s = appState();
      const compact = document.body.dataset.compactNav === 'true';
      const railOn = !s || s.preferences.showActivityRail !== false;
      const calOn = document.body.classList.contains('cal-open');
      const v = (label, name, n) => ({
        label,
        shortcut: n ? `Mod+${n}` : '',
        checked: page() === name,
        run: view(name),
      });
      const scale = delta => () => {
        const cur = Number(s?.preferences.textScale) || 100;
        call('setPreference', 'textScale', Math.max(80, Math.min(140, delta === 0 ? 100 : cur + delta)), {
          rerender: true,
        });
      };
      return [
        v('Timeline', 'tracker', 1),
        v('Month', 'monthly', 2),
        v('Range', 'range', 3),
        v('Upcoming', 'events', 4),
        v('Overview', 'dashboard', 5),
        v('Insights', 'analysis', 6),
        v('Notes', 'notes', 7),
        v('Weekly Review', 'review', 8),
        SEP,
        { label: 'Layout', submenu: true },
        {
          label: 'Sidebar',
          shortcut: 'Mod+\\',
          checked: !compact && window.ChronoDesk.layout === '23',
          disabled: window.ChronoDesk.layout === '31',
          run: () => click('sidebar-toggle'),
        },
        {
          label: 'Activities',
          checked:
            railOn &&
            RAIL_PAGES.includes(page()) &&
            !(
              document.body.dataset.railMode !== 'separate' &&
              ['cal-open', 'things-open', 'macro-open'].some(c => document.body.classList.contains(c))
            ),
          disabled: !RAIL_PAGES.includes(page()),
          run: () => click('toggle-activities'),
        },
        { label: 'Calendar', shortcut: 'Ctrl+Alt+C', checked: calOn, run: () => click('toggle-calendar') },
        ...(window.ChronoPanels?.isOn('things')
          ? [
              {
                label: 'Things',
                shortcut: 'Ctrl+Alt+T',
                checked: document.body.classList.contains('things-open'),
                run: () => click('toggle-things'),
              },
            ]
          : []),
        ...(window.ChronoPanels?.isOn('macrotrack')
          ? [
              {
                label: 'MacroTrack',
                shortcut: 'Ctrl+Alt+M',
                checked: document.body.classList.contains('macro-open'),
                run: () => click('toggle-macro'),
              },
            ]
          : []),
        SEP,
        { label: 'Larger Text', shortcut: 'Mod+=', run: scale(10) },
        { label: 'Smaller Text', shortcut: 'Mod+-', run: scale(-10) },
        { label: 'Actual Size', shortcut: 'Mod+0', run: scale(0) },
        SEP,
        {
          label: 'Full Screen',
          shortcut: 'F11',
          checked: !!window.chronoWindowState?.fullscreen,
          disabled: !desktop.windowControl,
          run: () => desktop.windowControl('fullscreen'),
        },
        {
          label: 'Keep on Top',
          shortcut: 'Ctrl+Alt+P',
          checked: !!window.chronoWindowState?.onTop,
          disabled: !desktop.windowControl,
          run: () => desktop.windowControl('on-top'),
        },
        { label: 'Maximize / Restore', run: () => desktop.windowControl && desktop.windowControl('zoom') },
      ];
    },
    Help: () => [
      { label: 'Keyboard Shortcuts', shortcut: '?', run: () => call('showShortcuts') },
      { label: 'Google Drive Sync Settings', run: () => call('openSettings', 'sync') },
      SEP,
      {
        label: 'About Chronus',
        run: async () => {
          let version = '';
          try {
            version = await desktop.getVersion();
          } catch {}
          call('showDialog', {
            title: 'Chronus',
            message: version ? `Version ${version}` : 'Chronus',
            detail:
              'A private time tracker: half-hour cells, notes, moods and recovery points, kept on this computer and synced to your own Google Drive.',
          });
        },
      },
    ],
  };

  const bar = $('#menubar');
  bar.innerHTML = Object.keys(MENUS)
    .map(
      name =>
        `<button type="button" class="menu-btn" data-menu="${name}" ${name === 'View' ? 'data-desk-menu' : ''} aria-haspopup="menu" aria-expanded="false">${name}</button>`,
    )
    .join('');
  let pop = null,
    openName = null,
    entries = [],
    layoutOpen = false,
    viewFocus = null;

  function close(restoreFocus = true) {
    pop?.remove();
    pop = null;
    if (openName) {
      const b = bar.querySelector(`[data-menu="${openName}"]`);
      b?.classList.remove('open');
      b?.setAttribute('aria-expanded', 'false');
    }
    openName = null;
    layoutOpen = false;
    if (restoreFocus && viewFocus?.el.isConnected) {
      const { el, start, end, direction } = viewFocus;
      el.focus({ preventScroll: true });
      if (start != null) el.setSelectionRange(start, end, direction);
    }
    viewFocus = null;
  }
  function open(name) {
    if (openName === name) return;
    close();
    const btn = bar.querySelector(`[data-menu="${name}"]`);
    if (name === 'View') {
      const el = document.activeElement;
      viewFocus = { el, start: el.selectionStart, end: el.selectionEnd, direction: el.selectionDirection };
    }
    openName = name;
    btn.classList.add('open');
    btn.setAttribute('aria-expanded', 'true');
    pop = document.createElement('div');
    pop.className = 'menu-pop';
    pop.setAttribute('role', 'menu');
    if (name === 'View') pop.dataset.deskMenu = '';
    drawMenu();
    document.body.appendChild(pop);
    const r = btn.getBoundingClientRect();
    pop.style.left = `${Math.max(6, Math.min(r.left, innerWidth - pop.offsetWidth - 6))}px`;
    pop.style.top = `${r.bottom + 4}px`;
    if (viewFocus?.el === btn) step(1);
  }
  function drawMenu() {
    entries = layoutOpen
      ? [
          { label: 'Back to View', back: true },
          SEP,
          ...window.ChronoDesk.choices.map(([id, label]) => ({
            label,
            desk: id,
            checked: window.ChronoDesk.layout === id,
          })),
        ]
      : MENUS[openName]();
    pop.setAttribute('aria-label', layoutOpen ? 'Layout' : openName);
    pop.innerHTML = entries
      .map((item, i) =>
        item === SEP
          ? '<div class="menu-sep" role="separator"></div>'
          : `<button type="button" ${item.desk ? `role="menuitemradio" aria-checked="${item.checked}" data-desk-choice="${item.desk}"` : 'role="menuitem"'} ${item.submenu ? 'aria-haspopup="menu" data-layout-submenu' : ''} class="menu-item${item.checked ? ' checked' : ''}" data-i="${i}" ${item.disabled ? 'disabled' : ''}>${checkIcon}<span>${item.label}</span>${item.shortcut ? `<kbd>${key(item.shortcut)}</kbd>` : item.submenu ? '<span aria-hidden="true">›</span>' : '<span></span>'}</button>`,
      )
      .join('');
  }
  function showLayout(show) {
    layoutOpen = show;
    drawMenu();
    const item = pop.querySelector(show ? '[aria-checked="true"]' : '[data-layout-submenu]');
    item?.classList.add('active');
    item?.focus({ preventScroll: true });
  }
  const items = () => [...(pop?.querySelectorAll('.menu-item:not(:disabled)') || [])];
  function step(delta) {
    const list = items();
    if (!list.length) return;
    const at = list.findIndex(el => el.classList.contains('active'));
    list.forEach(el => el.classList.remove('active'));
    const next = list[at < 0 ? (delta > 0 ? 0 : list.length - 1) : (at + delta + list.length) % list.length];
    next.classList.add('active');
    next.focus({ preventScroll: true });
    next.scrollIntoView({ block: 'nearest' });
  }

  bar.addEventListener('click', event => {
    const btn = event.target.closest('.menu-btn');
    if (!btn) return;
    openName === btn.dataset.menu ? close() : open(btn.dataset.menu);
  });
  bar.addEventListener('mouseover', event => {
    const btn = event.target.closest('.menu-btn');
    if (btn && openName && openName !== btn.dataset.menu) open(btn.dataset.menu);
  });
  // Keep the text selection intact while using the View menu from an editor.
  document.addEventListener('mousedown', event => {
    if (event.target.closest('[data-desk-menu]')) event.preventDefault();
  });
  document.addEventListener(
    'click',
    event => {
      if (!pop) return;
      const item = event.target.closest('.menu-item');
      if (item && pop.contains(item)) {
        if (item.disabled) return;
        const entry = entries[Number(item.dataset.i)];
        if (entry.submenu || entry.back) {
          showLayout(Boolean(entry.submenu));
          return;
        }
        if (entry.desk) window.ChronoDesk.set(entry.desk);
        close();
        entry?.run?.();
      } else if (!event.target.closest('.menubar')) close(false);
    },
    true,
  );
  // Ctrl+Q quits (saving first); closing the window only hides Chronus to the tray.
  document.addEventListener('keydown', event => {
    const mod = isMac ? event.metaKey : event.ctrlKey;
    // Not while typing: a stray Ctrl+Q in a note or a name field shouldn't end the app.
    const typing = event.target?.closest?.('input, textarea, select, [contenteditable="true"]');
    if (
      mod &&
      !typing &&
      !event.repeat &&
      !event.altKey &&
      !event.shiftKey &&
      event.key.toLowerCase() === 'q' &&
      desktop.windowControl
    ) {
      event.preventDefault();
      desktop.windowControl('quit');
    }
    // Ctrl+M hides Chronus to the tray: it keeps running in the background, so reminders,
    // sync and `Chrono.exe --log` from a ChatGPT dot still work. The tray icon brings it back.
    // Works while typing too: nothing is lost, and a note being typed stays open.
    if (
      mod &&
      !event.repeat &&
      !event.altKey &&
      !event.shiftKey &&
      (event.code === 'KeyM' || event.key.toLowerCase() === 'm') &&
      desktop.windowControl
    ) {
      event.preventDefault();
      desktop.windowControl('tray');
    }
  });
  // Window keys: F11 full screen, Ctrl+Alt+P keep on top, Ctrl+= / Ctrl+- / Ctrl+0 text size.
  document.addEventListener('keydown', event => {
    if (event.repeat && event.key === 'F11') {
      event.preventDefault();
      return;
    }
    const mod = isMac ? event.metaKey : event.ctrlKey;
    if (event.key === 'F11' && !mod && !event.altKey && !event.shiftKey) {
      event.preventDefault();
      if (desktop.windowControl) desktop.windowControl('fullscreen');
      return;
    }
    if (mod && event.altKey && !event.shiftKey && (event.code === 'KeyP' || event.key.toLowerCase() === 'p')) {
      event.preventDefault();
      if (desktop.windowControl) desktop.windowControl('on-top');
      return;
    }
    const sizeKey =
      { Equal: 1, NumpadAdd: 1, Minus: -1, NumpadSubtract: -1, Digit0: 0, Numpad0: 0 }[event.code] ??
      { '=': 1, '+': 1, '-': -1, _: -1, 0: 0 }[event.key];
    if (mod && !event.altKey && sizeKey !== undefined) {
      event.preventDefault();
      if (event.repeat && sizeKey === 0) return;
      const s = appState();
      if (!s) return;
      const cur = Number(s.preferences.textScale) || 100;
      const next = sizeKey === 0 ? 100 : Math.max(80, Math.min(140, cur + sizeKey * 10));
      if (next !== cur) {
        call('setPreference', 'textScale', next, { rerender: true });
        call('toast', `Text size ${next}%`);
      }
    }
  });
  document.addEventListener(
    'keydown',
    event => {
      if (!pop) {
        // Alt+F / E / V / H open the menus, as in other Windows apps.
        if (event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
          const name = { f: 'File', e: 'Edit', v: 'View', h: 'Help' }[event.key.toLowerCase()];
          if (name) {
            event.preventDefault();
            open(name);
            step(1);
          }
        }
        return;
      }
      const names = Object.keys(MENUS);
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        if (layoutOpen) showLayout(false);
        else close();
      } else if (event.key === 'ArrowDown') {
        event.preventDefault();
        step(1);
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        step(-1);
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        if (pop.querySelector('[data-layout-submenu].active')) showLayout(true);
        else if (!layoutOpen) {
          open(names[(names.indexOf(openName) + 1) % names.length]);
          step(1);
        }
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault();
        if (layoutOpen) showLayout(false);
        else {
          open(names[(names.indexOf(openName) + names.length - 1) % names.length]);
          step(1);
        }
      } else if (event.key === 'Enter' || event.key === ' ') {
        const el = pop.querySelector('.menu-item.active');
        if (el) {
          event.preventDefault();
          el.click();
        }
      }
    },
    true,
  );
  window.addEventListener('blur', () => close(false));

  /* ---- panel buttons ---- */
  // One setting decides whether the activities pane shows, whether or not the
  // calendar is open. Showing or hiding it only flips a body attribute (the CSS
  // does the rest), so it is instant and never redraws the grid.
  // In panel mode (the default) Activities shares the right-hand panel with the
  // Calendar, Things and MacroTrack: only one shows at a time.
  const panelMode = () => document.body.dataset.railMode !== 'separate';
  const otherPanelOpen = () => ['cal-open', 'things-open', 'macro-open'].some(c => document.body.classList.contains(c));
  function toggleActivities() {
    const s = appState();
    if (!s || !RAIL_PAGES.includes(page())) return;
    // No room beside the timeline: the button floats the pane over it instead.
    if (squeezed()) {
      setPeek(document.body.dataset.railPeek !== 'true');
      return;
    }
    const shown = s.preferences.showActivityRail !== false && !(panelMode() && otherPanelOpen());
    s.preferences.showActivityRail = !shown;
    // Opening it in the shared panel closes whichever panel is there.
    if (!shown && panelMode()) window.dispatchEvent(new CustomEvent('chrono:side-panel', { detail: 'activities' }));
    document.body.dataset.activityRail = s.preferences.showActivityRail ? 'visible' : 'hidden';
    syncButtons();
    call('save');
  }
  document.addEventListener('click', event => {
    if (event.target.closest('#toggle-activities, [data-rail-close]')) toggleActivities();
  });
  function syncButtons() {
    const s = appState();
    const btn = $('#toggle-activities');
    if (!btn) return;
    const usable = RAIL_PAGES.includes(page());
    const on = squeezed()
      ? document.body.dataset.railPeek === 'true'
      : (!s || s.preferences.showActivityRail !== false) && !(panelMode() && otherPanelOpen());
    btn.disabled = !usable;
    btn.setAttribute('aria-pressed', String(usable && on));
    btn.title = usable ? (on ? 'Hide Activities' : 'Show Activities') : 'Activities (Timeline, Month and Range)';
    const cal = $('#toggle-calendar');
    if (cal) cal.setAttribute('aria-pressed', String(document.body.classList.contains('cal-open')));
    const th = $('#toggle-things');
    if (th) th.setAttribute('aria-pressed', String(document.body.classList.contains('things-open')));
    const mt = $('#toggle-macro');
    if (mt) mt.setAttribute('aria-pressed', String(document.body.classList.contains('macro-open')));
  }
  new MutationObserver(syncButtons).observe(document.body, {
    attributes: true,
    attributeFilter: [
      'data-page',
      'class',
      'data-compact-nav',
      'data-activity-rail',
      'data-rail-squeezed',
      'data-rail-peek',
      'data-rail-mode',
    ],
  });

  /* ---- room for the timeline ----
     When the window (or the calendar) leaves the timeline too little room beside
     the activities pane, the pane folds away by itself; the setting is left
     alone, so it comes back as soon as there is room again. Meanwhile the
     Activities button opens it as a floating panel over the grid. */
  const FOLD_BELOW = 480,
    UNFOLD_AT = 540;
  const squeezed = () => document.body.dataset.railSqueezed === 'true';
  function setPeek(on) {
    if (on) document.body.dataset.railPeek = 'true';
    else delete document.body.dataset.railPeek;
  }
  function checkRoom() {
    const main = $('.main-col');
    if (!main) return;
    const rail = parseFloat(getComputedStyle(document.body).getPropertyValue('--chrono-rail-width')) || 240;
    // In panel mode the pane sits outside the sheet, so the sheet is already narrower while it shows.
    const inPanel = panelMode() && !otherPanelOpen() && document.body.dataset.activityRail !== 'hidden';
    const free = main.clientWidth - (inPanel && !squeezed() ? 0 : rail);
    const next = squeezed() ? free < UNFOLD_AT : free < FOLD_BELOW;
    if (next === squeezed()) return;
    if (next) document.body.dataset.railSqueezed = 'true';
    else {
      delete document.body.dataset.railSqueezed;
      setPeek(false);
    }
    syncButtons();
  }
  if ('ResizeObserver' in window && $('.main-col'))
    new ResizeObserver(() => requestAnimationFrame(checkRoom)).observe($('.main-col'));
  new MutationObserver(() => requestAnimationFrame(checkRoom)).observe(document.body, {
    attributes: true,
    attributeFilter: ['style'],
  });
  document.addEventListener(
    'keydown',
    event => {
      if (
        event.key === 'Escape' &&
        document.body.dataset.railPeek === 'true' &&
        event.target.closest?.('.activity-rail')
      ) {
        setPeek(false);
        event.stopPropagation();
      }
    },
    true,
  );
  checkRoom();
  syncButtons();
})();
