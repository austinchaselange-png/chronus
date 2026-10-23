'use strict';

(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.TimeTrackerLayout = api;
})(typeof window === 'undefined' ? globalThis : window, function () {
  const MIN_ZOOM = 20;
  const MAX_ZOOM = 150;
  const BASE_SIZE = 14;
  const SIZE_PER_ZOOM = 0.16;
  const PROFILES = Object.freeze({
    compact: Object.freeze({ cellAdjustment: -4, codeSize: 9 }),
    balanced: Object.freeze({ cellAdjustment: 0, codeSize: 11 }),
    glance: Object.freeze({ cellAdjustment: 2, codeSize: 12 }),
  });

  function profileValues(profile) {
    return PROFILES[profile] || PROFILES.balanced;
  }

  function clampZoom(value) {
    const zoom = Number(value);
    return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Number.isFinite(zoom) ? zoom : 62));
  }

  function cellSize(zoom, profile = 'balanced') {
    return BASE_SIZE + clampZoom(zoom) * SIZE_PER_ZOOM + profileValues(profile).cellAdjustment;
  }

  function zoomForFit(availableWidth, fixedWidth, profile = 'balanced', slotCount = 48) {
    const slots = Math.max(1, Number(slotCount) || 48);
    const targetCell = (Math.max(0, Number(availableWidth) || 0) - Math.max(0, Number(fixedWidth) || 0)) / slots;
    const value = (targetCell - BASE_SIZE - profileValues(profile).cellAdjustment) / SIZE_PER_ZOOM;
    return Math.round(Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, value)));
  }

  return { MIN_ZOOM, MAX_ZOOM, PROFILES, clampZoom, cellSize, zoomForFit };
});
