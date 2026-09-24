// The checks above the Download buttons. Downloading stays grayed out until nothing could go
// wrong at the laser: every gap has a decision, parts are on the bed and not on top of each
// other (or the user ticked that they checked), and no line would be lasered twice.

import { stackedLines } from '../write/build-job.js';
import { findNesting } from '../write/nesting.js';
import { listGaps } from './gaps.js';
import { byId, createElement } from './page-helpers.js';
import { boxOnBed, entrySize } from './parts.js';
import { profile, settings, state } from './state.js';
import { plural } from './text.js';

// Parts are allowed to touch the edge of the bed; this much slack keeps rounding from flagging them.
const EDGE_SLACK = 1e-6;

/**
 * Parts that hang off the bed, and pairs of parts whose boxes overlap. A part sitting cleanly
 * inside another (a name on a tag; see write/nesting.js) doesn't count as overlapping it.
 * @returns {{ off: object[], overlaps: string[] }} the parts off the bed, and "a and b" for each overlap
 */
export function findLayoutProblems() {
  const boxes = state.entries.map(boxOnBed);
  const off = state.entries.filter((entry, i) => {
    const [left, top, right, bottom] = boxes[i];
    return (
      left < -EDGE_SLACK ||
      top < -EDGE_SLACK ||
      right > profile.bed.w + EDGE_SLACK ||
      bottom > profile.bed.h + EDGE_SLACK
    );
  });
  const overlaps = [];
  let nesting = null; // worked out only if some boxes overlap
  const nestedIn = (inner, outer) => {
    nesting = nesting || findNesting(state.entries);
    for (let part = nesting[inner].inside; part >= 0; part = nesting[part].inside)
      if (part === outer) return true;
    return false;
  };
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i];
      const b = boxes[j];
      const boxesOverlap = a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
      if (boxesOverlap && !nestedIn(i, j) && !nestedIn(j, i))
        overlaps.push(`${state.entries[i].name} and ${state.entries[j].name}`);
    }
  }
  return { off, overlaps };
}

// True if the laser has anything to do for this part: a picture, or a line that is cut, engraved,
// or filled. (The same things buildJob writes out. Asking buildJob itself would also put
// everything in cutting order, which is slow with hundreds of holes, on every click.)
const hasSomethingToLaser = (entry) =>
  Boolean(entry.part.image) || entry.part.paths.some((path) => !path.invalid && (path.fill || path.line));

// The Material menu next to Download, shown once the shop has set up materials in Setup.
// Its choices are only rebuilt when the list of materials changes, so an open menu isn't disturbed.
let materialMenuFor = null;
function renderMaterialMenu() {
  const menu = byId('material');
  byId('materialRow').hidden = settings.materials.length === 0;
  const listed = JSON.stringify(settings.materials);
  if (listed !== materialMenuFor) {
    materialMenuFor = listed;
    menu.replaceChildren(
      createElement('option', { value: '' }, 'Pick the material…'),
      ...settings.materials.map((material) => createElement('option', { value: material.id }, material.name)),
      createElement('option', { value: 'none' }, 'Other (no fit adjustment)'),
    );
  }
  // A material that was removed from Setup can't stay picked.
  if (state.material !== 'none' && !settings.materials.some((material) => material.id === state.material)) {
    state.material = '';
  }
  menu.value = state.material;
}

export function renderDownloadChecks() {
  const problems = [];
  renderMaterialMenu();
  // With materials set up, the student must say which one, so the fit adjustment is never forgotten.
  if (settings.materials.length && !state.material) {
    problems.push('Pick the material you are cutting, next to Download.');
  }

  const undecidedGaps = listGaps().filter((gap) => !gap.done).length;
  if (undecidedGaps) problems.push(`${plural(undecidedGaps, 'gap needs', 'gaps need')} a decision above.`);

  // Off the bed: the user can tick a box to say that's on purpose.
  const { off, overlaps } = findLayoutProblems();
  const offNotes = off.map((entry) => {
    const [width, height] = entrySize(entry);
    return width > profile.bed.w || height > profile.bed.h
      ? `${entry.name} is bigger than the laser bed (check its units)`
      : `${entry.name} hangs off the laser bed`;
  });
  byId('offBox').hidden = off.length === 0;
  byId('offText').textContent =
    `${offNotes.join('; ')}. I know: anything past the edge of the bed will not be lasered.`;
  byId('offOk').checked = state.offBedConfirmed;
  if (off.length && !state.offBedConfirmed) {
    problems.push(
      `${plural(off.length, 'part hangs', 'parts hang')} off the laser bed. Move ${off.length === 1 ? 'it' : 'them'} back on, or tick the box below.`,
    );
  }

  if (state.entries.some((entry) => entry.part.paths.some((path) => path.invalid))) {
    problems.push('An open line is set to Raster engrave. Close it or choose Vector cut or Vector engrave.');
  }

  const somethingToLaser = state.entries.some(hasSomethingToLaser);
  if (state.entries.length && !somethingToLaser) problems.push('There is nothing to cut or engrave.');

  // Two lines on the same spot make the laser pass twice there, which can start a fire.
  const stacked = state.entries.length > 1 ? stackedLines(state.entries) : 0;
  if (stacked) {
    problems.push(
      `${plural(stacked, 'line lies', 'lines lie')} on top of a line from another part, so the laser would pass twice over the same spot. Move the parts apart.`,
    );
  }

  // Overlapping boxes are fine when one part sits inside a hole in another; the user ticks to say so.
  byId('overlapBox').hidden = overlaps.length === 0;
  byId('overlapText').textContent =
    `${overlaps.join('; ')} overlap on the bed. I checked: no lines touch or cross.`;
  byId('overlapOk').checked = state.overlapConfirmed;
  if (overlaps.length && !state.overlapConfirmed) {
    problems.push('Parts overlap. Move them apart, or tick the box below if one sits safely inside another.');
  }

  byId('blocked').hidden = problems.length === 0;
  byId('blocked').textContent = problems.join(' ');
  const blocked = problems.length > 0 || !somethingToLaser;
  byId('savePdf').disabled = blocked;
  byId('saveSvg').disabled = blocked;
}
