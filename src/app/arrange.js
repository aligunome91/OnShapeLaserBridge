// Arranging whole parts on the bed: turning, mirroring, lining up, spacing out, grouping, nudging,
// removing, copying, and pasting. These all act on the picked parts. A group (see groups.js) is
// turned, mirrored, lined up, and spaced out as one piece.

import { applyTransform } from '../shapes/geometry.js';
import { renderDownloadChecks } from './download-checks.js';
import { newGroupNumber, pickedUnits, tidyGroups, unitBox } from './groups.js';
import { markChanged, markChangedAndRender } from './history.js';
import {
  boxOnBed,
  copyChoices,
  entryFromCopy,
  entrySize,
  entryTransform,
  nextFreeSpot,
  processEntry,
} from './parts.js';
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

// A spot in a part's own drawing (the middle of its box), used to keep track of where the part
// is while a group is turned or mirrored around it.
const middleOfDrawing = (entry) => [
  (entry.part.bbox[0] + entry.part.bbox[2]) / 2,
  (entry.part.bbox[1] + entry.part.bbox[3]) / 2,
];

/**
 * Turns or mirrors a unit (a group, or one part) as one piece, about the middle of its box.
 * @param {number[]} unit part numbers
 * @param {function} changePart turns or mirrors one part about its own middle (changes rot and mirror)
 * @param {function} movePoint where a spot on the bed goes when the whole unit turns or mirrors,
 *   given the spot and the middle of the unit
 */
function changeUnit(unit, changePart, movePoint) {
  const entries = unit.map((partNumber) => state.entries[partNumber]);
  if (entries.length === 1) {
    changeAboutCenter(entries[0], () => changePart(entries[0]));
    return;
  }
  const box = unitBox(unit);
  const middle = [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2];
  for (const entry of entries) {
    const spot = middleOfDrawing(entry);
    const goesTo = movePoint(applyTransform(entryTransform(entry), spot), middle);
    changePart(entry);
    // Slide the part so that spot lands where it should.
    const landed = applyTransform(entryTransform(entry), spot);
    entry.pos = [entry.pos[0] + goesTo[0] - landed[0], entry.pos[1] + goesTo[1] - landed[1]];
  }
  keepOnBed(unit);
}

// Slides a unit back onto the bed if part of it went past the edge (the left and top edges win
// if it is too big to fit).
function keepOnBed(unit) {
  const box = unitBox(unit);
  const shift = (low, high, size) => (low < 0 ? -low : high > size ? Math.max(size - high, -low) : 0);
  moveUnit(unit, shift(box[0], box[2], profile.bed.w), shift(box[1], box[3], profile.bed.h));
}

/** Moves every part of a unit by the same distance, in mm. */
function moveUnit(unit, dx, dy) {
  for (const partNumber of unit) {
    const entry = state.entries[partNumber];
    entry.pos = [entry.pos[0] + dx, entry.pos[1] + dy];
  }
}

// Turns a unit by an angle (degrees, clockwise) about its middle.
function turnUnit(unit, degrees) {
  const radians = (degrees * Math.PI) / 180;
  const [cos, sin] = [Math.cos(radians), Math.sin(radians)];
  changeUnit(
    unit,
    (entry) => {
      entry.rot = normalAngle(entry.rot + degrees);
    },
    // Y points down on the bed, so this turns clockwise as seen on screen, like entry.rot.
    ([x, y], [cx, cy]) => [cx + (x - cx) * cos - (y - cy) * sin, cy + (x - cx) * sin + (y - cy) * cos],
  );
}

/**
 * Turns the picked parts to an angle.
 * @param {number} degrees clockwise
 * @param {boolean} [finished] false while the Turn slider is still being dragged: only the preview
 *   and download checks are redrawn, and no undo step is saved yet
 */
export function setAngle(degrees, finished = true) {
  if (!state.selectedParts.size || !Number.isFinite(degrees)) return;
  // A group turns as one piece, by however far its first part has to turn to reach the angle.
  for (const unit of pickedUnits()) turnUnit(unit, normalAngle(degrees) - state.entries[unit[0]].rot);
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
  for (const unit of pickedUnits()) turnUnit(unit, degrees);
  markChangedAndRender();
}

/**
 * Mirrors the picked parts, each part (or group) about its own middle, as seen on the bed.
 * @param {string} direction 'x' flips left to right, 'y' flips top to bottom
 */
export function mirrorSelected(direction) {
  if (!state.selectedParts.size) return;
  for (const unit of pickedUnits()) {
    changeUnit(
      unit,
      (entry) => mirrorPart(entry, direction),
      ([x, y], [cx, cy]) => (direction === 'x' ? [2 * cx - x, y] : [x, 2 * cy - y]),
    );
  }
  markChangedAndRender();
}

// Mirrors one part about its own middle.
//
// A part is stored as "flip first, then turn" (see placement in write/build-job.js). Flipping a
// part that is already turned is the same as flipping it first and turning it the other way, so
// the angle becomes 360 minus the angle. Flipping both ways is the same as a half turn, so two
// different flips become no flip plus 180 degrees.
function mirrorPart(entry, direction) {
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
}

/**
 * Lines the picked parts up with the first one picked (or its group), which stays still.
 * @param {string} edge 'left', 'center', 'right' (across), 'top', 'middle', 'bottom' (up and
 *   down), or 'both' (centered both ways, like a name in the middle of a tag)
 */
