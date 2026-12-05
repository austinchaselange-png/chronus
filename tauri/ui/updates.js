'use strict';

// In-app updates (1.2). Settings › About › Updates checks for a newer Chronus at the update
// address (a latest.json made by build-installer.ps1), once a day by itself if you leave that
// on. Every update must be signed with Chronus's update key, or it isn't installed. Installing
// saves first, then the installer replaces Chronus and starts it again.
(function () {
  const tauri = window.__TAURI__;
  const $ = (s, r = document) => r.querySelector(s);
  const esc = v =>
    String(v ?? '').replace(
      /[&<>"']/g,
      ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch],
    );
  const S = () => (typeof state !== 'undefined' && state?.preferences ? state : null);
  const KEY = 'chrono.update.lastCheck';
  const DAY_MS = 24 * 60 * 60 * 1000;
  let found = null,
    status = '',
    busy = false;
  // The update address belongs to this PC: as a synced preference, another PC (or anyone who
  // could write the synced tracker) chose where every PC looked (audit 2026-12-01 #2, D-08).
  const ENDPOINT_KEY = 'chrono.update.endpoint';
  const endpoint = () => {
    try {
      return localStorage.getItem(ENDPOINT_KEY) || null;
    } catch {
      return null;
    }
  };
  const setEndpoint = value => {
    try {
      if (value) localStorage.setItem(ENDPOINT_KEY, value);
      else localStorage.removeItem(ENDPOINT_KEY);
    } catch {}
  };
  const auto = () => S()?.preferences?.updateCheck !== false;

  async function check({ interactive = false } = {}) {
    if (!tauri || busy) return null;
    busy = true;
    status = 'Checking…';
    paint();
    try {
      found = await tauri.core.invoke('app_update_check', { endpoint: endpoint() });
      try {
        localStorage.setItem(KEY, String(Date.now()));
      } catch {}
      status = found.available ? `Chronus ${found.version} is available.` : `Chronus ${found.current} is the latest.`;
      if (found.available) toast(`Chronus ${found.version} is available. Settings › About › Updates.`);
      else if (interactive) toast('Chronus is up to date');
    } catch (error) {
      found = null;
      status = String(error?.message || error);
      if (interactive) toast(status);
    } finally {
      busy = false;
      paint();
    }
    return found;
  }

  async function install() {
    if (!tauri || busy || !found?.available) return;
    const ok =
      typeof showDialog !== 'function' ||
      (await showDialog({
        title: `Install Chronus ${found.version}?`,
        message:
          'Chronus saves, closes, installs the update and opens again. Your tracker and settings stay as they are.',
        actions: [
          { label: 'Not Now', value: 'cancel', role: 'cancel' },
          { label: 'Install and Restart', value: 'install', role: 'default' },
        ],
      })) === 'install';
    if (!ok) return;
    busy = true;
    status = 'Saving…';
    paint();
    try {
      if (typeof saveNow === 'function' && !(await saveNow('Saving before the update…')))
        throw new Error('Chronus couldn’t save, so the update wasn’t installed.');
      if (typeof pushBeforeQuit === 'function') await pushBeforeQuit(4000);
      status = 'Downloading the update…';
      paint();
      await tauri.core.invoke('app_update_install', { endpoint: endpoint() });
    } catch (error) {
      status = String(error?.message || error);
      toast(status);
    } finally {
      busy = false;
      paint();
    }
  }

  function cardHTML() {
    const button = found?.available
      ? '<button class="button primary" id="update-install">Install and Restart</button>'
      : `<button class="button" id="update-check" ${busy ? 'disabled' : ''}>Check Now</button>`;
    return `<div class="settings-group" id="updates-card"><h2>Updates</h2><div class="form-group">${settingsRow('Chronus updates', esc(status || 'Not checked yet.'), button)}${settingsRow('Check automatically', 'Once a day, and says when a newer version is ready. Nothing installs without you.', `<input class="switch" type="checkbox" id="update-auto" ${auto() ? 'checked' : ''}>`)}${settingsRow('Update address', 'Where Chronus looks for updates: the address of a latest.json. Leave empty for the default.', `<input type="url" id="update-endpoint" spellcheck="false" placeholder="Default (the chronus-releases repository)" value="${esc(endpoint() || '')}">`)}</div><p class="section-foot">Updates are signed: Chronus installs only an update signed with its own key, wherever it comes from.</p></div>`;
  }
  function paint() {
    const pane = document.querySelector('.settings-v2 [data-pane="about"]');
    if (!pane || typeof settingsRow !== 'function') return;
    if (pane.contains(document.activeElement) && document.activeElement.id === 'update-endpoint') return;
    const card = $('#updates-card', pane);
    if (card) card.outerHTML = cardHTML();
    else $('.settings-about', pane)?.insertAdjacentHTML('afterend', cardHTML());
  }

  document.addEventListener('click', event => {
    if (event.target.closest?.('#update-check')) check({ interactive: true });
    else if (event.target.closest?.('#update-install')) install();
  });
  document.addEventListener('change', event => {
    if (event.target.id === 'update-auto') setPreference('updateCheck', event.target.checked);
    else if (event.target.id === 'update-endpoint') {
      const value = event.target.value.trim();
      if (value && !value.startsWith('https://')) {
        toast('The update address must start with https://');
        return;
      }
      setEndpoint(value);
      found = null;
      status = '';
      paint();
    }
  });
  if (typeof onRendered === 'function') onRendered(paint);
  // Once a day by itself when switched on: a minute after start, then looked at every hour, so
  // a Chronus left in the tray for days still checks (audit 2026-12-01 #2, D-04).
  function due() {
    let last = 0;
    try {
      last = Number(localStorage.getItem(KEY)) || 0;
    } catch {}
    if (auto() && Date.now() - last > DAY_MS) check();
  }
  window.addEventListener('chrono:ready', () => {
    // An address set as a preference by 1.2.0 moves to this PC.
    const old = S()?.preferences?.updateEndpoint;
    if (old) {
      if (!endpoint()) setEndpoint(old);
      delete state.preferences.updateEndpoint;
      if (typeof save === 'function') save();
    }
    setTimeout(due, 60 * 1000);
  });
  setInterval(due, 60 * 60 * 1000);
  window.ChronoUpdates = { check, install };
})();
