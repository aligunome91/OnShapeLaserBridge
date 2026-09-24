// Which lines or parts are picked, and what the line type buttons will change.

import { withItsGroup } from './groups.js';
import { renderAll } from './render.js';
import { lineKey, state } from './state.js';

/** Picks nothing. */
export function clearSelection() {
  state.selectedLines.clear();
  state.selectedParts.clear();
}

/**
 * How a click changes a selection.
 * With Shift held (`adding`): add the item, or take it back out if it was already picked.
 * Without Shift: pick only this item. Clicking the one item already picked lets go of it.
 */
export function toggleInSelection(selection, item, adding) {
  const wasSelected = selection.has(item);
  if (adding) {
    if (wasSelected) selection.delete(item);
    else selection.add(item);
    return;
  }
  const wasTheOnlyOne = wasSelected && selection.size === 1;
  selection.clear();
  if (!wasTheOnlyOne) selection.add(item);
}

/**
 * Picks a whole part (by its position in the parts list), as a click would. A part in a group
 * brings the rest of its group with it.
 */
export function selectPart(partNumber, adding) {
  state.selectedLines.clear();
  const members = withItsGroup(partNumber);
  const wasSelected = state.selectedParts.has(partNumber);
  if (adding) {
    for (const member of members) {
      if (wasSelected) state.selectedParts.delete(member);
      else state.selectedParts.add(member);
    }
  } else {
    const wasTheOnlyOne = wasSelected && state.selectedParts.size === members.length;
    state.selectedParts.clear();
    if (!wasTheOnlyOne) members.forEach((member) => state.selectedParts.add(member));
  }
  renderAll();
}

/** The parts that are picked. */
export const selectedEntries = () => [...state.selectedParts].map((partNumber) => state.entries[partNumber]);

/**
 * The lines that are picked, each as { entry, partNumber, path }: the part it is in, that part's
 * position in the list, and the line itself (a path; see process-part.js).
 */
export function selectedPaths() {
  const found = [];
  state.entries.forEach((entry, partNumber) => {
    for (const path of entry.part.paths) {
      if (state.selectedLines.has(lineKey(partNumber, path.id))) found.push({ entry, partNumber, path });
    }
  });
  return found;
}

/**
 * What the Vector cut / Vector engrave / Raster engrave buttons change: the picked lines, or
 * every line of the picked parts (except the inside edges of raster engravings).
 */
export function targetPaths() {
  if (state.selectedLines.size) return selectedPaths();
  const found = [];
  for (const partNumber of state.selectedParts) {
    for (const path of state.entries[partNumber].part.paths) {
      if (path.op !== 'hole') found.push({ entry: state.entries[partNumber], partNumber, path });
    }
  }
  return found;
}