export function alignSelected(edge) {
  const [anchor, ...others] = pickedUnits();
  if (!others.length) return;
  const target = unitBox(anchor);
  const middle = (low, high) => (low + high) / 2;
  for (const unit of others) {
    const box = unitBox(unit);
    // How far to move across (left edge to left edge, and so on) and up and down.
    const across = {
      left: target[0] - box[0],
      center: middle(target[0], target[2]) - middle(box[0], box[2]),
      right: target[2] - box[2],
    };
    const upDown = {
      top: target[1] - box[1],
      middle: middle(target[1], target[3]) - middle(box[1], box[3]),
      bottom: target[3] - box[3],
    };
    if (edge === 'both') moveUnit(unit, across.center, upDown.middle);
    else moveUnit(unit, across[edge] || 0, upDown[edge] || 0);
  }
  markChangedAndRender();
}

/**
 * Spaces the picked parts out in a row (across) or a column (up and down), in the order they sit.
 * @param {string} direction 'across' or 'upDown'
 * @param {number|null} gapMm the gap to leave between neighbors: the first one (leftmost or
 *   topmost) stays still and the others line up after it. null for even gaps: the first and last
 *   stay still and the ones between them are spread out evenly (needs three or more).
 * @returns {boolean} false if nothing moved: too few parts, or even gaps and the parts between
 *   don't fit between the first and last
 */
export function spaceSelected(direction, gapMm = null) {
  const axis = direction === 'across' ? 0 : 1;
  const units = pickedUnits()
    .map((unit) => ({ unit, box: unitBox(unit) }))
    .sort((a, b) => a.box[axis] - b.box[axis]);
  if (units.length < (gapMm === null ? 3 : 2)) return false;
  const sizes = units.map(({ box }) => box[axis + 2] - box[axis]);
  const first = units[0].box;
  const last = units[units.length - 1].box;
  const gap =
    gapMm === null
      ? (last[axis + 2] - first[axis] - sizes.reduce((sum, size) => sum + size, 0)) / (units.length - 1)
      : gapMm;
  // Even gaps that would be less than nothing would push parts on top of each other.
  if (gap < 0) return false;
  let next = first[axis];
  units.forEach(({ unit, box }, i) => {
    const distance = next - box[axis];
    moveUnit(unit, axis === 0 ? distance : 0, axis === 1 ? distance : 0);
    next += sizes[i] + gap;
  });
  markChangedAndRender();
  return true;
}

/** Groups the picked parts (joining any groups among them into one). */
export function groupSelected() {
  if (pickedUnits().length < 2) return;
  const group = newGroupNumber();
  selectedEntries().forEach((entry) => {
    entry.group = group;
  });
  markChangedAndRender();
}

/** Ungroups the picked parts. They stay picked, each now on its own. */
export function ungroupSelected() {
  const grouped = selectedEntries().filter((entry) => entry.group);
  if (!grouped.length) return;
  grouped.forEach((entry) => {
    entry.group = 0;
  });
  tidyGroups(); // a group that lost all but one part is no longer a group
  markChangedAndRender();
}

/** Takes the picked parts off the bed. */
export function removeSelected() {
  if (!state.selectedParts.size) return;
  state.entries = state.entries.filter((entry, partNumber) => !state.selectedParts.has(partNumber));
  tidyGroups();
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
  const copies = [];
  // Copies of grouped parts make a new group of their own, apart from the originals.
  const newGroups = new Map();
  const groupFor = (group) => {
    if (!group) return 0;
    if (!newGroups.has(group)) newGroups.set(group, newGroupNumber());
    return newGroups.get(group);
  };
  const nameTaken = (name) => [...state.entries, ...copies].some((entry) => entry.name === name);
  for (const copy of state.clipboard) {
    const baseName = copy.name.replace(/ \(\d+\)$/, '');
    let number = 2;
    while (nameTaken(`${baseName} (${number})`)) number++;
    // Each copy gets its own layer switches, so hiding a layer in one doesn't hide it in the other.
    const layers = Object.fromEntries(
      Object.entries(copy.file.layers).map(([name, layer]) => [name, { ...layer }]),
    );
    const entry = {
      ...entryFromCopy(copy),
      name: `${baseName} (${number})`,
      file: { ...copy.file, layers },
      group: groupFor(copy.group),
      open: false,
    };
    processEntry(entry);
    copies.push(entry);
  }
  // The copies move to the next free spot together, keeping their places next to each other, so
  // a copied tag and the name on it still fit together.
  const boxes = copies.map(boxOnBed);
  const left = Math.min(...boxes.map((box) => box[0]));
  const top = Math.min(...boxes.map((box) => box[1]));
  const width = Math.max(...boxes.map((box) => box[2])) - left;
  const height = Math.max(...boxes.map((box) => box[3])) - top;
  const [x, y] = nextFreeSpot([width, height]);
  const added = [];
  for (const entry of copies) {
    entry.pos = [entry.pos[0] + x - left, entry.pos[1] + y - top];
    state.entries.push(entry);
    added.push(state.entries.length - 1);
  }
  // Pick the new copies, so they can be dragged straight into place.
  state.selectedLines.clear();
  state.selectedParts = new Set(added);
  markChangedAndRender();
}
