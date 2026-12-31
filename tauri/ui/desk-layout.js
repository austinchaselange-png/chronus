'use strict';

(function () {
  const storageKey = 'chrono.desk-layout';
  const sidebarKey = 'chrono.signature-sidebar-compact';
  const choices = Object.freeze([
    Object.freeze(['23', '23 Signature Desk']),
    Object.freeze(['31', '31 Open Desk']),
  ]);
  const root = document.documentElement;
  let compact = false;
  try {
    root.dataset.deskLayout = localStorage.getItem(storageKey) === '31' ? '31' : '23';
    compact = localStorage.getItem(sidebarKey) === 'true';
  } catch {
    root.dataset.deskLayout = '23';
  }

  window.ChronoDesk = Object.freeze({
    choices,
    get layout() {
      return root.dataset.deskLayout;
    },
    get compactSidebar() {
      return compact;
    },
    setCompactSidebar(value) {
      compact = Boolean(value);
      try {
        localStorage.setItem(sidebarKey, String(compact));
      } catch {}
      const toggle = document.getElementById('compact-nav');
      if (toggle) toggle.checked = compact;
      window.dispatchEvent(new Event('chrono:signature-sidebar'));
    },
    set(layout) {
      if (!choices.some(([id]) => id === layout) || root.dataset.deskLayout === layout) return;
      const scrollers = ['app', 'tracker-scroll'].flatMap(id => {
        const el = document.getElementById(id);
        return el ? [{ el, top: el.scrollTop, left: el.scrollLeft }] : [];
      });
      root.dataset.deskLayout = layout;
      const select = document.getElementById('desk-layout');
      if (select) select.value = layout;
      try {
        localStorage.setItem(storageKey, layout);
      } catch {}
      window.dispatchEvent(new Event('chrono:desk-layout'));
      for (const { el, top, left } of scrollers) el.scrollTo(left, top);
    },
  });
})();
