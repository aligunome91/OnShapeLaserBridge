// Arranging whole parts on the bed: turning, mirroring, aligning, nudging, removing, copying, and pasting.
// These all act on the picked parts.

import { renderDownloadChecks } from './download-checks.js';
import { markChanged, markChangedAndRender } from './history.js';
import { boxOnBed, copyChoices, entryFromCopy, entrySize, nextFreeSpot, processEntry } from './parts.js';
import { renderPreview } from './preview.js';
import { renderAll } from './render.js';
import { clearSelection, selectedEntries } from './selection.js';
import { profile, state } from './state.js';

/**
 * Changes a part in a way that changes its size (`change` does that: turning, mirroring, new
 * words for a text part), keeping the part centered where it was and on the bed.
 */
export function changeAboutCenter(entry, change) {
  const sizeBefore = entrySize(entry);
  change();
  const sizeAfter = entrySize(entry);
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

// Always between 0 and 360.
const normalAngle = (degrees) => ((degrees % 360) + 360) % 360;

// Turns one part to an angle (degrees, clockwise) about its own center.
function turnTo(entry, degrees) {
  changeAboutCenter(entry, () => {
    entry.rot = normalAngle(degrees);
  });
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

/**
 * Mirrors the picked parts, each about its own center, as seen on the bed.
 * @param {string} direction 'x' flips left to right, 'y' flips top to bottom
 *
 * A part is stored as "flip first, then turn" (see placement in write/build-job.js). Flipping a
 * part that is already turned is the same as flipping it first and turning it the other way, so
 * the angle becomes 360 minus the angle. Flipping both ways is the same as a half turn, so two
 * different flips become no flip plus 180 degrees.
 */
export function mirrorSelected(direction) {
  if (!state.selectedParts.size) return;
  for (const entry of selectedEntries()) {
    changeAboutCenter(entry, () => {
      let angle = -entry.rot;
      let mirror;
      if (!entry.mirror)
        mirror = direction; // not mirrored yet
      else if (entry.mirror === direction)
        mirror = ''; // the same flip twice undoes it
      else {
        mirror = ''; // the other flip: together they make a half turn
        angle += 180;
      }
      entry.mirror = mirror;
      entry.rot = normalAngle(angle);
    });
  }
  markChangedAndRender();
}

/**
 * Lines the picked parts up with the first one picked, which stays still.
 * @param {string} edge 'left', 'center', 'right' (across), or 'top', 'middle', 'bottom' (up and down)
 */
export function alignSelected(edge) {
  const [anchor, ...others] = selectedEntries();
  if (!others.length) return;
  const target = boxOnBed(anchor);
  for (const entry of others) {
    const [width, height] = entrySize(entry);
    const [x, y] = entry.pos;
    entry.pos = {
      left: [target[0], y],
      center: [(target[0] + target[2]) / 2 - width / 2, y],
      right: [target[2] - width, y],
      top: [x, target[1]],
      middle: [x, (target[1] + target[3]) / 2 - height / 2],
      bottom: [x, target[3] - height],
    }[edge];
  }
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
    entry.pos = nextFreeSpot(entrySize(entry));
    state.entries.push(entry);
    added.push(state.entries.length - 1);
  }
  // Pick the new copies, so they can be dragged straight into place.
  state.selectedLines.clear();
  state.selectedParts = new Set(added);
  markChangedAndRender();
}
