// Places parts on the laser bed and turns them into the list of things to draw in the PDF or SVG.
//
// Each thing to draw ("export object") is one of:
//   { kind: 'stroke', rgb, widthMm, op, subs }   a line (cut, vector engrave, or a shop line type)
//   { kind: 'fill', rgb, widthMm, op, subs }     a filled area (raster engrave)
//   { kind: 'image', op, M, wPx, hPx, gray, ...} a picture (raster engrave)
// in "sheet" coordinates: millimeters from the top-left corner of the bed, with Y going down
// (like the screen and the laser software). The list comes out in the order the laser should
// do things (see cut-order.js).

import { combineTransforms, applyTransform, transformPrim } from '../shapes/geometry.js';
import { transformSub } from '../shapes/paths.js';
import { removeDuplicates } from '../shapes/remove-duplicates.js';
import { putInCutOrder } from './cut-order.js';
import { compensateKerf } from './kerf.js';

/** The standard laser setup. The page changes the bed size and colors from Setup. */
export const DEFAULT_PROFILE = {
  name: 'Universal 24 x 12 in',
  version: 1,
  bed: { w: 609.6, h: 304.8 }, // mm
  hairline: 0.0254, // line width, mm (0.001 in): thin enough that the laser treats it as a vector line
  colors: { cut: [255, 0, 0], score: [0, 0, 255], engrave: [0, 0, 0] },
  margin: 3, // mm kept clear around the edge of the bed when placing new parts
  spacing: 5, // mm between parts placed side by side
  tolerance: 0.01, // mm; ends closer than this are joined
  defaultUnit: 'in',
};

/** The gray written to the file for an engraving darkness (percent black), as [r, g, b]. */
export const grayFor = (shade) => {
  const level = Math.round(255 * (1 - shade / 100));
  return [level, level, level];
};

// The two mirrors, as transforms on the sheet: 'x' flips left to right, 'y' flips top to bottom.
const MIRRORS = { x: [-1, 0, 0, 1, 0, 0], y: [1, 0, 0, -1, 0, 0] };

// Where a part sits once mirrored and turned by `degrees` (clockwise as seen on screen): the
// transform from part coordinates to a box whose top-left corner is at 0, 0, and that box's size.
// `mirror` is '' (not mirrored), 'x' (flipped left to right), or 'y' (flipped top to bottom).
//
// This is the one place where Y flips. DXF drawings have Y going up; the sheet (like the screen
// and the laser software) has Y going down. With 0 degrees the part looks the way it did in Onshape.
//
// A mirrored part is flipped first, then turned. Any mix of mirrors and turns comes down to that
// (see mirrorSelected in app/arrange.js).
//
// The answer is remembered on the part (in _place), since the preview asks for it constantly.
function placement(part, degrees = 0, mirror = '') {
  if (!part._place) part._place = new Map();
  const angle = ((degrees % 360) + 360) % 360;
  if (!MIRRORS[mirror]) mirror = ''; // anything else counts as not mirrored
  const cacheKey = mirror ? `${mirror} ${angle}` : angle;
  if (part._place.has(cacheKey)) return part._place.get(cacheKey);
  // Exact values for quarter turns, so a part turned 90° is not off by a hair.
  const quarterTurn = angle % 90 === 0;
  const radians = (angle * Math.PI) / 180;
  const cos = quarterTurn ? [1, 0, -1, 0][angle / 90] : Math.cos(radians);
  const sin = quarterTurn ? [0, 1, 0, -1][angle / 90] : Math.sin(radians);
  const yUpToYDown = [1, 0, 0, -1, 0, 0];
  const flip = mirror ? combineTransforms(MIRRORS[mirror], yUpToYDown) : yUpToYDown;
  const turnAndFlip = combineTransforms([cos, sin, -sin, cos, 0, 0], flip);
  // Find the box around the turned part.
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  const include = (point) => {
    const moved = applyTransform(turnAndFlip, point);
    left = Math.min(left, moved[0]);
    top = Math.min(top, moved[1]);
    right = Math.max(right, moved[0]);
    bottom = Math.max(bottom, moved[1]);
  };
  if (quarterTurn || !part.paths.length) {
    // The corners of the part's box are enough for a quarter turn.
    const box = part.bbox;
    [
      [box[0], box[1]],
      [box[2], box[1]],
      [box[2], box[3]],
      [box[0], box[3]],
    ].forEach(include);
  } else {
    // At other angles the box has to be measured from the shapes themselves.
    for (const path of part.paths) path.poly.forEach(include);
  }
  const result = {
    T: combineTransforms([1, 0, 0, 1, -left, -top], turnAndFlip),
    size: [right - left, bottom - top],
  };
  part._place.set(cacheKey, result);
  return result;
}

