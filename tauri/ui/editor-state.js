(function exposeEditorState(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ChronoEditorState = api;
})(typeof globalThis === 'object' ? globalThis : window, function createEditorStateApi() {
  const copyPoint = point => (point ? { row: Number(point.row), slot: Number(point.slot) } : null);

  function create() {
    return {
      mode: 'idle',
      activeCell: null,
      anchorCell: null,
      extentCell: null,
      hoverCell: null,
      pointerId: null,
      quickEntry: null,
      copiedRange: null,
      fillPreview: null,
      noteSession: null,
      contextMenu: null,
      dragSession: null,
      assignmentMode: 'actual',
      editHistory: null,
    };
  }

  function selectionBounds(state) {
    if (!state.anchorCell || !state.extentCell) return null;
    return { anchor: copyPoint(state.anchorCell), current: copyPoint(state.extentCell) };
  }

  function selectionKeys(state, days, slots = 48) {
    const bounds = selectionBounds(state);
    if (!bounds || !Array.isArray(days) || !days.length) return [];
    const firstRow = Math.min(bounds.anchor.row, bounds.current.row);
    const lastRow = Math.max(bounds.anchor.row, bounds.current.row);
    const firstSlot = Math.min(bounds.anchor.slot, bounds.current.slot);
    const lastSlot = Math.max(bounds.anchor.slot, bounds.current.slot);
    const keys = [];
    for (let row = firstRow; row <= lastRow; row++) {
      const day = days[row];
      if (!day?.date) continue;
      for (let slot = firstSlot; slot <= lastSlot && slot < slots; slot++) {
        if (slot >= 0) keys.push(`${day.date}|${slot}`);
      }
    }
    return keys;
  }

  function rangeFromKeys(keys, days) {
    const rowByDate = new Map((days || []).map((day, row) => [day.date, row]));
    // Accumulate bounds in one pass: spreading a multi-year selection into
    // Math.min/Math.max exceeds the engine's argument limit.
    let top = Infinity,
      bottom = -Infinity,
      left = Infinity,
      right = -Infinity;
    for (const key of keys || []) {
      const [date, rawSlot] = String(key).split('|');
      const row = rowByDate.get(date);
      const slot = Number(rawSlot);
      if (row === undefined || !Number.isInteger(slot) || slot < 0 || slot >= 48) continue;
      if (row < top) top = row;
      if (row > bottom) bottom = row;
      if (slot < left) left = slot;
      if (slot > right) right = slot;
    }
    if (top === Infinity) return null;
    return { anchor: { row: top, slot: left }, current: { row: bottom, slot: right } };
  }

  function reduce(state, action) {
    const next = { ...state };
    const point = copyPoint(action.point);
    switch (action.type) {
      case 'SELECT_CELL':
        next.anchorCell = point;
        next.extentCell = point;
        next.activeCell = point;
        next.mode = 'selected';
        next.pointerId = null;
        next.dragSession = null;
        break;
      case 'SET_RANGE':
        next.anchorCell = copyPoint(action.anchor);
        next.extentCell = copyPoint(action.extent);
        if (!next.anchorCell || !next.extentCell) {
          next.anchorCell = null;
          next.extentCell = null;
          if (!['quick-entry', 'filling', 'resizing-rail', 'editing-note', 'context-menu'].includes(next.mode))
            next.mode = 'idle';
        } else if (
          !['selecting', 'quick-entry', 'filling', 'resizing-rail', 'editing-note', 'context-menu'].includes(next.mode)
        ) {
          next.mode = 'selected';
        }
        if (next.anchorCell && next.extentCell) next.activeCell = copyPoint(next.extentCell);
        break;
      case 'SET_ACTIVE_CELL':
        next.activeCell = point;
        if (point && next.mode === 'idle') next.mode = 'selected';
        break;
      case 'BEGIN_SELECTION':
        if (!['idle', 'selected', 'selecting'].includes(state.mode)) return state;
        next.anchorCell = copyPoint(action.anchor);
        next.extentCell = copyPoint(action.extent || action.anchor);
        next.activeCell = copyPoint(action.extent || action.anchor);
        next.pointerId = action.pointerId ?? null;
        next.dragSession = action.dragSession || null;
        next.mode = 'selecting';
        break;
      case 'EXTEND_SELECTION':
        if (state.mode !== 'selecting') return state;
        next.extentCell = point;
        next.activeCell = point;
        break;
      case 'END_SELECTION':
        next.pointerId = null;
        next.dragSession = null;
        next.mode = next.anchorCell && next.extentCell ? 'selected' : 'idle';
        break;
      case 'CLEAR_SELECTION':
        next.anchorCell = null;
        next.extentCell = null;
        next.activeCell = null;
        next.pointerId = null;
        next.dragSession = null;
        next.fillPreview = null;
        if (!['editing-note', 'context-menu', 'resizing-rail'].includes(next.mode)) next.mode = 'idle';
        break;
      case 'SET_HOVER':
        next.hoverCell = action.cell || null;
        break;
      case 'BEGIN_QUICK_ENTRY':
        if (!next.activeCell || !['idle', 'selected'].includes(state.mode)) return state;
        next.quickEntry = action.value;
        next.mode = 'quick-entry';
        break;
      case 'UPDATE_QUICK_ENTRY':
        if (state.mode !== 'quick-entry') return state;
        next.quickEntry = action.value;
        break;
      case 'END_QUICK_ENTRY':
        next.quickEntry = null;
        if (next.mode === 'quick-entry') next.mode = next.anchorCell ? 'selected' : 'idle';
        break;
      case 'BEGIN_FILL':
        if (state.mode !== 'selected' || !next.anchorCell || !next.extentCell) return state;
        next.fillPreview = action.value;
        next.pointerId = action.pointerId ?? null;
        next.mode = 'filling';
        break;
      case 'UPDATE_FILL':
        if (state.mode !== 'filling' || !next.fillPreview) return state;
        next.fillPreview = action.value;
        break;
      case 'END_FILL':
        next.fillPreview = null;
        next.pointerId = null;
        if (next.mode === 'filling') next.mode = next.anchorCell ? 'selected' : 'idle';
        break;
      case 'BEGIN_RESIZE_RAIL':
        if (!['idle', 'selected'].includes(state.mode)) return state;
        next.pointerId = action.pointerId ?? null;
        next.mode = 'resizing-rail';
        break;
      case 'END_RESIZE_RAIL':
        next.pointerId = null;
        if (next.mode === 'resizing-rail') next.mode = next.anchorCell ? 'selected' : 'idle';
        break;
      case 'OPEN_NOTE':
        if (!next.anchorCell) return state;
        next.noteSession = action.value;
        next.mode = 'editing-note';
        break;
      case 'CLOSE_NOTE':
        next.noteSession = null;
        if (next.mode === 'editing-note') next.mode = next.anchorCell ? 'selected' : 'idle';
        break;
      case 'OPEN_CONTEXT_MENU':
        next.contextMenu = action.value;
        next.mode = 'context-menu';
        break;
      case 'CLOSE_CONTEXT_MENU':
        next.contextMenu = null;
        if (next.mode === 'context-menu') next.mode = next.anchorCell ? 'selected' : 'idle';
        break;
      case 'SET_CLIPBOARD':
        next.copiedRange = action.value;
        break;
      case 'SET_ASSIGNMENT_MODE':
        next.assignmentMode = action.value === 'planned' ? 'planned' : 'actual';
        break;
      case 'SET_HISTORY':
        next.editHistory = action.value;
        break;
      case 'CHANGE_VIEW':
        next.anchorCell = null;
        next.extentCell = null;
        next.activeCell = null;
        next.hoverCell = null;
        next.pointerId = null;
        next.quickEntry = null;
        next.fillPreview = null;
        next.noteSession = null;
        next.contextMenu = null;
        next.dragSession = null;
        next.mode = 'idle';
        break;
      default:
        return state;
    }
    return next;
  }

  function resolveKey(event, { mode = 'idle', hasSelection = false, textEditing = false } = {}) {
    const key = event.key;
    const modified = Boolean(event.ctrlKey || event.metaKey);
    const lower = key.toLowerCase();
    const altLetter = /^Key[A-Z]$/.test(event.code || '') ? event.code.slice(3).toLowerCase() : lower; // Option+letter produces symbols on macOS layouts.
    if (mode === 'quick-entry') {
      if (key === 'Escape') return { type: 'CANCEL_QUICK_ENTRY' };
      if (key === 'Enter') return { type: 'COMMIT_QUICK_ENTRY' };
      if (key === 'Tab') return { type: 'COMMIT_QUICK_ENTRY', move: event.shiftKey ? 'left' : 'right' };
      if (key === 'Backspace') return { type: 'QUICK_ENTRY_BACKSPACE' };
      if (key === 'ArrowDown' || key === 'ArrowUp')
        return { type: 'QUICK_ENTRY_MOVE', delta: key === 'ArrowDown' ? 1 : -1 };
      if (key.length === 1 && !modified && !event.altKey && /^[a-zA-Z0-9 +]$/.test(key))
        return { type: 'APPEND_QUICK_ENTRY', value: key };
      return null;
    }
    if (textEditing) return null;
    if (key === 'Escape') return { type: 'ESCAPE' };
    if (key === 'Tab' && hasSelection) return { type: 'MOVE_TAB', direction: event.shiftKey ? 'left' : 'right' };
    if (modified && lower === 'z') return { type: event.shiftKey ? 'REDO' : 'UNDO' };
    if (modified && lower === 'y') return { type: 'REDO' };
    if (modified && lower === 'c' && hasSelection) return { type: 'COPY' };
    if (modified && lower === 'v' && hasSelection) return { type: 'PASTE' };
    if (modified && lower === 'd' && hasSelection) return { type: 'FILL_DOWN' };
    if (modified && lower === 'r' && hasSelection) return { type: 'FILL_RIGHT' };
    if (event.altKey && altLetter === 's' && hasSelection) return { type: 'OPEN_SECONDARY' };
    if (event.altKey && altLetter === 'r' && hasSelection) return { type: 'REPEAT_ASSIGNMENT' };
    if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(key))
      return { type: 'MOVE_CURSOR', direction: key, extend: Boolean(event.shiftKey) };
    if ((key === 'Delete' || key === 'Backspace') && hasSelection) return { type: 'CLEAR_SELECTION' };
    if (event.altKey && altLetter === 'n' && hasSelection) return { type: 'OPEN_NOTE' };
    if (event.altKey && altLetter === 'w' && hasSelection) return { type: 'OPEN_WITH' };
    if (event.altKey && altLetter === 'm') return { type: 'OPEN_MOOD' };
    if (key.length === 1 && !modified && !event.altKey && /^[a-zA-Z0-9]$/.test(key) && hasSelection) {
      return { type: 'BEGIN_QUICK_ENTRY', value: key };
    }
    return null;
  }

  return { create, reduce, selectionBounds, selectionKeys, rangeFromKeys, resolveKey };
});
