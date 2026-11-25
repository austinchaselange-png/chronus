// Which optional title-bar tools are switched on (audit F-14). Things talks to an
// unofficial Things Cloud client and MacroTrack reads a separate app, so neither is useful
// to most people: a new tracker starts with both off (Settings → General → Title bar turns
// them on). A tracker that existed before this setting keeps them on, as it had them.
// The focus timer is part of Chronus itself, so it starts on for every tracker; switched
// off, its button hides, except while a timer is running (so it can still be stopped).
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ChronoPanels = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const NAMES = ['things', 'macrotrack', 'focus'];
  const ON_FOR_EVERYONE = new Set(['focus']);

  // Fills preferences.optionalPanels the first time a tracker is opened by this version.
  function resolveDefaults(preferences, storedTrackerFound) {
    const current =
      preferences.optionalPanels && typeof preferences.optionalPanels === 'object' ? preferences.optionalPanels : null;
    const panels = {};
    for (const name of NAMES)
      panels[name] =
        typeof current?.[name] === 'boolean' ? current[name] : ON_FOR_EVERYONE.has(name) || Boolean(storedTrackerFound);
    preferences.optionalPanels = panels;
    return panels;
  }

  function enabled(preferences, name) {
    return preferences?.optionalPanels?.[name] === true;
  }

  // In the page: reads the live tracker's preferences (state is app.js's global).
  function isOn(name) {
    const prefs = typeof state !== 'undefined' && state ? state.preferences : null;
    return enabled(prefs, name);
  }

  // Hides a switched-off panel's button, menu entry and sidebar tile, and closes it if open.
  function apply(doc) {
    const body = doc?.body;
    if (!body) return;
    for (const [name, cls, toggle, open] of [
      ['things', 'things-off', 'toggle-things', 'things-open'],
      ['macrotrack', 'macro-off', 'toggle-macro', 'macro-open'],
      ['focus', 'focus-off', null, null],
    ]) {
      const on = isOn(name);
      if (!on && open && body.classList.contains(open)) doc.getElementById(toggle)?.click();
      body.classList.toggle(cls, !on);
    }
  }

  return { NAMES, resolveDefaults, enabled, isOn, apply };
});