/** Width and height (mm) of a part mirrored (see placement) and turned by `degrees`. */
export const placedSize = (part, degrees = 0, mirror = '') => placement(part, degrees, mirror).size;

/**
 * The transform from part coordinates to the sheet.
 * @param {object} part
 * @param {number[]} pos where the top-left corner of the turned part's box sits on the sheet (mm)
 * @param {number} [degrees] how far the part is turned, clockwise
 * @param {string} [mirror] '' (not mirrored), 'x' (left to right), or 'y' (top to bottom); done before turning
 */
export const partTransform = (part, pos, degrees = 0, mirror = '') =>
  combineTransforms([1, 0, 0, 1, pos[0], pos[1]], placement(part, degrees, mirror).T);

/**
 * Everything to draw, in the order the laser should do it.
 * @param {Array<{part, pos: number[], rot: number, mirror?: string, nestDepth?: number}>} placed the
 *   parts on the bed. nestDepth (from findNesting in nesting.js) makes a part nested inside another
 *   count as that much deeper, so it is cut before the region around it.
 * @param {object} [profile] the laser setup (colors, line width, extra line types, and kerfMm:
 *   the kerf of the material being cut, if the cut lines should make up for it)
 * @returns {Array} export objects (see the top of this file)
 */
export function buildJob(placed, profile = DEFAULT_PROFILE) {
  const items = [];
  for (const { part, pos, rot, mirror, nestDepth = 0 } of placed) {
    const toSheet = partTransform(part, pos, rot, mirror);
    if (part.image) {
      // The picture fills a square 1 × 1 (upright, Y up); stretch that to the part, then place it.
      const M = combineTransforms(toSheet, [part.bbox[2], 0, 0, part.bbox[3], 0, 0]);
      items.push({
        op: 'engrave',
        depth: 0,
        image: { ...part.image, M },
        sub: { start: pos, segs: [], closed: true },
      });
    }
    for (const path of part.paths) {
      if (path.invalid) continue;
      if (path.fill) {
        // Filled with the "even-odd" rule: the shape plus the shapes directly inside it are drawn
        // together, and anything inside an odd number of outlines is filled. So the middle of an
        // "O" stays clear, unless the student set that inside shape to Skip.
        const outlines = [
          path,
          ...part.paths.filter((child) => child.parent === path && child.closed && child.op !== 'ignore'),
        ];
        const subs = outlines.map((outline) => transformSub(outline.sub, toSheet));
        items.push({ op: 'engrave', shade: path.shade, depth: path.depth + nestDepth, sub: subs[0], subs });
      }
      if (path.line) {
        // A shop's own line type ("pen-...", from profile.lines) has its own color and says whether
        // it cuts through. One that is no longer set up falls back to a plain vector engrave line.
        const extraType = path.line.startsWith('pen-')
          ? (profile.lines && profile.lines[path.line]) || { rgb: profile.colors.score, cuts: false }
          : null;
        items.push({
          op: extraType ? (extraType.cuts ? 'cut' : 'score') : path.line,
          rgb: extraType && extraType.rgb,
          depth: path.depth + nestDepth,
          sub: transformSub(path.sub, toSheet),
        });
      }
    }
  }
  // Move cut lines by half the kerf, if the material's kerf is known (see kerf.js).
  if (profile.kerfMm > 0) compensateKerf(items, profile.kerfMm);
  return putInCutOrder(items).map((item) => {
    if (item.image) return { kind: 'image', op: 'engrave', ...item.image };
    const engrave = item.op === 'engrave';
    return {
      kind: engrave ? 'fill' : 'stroke',
      rgb: item.rgb || (engrave && item.shade < 100 ? grayFor(item.shade) : profile.colors[item.op]),
      widthMm: profile.hairline,
      op: item.op,
      // A line's sub (not its original) because ordering may have reversed an open line.
      subs: engrave ? item.subs : [item.sub],
    };
  });
}

/**
 * How many lasered lines lie on top of a line from another part. Stacked lines make the laser
 * pass twice over the same spot, which is a fire risk. (Copies within one part were already
 * removed when it was read, so anything found here comes from how the parts are placed.)
 */
export function stackedLines(placed) {
  const all = [];
  placed.forEach(({ part, pos, rot, mirror }, partIndex) => {
    const toSheet = partTransform(part, pos, rot, mirror);
    for (const path of part.paths) {
      if (!path.line || path.invalid) continue;
      for (const item of path.items) {
        const prim = part.prims[item.prim];
        all.push({ ...transformPrim(prim, toSheet), id: `${partIndex}:${prim.id}` });
      }
    }
  });
  return removeDuplicates(all, 0.05).removed;
}
