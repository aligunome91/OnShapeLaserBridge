// Groups: parts that stick together, like a tag and the name on it. Clicking one part of a group
// picks the whole group, and moving, turning, mirroring, lining up, and spacing out treat the
// group as one piece.
//
// A part's `group` is a number shared by every part in its group, or 0 when it is on its own.
// Groups don't hold other groups: grouping parts that are already grouped makes one bigger group.
//
// A "unit" is what arranging moves as one piece: a whole group, or a part on its own. Units are
// lists of part numbers (positions in `state.entries`).

import { boxOnBed } from './parts.js';
import { state } from './state.js';

// Group numbers only ever go up, so a group made after an undo never reuses the number of one
// that is still in the undo history.
let lastGroupNumber = 0;

/** A group number no part has had before. */
export function newGroupNumber() {
  lastGroupNumber = Math.max(lastGroupNumber, ...state.entries.map((entry) => entry.group || 0)) + 1;
  return lastGroupNumber;
}

/** A part and the rest of its group (the part itself first), or just the part if it has no group. */
export function withItsGroup(partNumber) {
  const group = state.entries[partNumber].group;
  if (!group) return [partNumber];
  const others = state.entries
    .map((entry, n) => (entry.group === group && n !== partNumber ? n : -1))
    .filter((n) => n >= 0);
  return [partNumber, ...others];
}

/** The picked parts as units, in the order they were picked (a group counts from its first pick). */
export function pickedUnits() {
  const units = [];
  const seen = new Set();
  for (const partNumber of state.selectedParts) {
    if (seen.has(partNumber)) continue;
    const unit = withItsGroup(partNumber).filter((n) => state.selectedParts.has(n));
    unit.forEach((n) => seen.add(n));
    units.push(unit);
  }
  return units;
}

/** The box around a unit on the bed, as [left, top, right, bottom] in mm. */
export function unitBox(unit) {
  const boxes = unit.map((partNumber) => boxOnBed(state.entries[partNumber]));
  return [
    Math.min(...boxes.map((box) => box[0])),
    Math.min(...boxes.map((box) => box[1])),
    Math.max(...boxes.map((box) => box[2])),
    Math.max(...boxes.map((box) => box[3])),
  ];
}

/**
 * Puts parts in the order a box selection or Select all should pick them: the biggest unit first,
 * so it is the one that stays still when lining up (usually the tag or plate, not the name on it).
 * Every part's group comes along with it.
 */
export function biggestFirst(partNumbers) {
  const units = [];
  const seen = new Set();
  for (const partNumber of partNumbers) {
    if (seen.has(partNumber)) continue;
    const unit = withItsGroup(partNumber);
    unit.forEach((n) => seen.add(n));
    units.push(unit);
  }
  const area = (unit) => {
    const box = unitBox(unit);
    return (box[2] - box[0]) * (box[3] - box[1]);
  };
  return units.sort((a, b) => area(b) - area(a)).flat();
}

/**
 * The groups' numbers as the page shows them: 1, 2, 3 in the order they appear in the parts list.
 * @returns {Map<number, number>} from a group's stored number to the number shown
 */
export function groupLabels() {
  const labels = new Map();
  for (const entry of state.entries) {
    if (entry.group && !labels.has(entry.group)) labels.set(entry.group, labels.size + 1);
  }
  return labels;
}

/** Takes the group off any part left alone in its group (after the others were removed). */
export function tidyGroups() {
  const counts = new Map();
  for (const entry of state.entries)
    if (entry.group) counts.set(entry.group, (counts.get(entry.group) || 0) + 1);
  for (const entry of state.entries) if (entry.group && counts.get(entry.group) < 2) entry.group = 0;
}
