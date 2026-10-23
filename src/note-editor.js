'use strict';

// Reopening a saved session note should continue editing at its end, not insert
// new text before the existing note. The textarea is created on demand by app.js.
document.addEventListener('focusin', event => {
  const input = event.target;
  if (!(input instanceof HTMLTextAreaElement) || input.id !== 'note-text') return;
  const end = input.value.length;
  input.setSelectionRange(end, end);
});
