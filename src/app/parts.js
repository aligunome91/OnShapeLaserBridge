// Parts on the bed: making a new one, copying one, working out its shapes, and finding room for it.
// (A part on the bed is called an "entry"; see state.js for everything an entry holds.)

import { processPart } from '../shapes/process-part.js';
import { partTransform, placedSize } from '../write/build-job.js';
import { findNesting } from '../write/nesting.js';
import { renderImage } from './pictures.js';
import { profile, state } from './state.js';

/**
 * A new part for the bed, before its shapes are worked out.
 * @param {string} filename  the file it came from; the name shown is this without the extension
 * @param {object} file      what was read from the file
 * @param {string} unit      what the file's numbers mean ('in', 'mm', ...)
 * @param {object} [extra]   anything else to set, such as `img` for a picture
 */
export function newEntry(filename, file, unit, extra = {}) {
  return {
    name: filename.replace(/\.[a-z0-9]+$/i, ''),
    file,
    unit,
    links: [],
    dismissed: new Set(),
    ops: {},
    moves: {},
    pos: [0, 0],
    rot: 0,
    mirror: '',
    group: 0,
    ...extra,
  };
}

/**
 * Everything the user has chosen for a part, copied all the way down, so the undo history and the
 * clipboard never share lists with the part on the bed (changing one would change the other).
 * `dismissed` comes out as a plain list so two copies can be compared as text.
 */
export const copyChoices = (entry) => ({
  name: entry.name,
  file: entry.file,
  unit: entry.unit,
  links: entry.links.map((link) => link.slice()),
  dismissed: [...entry.dismissed],
  ops: { ...entry.ops },
  moves: Object.fromEntries(Object.entries(entry.moves).map(([id, offset]) => [id, offset.slice()])),
  pos: entry.pos.slice(),
  rot: entry.rot,
  mirror: entry.mirror,
  group: entry.group || 0,
  open: entry.open,
  img: entry.img && { widthMm: entry.img.widthMm, look: { ...entry.img.look } },
  text: entry.text && { ...entry.text },
});

/** Turns a copy made by copyChoices back into a part (its shapes still need processEntry). */
export const entryFromCopy = (copy) => ({ ...copyChoices(copy), dismissed: new Set(copy.dismissed) });

/**
 * Works out a part's shapes from its file and the user's choices, and stores them in `entry.part`.
 * Call this after changing anything about a part other than where it sits or how it is turned.
 */
export function processEntry(entry) {
  if (entry.file.kind === 'image') {
    // A picture has no lines: just the gray image, sized to the chosen width.
    const file = entry.file;
    const width = entry.img.widthMm;
    const height = (width * file.hPx) / file.wPx;
    entry.part = {
      image: { wPx: file.wPx, hPx: file.hPx, ...renderImage(file, entry.img.look) },
      paths: [],
      prims: [],
      gaps: [],
      junctions: [],
      bbox: [0, 0, width, height],
      duplicatesRemoved: 0,
      bridges: 0,
    };
    return;
  }
  entry.part = processPart(entry.file, {
    unit: entry.unit,
    tol: state.tolerance,
    links: entry.links,
    ops: entry.ops,
    moves: entry.moves,
  });
}

/** Width and height (mm) of a part as it sits on the bed, mirrored and turned. */
export const entrySize = (entry) => placedSize(entry.part, entry.rot, entry.mirror);

/**
 * The transform (see geometry.js) that takes a part's own drawing to where it sits on the bed:
 * mirrored, turned, and moved into place.
 */
export const entryTransform = (entry) => partTransform(entry.part, entry.pos, entry.rot, entry.mirror);

/**
 * The parts on the bed, ready for buildJob: each with how much deeper its cuts count because it
 * sits inside another part (see write/nesting.js), so nested parts are cut first.
 */
export function partsForJob() {
  const nesting = findNesting(state.entries);
  return state.entries.map((entry, i) => ({ ...entry, nestDepth: nesting[i].depth }));
}

/** The box a part takes up on the bed, as [left, top, right, bottom] in mm. */
export function boxOnBed(entry) {
  const [width, height] = entrySize(entry);
  return [entry.pos[0], entry.pos[1], entry.pos[0] + width, entry.pos[1] + height];
}

/**
 * Where to put a new part of the given size: on the last part's row, to the right of everything
 * in the way, if it fits there; otherwise at the start of a new row below everything. (The last
 * part may sit inside a bigger one, like a name on a tag, so the new part goes past both.)
 */
export function nextFreeSpot(size) {
  const margin = profile.margin;
  const gap = profile.spacing;
  if (!state.entries.length) return [margin, margin];
  const boxes = state.entries.map(boxOnBed);
  const top = boxes[boxes.length - 1][1];
  const inTheWay = boxes.filter((box) => box[1] < top + size[1] && box[3] > top);
  const left = Math.max(...inTheWay.map((box) => box[2])) + gap;
  if (left + size[0] <= profile.bed.w - margin) return [left, top];
  return [margin, Math.max(...boxes.map((box) => box[3])) + gap];
}
