// "Move shapes inside a part" (in Advanced): shifting single shapes within a part, for example to
// center a hole the drawing put in the wrong place. The moves are stored with the part (see
// `moves` in state.js), so the file itself is never changed and "Put shapes back" can undo them.

import { applyTransform } from '../shapes/geometry.js';
import { partTransform } from '../write/build-job.js';
import { markChangedAndRender } from './history.js';
import { processEntry } from './parts.js';
import { clearSelection, selectedEntries, selectedPaths } from './selection.js';
import { lineKey, state } from './state.js';

/**
 * Turns a distance on the bed into the same distance inside a part. They differ when the part is
 * turned (and the bed has y going down while drawings have y going up). This undoes the part's
 * transform for a direction.
 * @param {number[]} transform the part's transform (see partTransform)
 * @returns {number[]} [dx, dy] inside the part
 */
export function bedToPartDirection(transform, dx, dy) {
  const determinant = transform[0] * transform[3] - transform[1] * transform[2];
  return [
    (transform[3] * dx - transform[2] * dy) / determinant,
    (-transform[1] * dx + transform[0] * dy) / determinant,
  ];
}

// Works a part out again after its shapes moved. Its outline may have grown or shrunk, which would
// shift everything; this moves the part to keep the drawing's own 0, 0 point at the same spot on
// the bed, so nothing else seems to move.
function reprocessInPlace(entry) {
  const drawingOrigin = () => applyTransform(partTransform(entry.part, entry.pos, entry.rot), [0, 0]);
  const before = drawingOrigin();
  processEntry(entry);
  const after = drawingOrigin();
  entry.pos = [entry.pos[0] + before[0] - after[0], entry.pos[1] + before[1] - after[1]];
}

/** Moves the picked shapes by a distance on the bed, in mm (right and down are positive). */
export function moveShapes(dx, dy) {
  const lines = selectedPaths();
  if (!lines.length || (!dx && !dy)) return;
  // The pieces of the file that were moved, so they can be picked again afterward.
  const movedPieces = new Set();
  for (const entry of new Set(lines.map((line) => line.entry))) {
    const offset = bedToPartDirection(partTransform(entry.part, entry.pos, entry.rot), dx, dy);
    const partNumber = state.entries.indexOf(entry);
    for (const line of lines) {
      if (line.entry !== entry) continue;
      for (const id of line.path.primIds) {
        const earlier = entry.moves[id] || [0, 0];
        entry.moves[id] = [earlier[0] + offset[0], earlier[1] + offset[1]];
        movedPieces.add(`${partNumber}:${id}`);
      }
    }
    reprocessInPlace(entry);
  }
  // Working the part out again can renumber its lines, so find the moved shapes by the pieces
  // they are made of, and pick them again.
  state.selectedLines.clear();
  state.entries.forEach((entry, partNumber) => {
    for (const path of entry.part.paths) {
      if (path.primIds.some((id) => movedPieces.has(`${partNumber}:${id}`))) {
        state.selectedLines.add(lineKey(partNumber, path.id));
      }
    }
  });
  markChangedAndRender();
}

/** "Put shapes back": undoes the moves of the picked shapes, or of every shape in the picked parts. */
export function resetShapes() {
  const wholeParts = state.selectedParts.size > 0;
  const entries = wholeParts ? selectedEntries() : [...new Set(selectedPaths().map((line) => line.entry))];
  const pieceIds = wholeParts ? null : new Set(selectedPaths().flatMap((line) => line.path.primIds));
  for (const entry of entries) {
    for (const id of Object.keys(entry.moves)) {
      if (!pieceIds || pieceIds.has(id)) delete entry.moves[id];
    }
    reprocessInPlace(entry);
  }
  clearSelection();
  markChangedAndRender();
}
