// Line types: what the laser does with a line (Vector cut, Vector engrave, Raster engrave, Skip,
// or one of the shop's own extra types). The code calls a line type an "op" (operation); see
// laser-ops.js for how ops are written, such as "engrave:40+cut".

import { makeOp, parseOp } from '../shapes/laser-ops.js';
import { LINE_TYPE_NAMES } from './constants.js';
import { markChangedAndRender, saveUndoStep } from './history.js';
import { processEntry } from './parts.js';
import { targetPaths } from './selection.js';
import { settings, state } from './state.js';

/**
 * One of the shop's extra line types, from its op ("pen-t1" is the extra type with id "t1").
 * @returns {object|undefined} { id, name, rgb, cuts, key }, or undefined if there is no such type
 */
export const extraLineTypeFor = (op) => settings.extras.find((extra) => `pen-${extra.id}` === op);

/**
 * A line type in words, for the page: "Vector cut", "Raster engrave 40% with vector cut edge",
 * or the name of one of the shop's own line types.
 */
export function lineTypeName(op) {
  const { base, shade, edge } = parseOp(op);
  if (base.startsWith('pen-')) return (extraLineTypeFor(base) || { name: 'Vector engrave' }).name;
  if (base !== 'engrave') return LINE_TYPE_NAMES[base];
  const darkness = shade < 100 ? ` ${shade}%` : '';
  const edgeText = edge ? ` with vector ${edge === 'cut' ? 'cut' : 'engraved'} edge` : '';
  return `Raster engrave${darkness}${edgeText}`;
}

// After changing the line type of some lines: work their parts out again, then save and redraw.
function reprocessParts(changedLines) {
  for (const entry of new Set(changedLines.map((line) => line.entry))) processEntry(entry);
  markChangedAndRender();
}

/**
 * Sets the picked lines (or every line of the picked parts) to a line type.
 * @param {string} op  a line type, or 'auto' to go back to what LaserBridge would choose
 */
export function setLineType(op) {
  const lines = targetPaths();
  if (!lines.length) return;
  for (const { entry, path } of lines) {
    // Only closed shapes can be filled in by raster engraving.
    if (op === 'engrave' && !path.closed) continue;
    // Pressing Raster engrave on a shape that is already engraved keeps its darkness and edge.
    const newOp = op === 'engrave' && path.fill ? path.op : op;
    // Choices are stored against the pieces of the file the line is made of (see state.js), so
    // they survive the lines being joined differently later.
    for (const id of path.primIds) {
      if (op === 'auto') delete entry.ops[id];
      else entry.ops[id] = newOp;
    }
  }
  reprocessParts(lines);
}

/**
 * Sets the edge line around the picked raster engravings.
 * @param {string} edge  'none', 'score' (vector engraved edge), or 'cut' (vector cut edge)
 */
export function setEngraveEdge(edge) {
  const engravings = targetPaths().filter((line) => line.path.fill);
  for (const { entry, path } of engravings) {
    for (const id of path.primIds) {
      entry.ops[id] = makeOp({ base: 'engrave', shade: path.shade, edge: edge === 'none' ? null : edge });
    }
  }
  reprocessParts(engravings);
}

/** Sets how dark the picked raster engravings are, in percent black. */
export function setEngraveDarkness(shade) {
  const engravings = targetPaths().filter((line) => line.path.fill);
  for (const { entry, path } of engravings) {
    for (const id of path.primIds) {
      entry.ops[id] = makeOp({ base: 'engrave', shade, edge: parseOp(path.op).edge });
    }
  }
  reprocessParts(engravings);
}

/**
 * When one of the shop's extra line types is removed, lines using it go back to what
 * LaserBridge would choose on its own.
 */
export function forgetLineType(op) {
  for (const entry of state.entries) {
    let used = false;
    for (const [id, chosen] of Object.entries(entry.ops)) {
      if (chosen === op) {
        used = true;
        delete entry.ops[id];
      }
    }
    if (used) processEntry(entry);
  }
  saveUndoStep();
}
