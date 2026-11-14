// Retries a save that failed (for example because another program held the tracker file
// open). Without it the edit stayed in memory until the next edit or a normal Quit.
// Delays between attempts: about 2 s, 5 s, 15 s, then every 30 s while the edit is unsaved.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ChronoSaveRetry = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const DEFAULT_DELAYS = [2000, 5000, 15000, 30000];

  // retry(): runs the save again; it reports back through failed() / succeeded().
  // isPending(): true while an edit is still not on disk.
  // onFirstFailure(): called once per run of failures (the page shows a toast).
  function create({
    retry,
    isPending,
    onFirstFailure,
    delays = DEFAULT_DELAYS,
    setTimer = setTimeout,
    clearTimer = clearTimeout,
  }) {
    let attempt = 0,
      timer = null,
      failing = false;
    function succeeded() {
      if (timer !== null) clearTimer(timer);
      timer = null;
      attempt = 0;
      failing = false;
    }
    function failed() {
      if (!isPending()) {
        succeeded();
        return;
      }
      if (!failing) {
        failing = true;
        try {
          onFirstFailure?.();
        } catch {
          /* a notice must not stop the retry */
        }
      }
      if (timer !== null) clearTimer(timer);
      const delay = delays[Math.min(attempt, delays.length - 1)];
      attempt += 1;
      timer = setTimer(async () => {
        timer = null;
        if (!isPending()) {
          succeeded();
          return;
        }
        try {
          await retry();
        } catch {
          /* retry() reports its own outcome */
        }
      }, delay);
    }
    return {
      failed,
      succeeded,
      get attempts() {
        return attempt;
      },
      get failing() {
        return failing;
      },
      get scheduled() {
        return timer !== null;
      },
    };
  }
  return { create, DEFAULT_DELAYS };
});
