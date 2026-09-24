// Everything LaserBridge is keeping track of while the page is open. The other app files read
// and change these three objects; nothing else holds on to the user's work.

import { DEFAULT_PROFILE } from '../write/build-job.js';
import { BUILT_IN_SETTINGS } from './constants.js';

/**
 * The laser setup the geometry code works with, in millimeters: bed size, line colors, line
 * width, margins. It starts from the built-in default and is updated from `settings` whenever
 * those change (see applySettings in settings.js).
 */
export const profile = { ...DEFAULT_PROFILE, bed: { ...DEFAULT_PROFILE.bed } };

/**
 * The setup as the user sees and saves it, in inches: bed size, colors, default unit, and any
 * extra line types. Starts as the built-in values; see settings.js for how it is loaded and saved.
 */
export const settings = { ...BUILT_IN_SETTINGS };

/**
 * The work on the bed.
 *
 * entries: the parts on the bed, in the order they were added. Each entry is
 *   {
 *     name       shown in the parts list
 *     file       what was read from disk; never changes
 *     unit       what the file's numbers mean ('in', 'mm', ...)
 *     links      gaps the user chose to close, as pairs of line ends
 *     dismissed  gaps the user said are meant to be open (a Set of gap keys)
 *     ops        the line type the user chose for each line, by the line's id in the file
 *     moves      shapes the user moved inside the part, by id, as [x, y] in mm
 *     pos        where the part's top-left corner sits on the bed, [x, y] in mm
 *     rot        how far the part is turned, in degrees clockwise
 *     mirror     '' if not mirrored, 'x' if flipped left to right, 'y' if flipped top to bottom
 *                (the flip happens before the turn; see arrange.js)
 *     group      a number shared by the parts grouped with it, or 0 (see groups.js)
 *     open       whether its Details are showing in the parts list
 *     img        for pictures only: { widthMm, look } (see pictures.js)
 *     text       for text parts only: { words, font, capHeightMm } (see text-parts.js)
 *     part       the finished shapes, worked out from all of the above (see processEntry in parts.js)
 *   }
 *
 * The rest:
 *   tolerance        line ends closer than this (mm) are joined
 *   selectedLines    the lines picked on the bed, as "part number:line id" keys (see lineKey)
 *   selectedParts    the whole parts picked, as positions in `entries`
 *   overlapConfirmed the user ticked "I checked: no lines touch or cross"
 *   offBedConfirmed  the user ticked "I know: anything past the edge will not be lasered"
 *   partsListOpen    whether the "Parts on the bed" list is unfolded
 *   clipboard        parts copied with Ctrl+C, ready to paste
 *   editingShapes    "Move shapes inside a part" is turned on
 *   material         the material picked next to Download: a material's id, 'none' for "Other", or ''
 *                    when none is picked yet (only asked for once the shop has set up materials)
 *
 * Either lines or whole parts are selected, never both at once.
 */
export const state = {
  entries: [],
  tolerance: profile.tolerance,
  selectedLines: new Set(),
  selectedParts: new Set(),
  overlapConfirmed: false,
  offBedConfirmed: false,
  partsListOpen: true,
  clipboard: [],
  editingShapes: false,
  material: '',
};

/** The key for one line in `state.selectedLines`: which part it is in, and its id. */
export const lineKey = (partNumber, pathId) => `${partNumber}:${pathId}`;
