// Fixed values the page code shares. Nothing here changes while LaserBridge is running.

/** Shown in the files LaserBridge writes, so a PDF can be traced back to the version that made it. */
export const VERSION = '1.2.1';

/** Everything inside LaserBridge is measured in millimeters; the page shows inches. */
export const MM_PER_INCH = 25.4;

/** Needed to create SVG elements (the preview of the bed is an SVG drawing). */
export const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';

/** What each line type is called on the page. (The code calls a line type an "op", short for operation.) */
export const LINE_TYPE_NAMES = {
  cut: 'Vector cut',
  score: 'Vector engrave',
  engrave: 'Raster engrave',
  ignore: 'Skip',
  hole: 'Inside edge of a raster engraving',
};

/** Unit names in words, for "Read as inches". */
export const UNIT_NAMES = { in: 'inches', mm: 'millimeters', ft: 'feet', cm: 'centimeters', m: 'meters' };

/**
 * Colors by name. Settings files from older versions named their colors ("Green") instead of
 * giving red, green, blue numbers; this list reads those. It also supplies the colors offered
 * when someone adds a new line type.
 */
export const NAMED_COLORS = {
  Red: [255, 0, 0],
  Blue: [0, 0, 255],
  Green: [0, 255, 0],
  Yellow: [255, 255, 0],
  Magenta: [255, 0, 255],
  Cyan: [0, 255, 255],
  Orange: [255, 102, 0],
  Black: [0, 0, 0],
};

/**
 * The starting setup, before any saved settings are applied.
 *   bed          laser bed size in inches [width, height]
 *   cut, score   the exact colors for Vector cut and Vector engrave, as [red, green, blue]
 *   defaultUnit  what a DXF with no units is assumed to be in
 *   extras       more line types a shop has set up, each { id, name, rgb, cuts, key }
 *   materials    materials the shop cuts, each { id, name, kerfIn } (kerf in inches; see write/kerf.js)
 */
export const BUILT_IN_SETTINGS = {
  materials: [],
  bed: [24, 12],
  cut: [255, 0, 0],
  score: [0, 0, 255],
  defaultUnit: 'in',
  extras: [],
};

/**
 * Keyboard shortcuts for the line types. X C V B sit side by side on the bottom row under the
 * left hand: skip, vector cut, vector engrave, raster engrave (B for black).
 */
export const LINE_TYPE_KEYS = { x: 'ignore', c: 'cut', v: 'score', b: 'engrave' };

/** A shop can set up at most this many materials. */
export const MAX_MATERIALS = 20;

/** A shop can add at most this many extra line types. */
export const MAX_EXTRA_LINE_TYPES = 6;

// Keys already used for something else: the line type keys above, R (turn), and M (mirror).
const RESERVED_KEYS = new Set([...Object.keys(LINE_TYPE_KEYS), 'r', 'm']);

/** Keys an extra line type may use as its shortcut. */
export const FREE_KEYS = [...'123456789abcdefghijklmnopqrstuvwxyz'].filter((key) => !RESERVED_KEYS.has(key));
