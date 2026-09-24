// Undo and redo, and what happens after every change the user makes.
//
// After each change, a snapshot of everything the user can change is added to a list. Undo steps
// back through the list and Redo steps forward. The files themselves never change, so snapshots
// only point at them instead of copying them.

import { showTolerance } from './advanced.js';
import { byId } from './page-helpers.js';
import { copyChoices, entryFromCopy, processEntry } from './parts.js';
import { renderAll } from './render.js';
import { clearSelection } from './selection.js';
import { state } from './state.js';

const MAX_UNDO_STEPS = 100;

// `snapshots` is the list; `current` is the position of the snapshot matching the page right now.
const history = { snapshots: [], current: -1 };

function takeSnapshot() {
  return {
    tol: state.tolerance,
    entries: state.entries.map((entry) => ({
      ...copyChoices(entry),
      // Layers are switched on and off in the file object itself, so note which are on.
      layersOn: Object.fromEntries(
        Object.entries(entry.file.layers).map(([name, layer]) => [name, layer.on]),
      ),
    })),
  };
}

// True if nothing the user can see changed between two snapshots. The files are compared by
// identity (same file object) and left out of the text comparison, since they can be large.
function sameSnapshot(a, b) {
  const skipFiles = (key, value) => (key === 'file' ? undefined : value);
  return (
    a.entries.length === b.entries.length &&
    a.entries.every((entry, i) => entry.file === b.entries[i].file) &&
    JSON.stringify(a, skipFiles) === JSON.stringify(b, skipFiles)
  );
}

/** Adds the page as it is now to the undo list (unless nothing changed since the last step). */
export function saveUndoStep() {
  const snapshot = takeSnapshot();
  if (history.current >= 0 && sameSnapshot(snapshot, history.snapshots[history.current])) return;
  // Drop any steps that were undone (they can't be redone after a new change), and the oldest
  // steps once the list is full.
  history.snapshots = history.snapshots.slice(
    Math.max(0, history.current - (MAX_UNDO_STEPS - 2)),
    history.current + 1,
  );
  history.snapshots.push(snapshot);
  history.current = history.snapshots.length - 1;
  showUndoButtons();
}

// Puts the page back the way a snapshot says.
function restore(snapshot) {
  state.tolerance = snapshot.tol;
  showTolerance();
  state.entries = snapshot.entries.map((saved) => {
    for (const [name, on] of Object.entries(saved.layersOn)) saved.file.layers[name].on = on;
    const entry = entryFromCopy(saved);
    processEntry(entry);
    return entry;
  });
  clearSelection();
  resetConfirmations();
  renderAll();
  showUndoButtons();
}

export function undo() {
  if (history.current > 0) restore(history.snapshots[--history.current]);
}

export function redo() {
  if (history.current < history.snapshots.length - 1) restore(history.snapshots[++history.current]);
}

/** Grays out Undo when there is nothing to undo, and Redo when there is nothing to redo. */
export function showUndoButtons() {
  byId('undo').disabled = history.current <= 0;
  byId('redo').disabled = history.current >= history.snapshots.length - 1;
}

/**
 * Takes back the "I checked" ticks and hides the steps shown after a download: they were about
 * the layout before this change.
 */
export function resetConfirmations() {
  state.overlapConfirmed = false;
  state.offBedConfirmed = false;
  byId('howto').hidden = true;
}

/**
 * Call after every change the user makes.
 * @param {boolean} [finished] false while a slider is still being dragged, so each small step of
 *   the drag doesn't become its own undo step
 */
export function markChanged(finished = true) {
  resetConfirmations();
  if (finished) saveUndoStep();
}

/** markChanged, then redraw the whole page. The usual ending for anything the user does. */
export function markChangedAndRender() {
  markChanged();
  renderAll();
}
