// Arranging whole parts on the bed: turning, nudging, removing, copying, and pasting.
// These all act on the picked parts.

import { placedSize } from '../write/build-job.js';
import { renderDownloadChecks } from './download-checks.js';
import { markChanged, markChangedAndRender } from './history.js';
import { entryFromCopy, copyChoices, nextFreeSpot, processEntry } from './parts.js';
import { renderPreview } from './preview.js';
import { renderAll } from './render.js';
import { clearSelection, selectedEntries } from './selection.js';
import { profile, state } from './state.js';

// Turns one part to an angle (degrees, clockwise) about its own center.
function turnTo(entry, degrees) {
  const sizeBefore = placedSize(entry.part, entry.rot);
  entry.rot = ((degrees % 360) + 360) % 360; // always between 0 and 360
  const sizeAfter = placedSize(entry.part, entry.rot);
  // Its box changes shape as it turns; shift it so the center stays put.
  entry.pos = [
    entry.pos[0] + (sizeBefore[0] - sizeAfter[0]) / 2,
    entry.pos[1] + (sizeBefore[1] - sizeAfter[1]) / 2,
  ];
  // Turning a part near an edge shouldn't push it off the bed.
  entry.pos = [
    Math.max(0, Math.min(entry.pos[0], profile.bed.w - sizeAfter[0])),
    Math.max(0, Math.min(entry.pos[1], profile.bed.h - sizeAfter[1])),
  ];
}

/**
 * Turns the picked parts to an angle.
 * @param {number} degrees clockwise
 * @param {boolean} [finished] false while the Turn slider is still being dragged: only the preview
 *   and download checks are redrawn, and no undo step is saved yet
 */
export function setAngle(degrees, finished = true) {
  if (!state.selectedParts.size || !Number.isFinite(degrees)) return;
  selectedEntries().forEach((entry) => turnTo(entry, degrees));
  markChanged(finished);
  if (finished) {
    renderAll();
  } else {
    renderPreview();
    renderDownloadChecks();
  }
}

/** Turns the picked parts by an amount: 90 is a quarter turn right, -90 left. */
export function turnSelected(degrees = 90) {
  if (!state.selectedParts.size) return;
  selectedEntries().forEach((entry) => turnTo(entry, entry.rot + degrees));
  markChangedAndRender();
}

/** Takes the picked parts off the bed. */
export function removeSelected() {
  if (!state.selectedParts.size) return;
  state.entries = state.entries.filter((entry, partNumber) => !state.selectedParts.has(partNumber));
  clearSelection();
  markChangedAndRender();
}

/** Moves the picked parts by a distance in mm (right and down are positive). */
export function nudgeSelected(dx, dy) {
  if (!state.selectedParts.size) return;
  selectedEntries().forEach((entry) => {
    entry.pos = [entry.pos[0] + dx, entry.pos[1] + dy];
  });
  markChangedAndRender();
}

/**
 * Copies the picked parts, with all their choices, ready to paste.
 * @returns {boolean} false if no parts were picked (so Ctrl+C can do its usual job instead)
 */
export function copySelected() {
  if (!state.selectedParts.size) return false;
  state.clipboard = selectedEntries().map(copyChoices);
  return true;
}

/**
 * Adds copies of the copied parts to the bed, named "bracket (2)", "bracket (3)", and so on.
 * Copies go to the next free spot so they never land on top of the original: stacked lines make
 * the laser pass twice, which is a fire risk.
 */
export function paste() {
  if (!state.clipboard.length) return;
  const added = [];
  for (const copy of state.clipboard) {
    const baseName = copy.name.replace(/ \(\d+\)$/, '');
    let number = 2;
    while (state.entries.some((entry) => entry.name === `${baseName} (${number})`)) number++;
    // Each copy gets its own layer switches, so hiding a layer in one doesn't hide it in the other.
    const layers = Object.fromEntries(
      Object.entries(copy.file.layers).map(([name, layer]) => [name, { ...layer }]),
    );
    const entry = {
      ...entryFromCopy(copy),
      name: `${baseName} (${number})`,
      file: { ...copy.file, layers },
      pos: [0, 0],
      open: false,
    };
    processEntry(entry);
    entry.pos = nextFreeSpot(placedSize(entry.part, entry.rot));
    state.entries.push(entry);
    added.push(state.entries.length - 1);
  }
  // Pick the new copies, so they can be dragged straight into place.
  state.selectedLines.clear();
  state.selectedParts = new Set(added);
  markChangedAndRender();
}
