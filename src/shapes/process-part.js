// Turns a file that has been read into a "part": clean, joined paths, each knowing what the laser
// should do with it.
//
// The pipeline for one part:
//   1. scale to millimeters, leave out hidden layers, apply any shapes the student moved
//   2. put the prims in a fixed order, so the result never depends on the order in the file
//   3. remove lines drawn on top of each other (remove-duplicates.js)
//   4. join the prims into paths and find gaps (join-lines.js)
//   5. work out which shapes sit inside which (a hole inside a plate, a letter inside a tag)
//   6. decide each path's op: the student's choice, or closed = cut and open = vector engrave
//
// This runs again every time the student changes something, always from the file as it was
// read, so a part can always be worked out fresh from the file plus the student's choices.

import { UNIT_SCALE } from '../read/units.js';
import { transformPrim, scaleTransform, primStart, primEnd, primLength, boundingBox } from './geometry.js';
import { removeDuplicates } from './remove-duplicates.js';
import { joinIntoPaths } from './join-lines.js';
import { subPoints, polygonArea, pointInPolygon } from './paths.js';
import { parseOp, makeOp } from './laser-ops.js';

/**
 * Starting choices for an SVG or PDF whose colors already say what to do (red = cut,
 * blue = vector engrave, a dark fill = raster engrave).
 * @param {object} file the file as read (its `hints` map entity ids to ops)
 * @param {object} part the part made from it with no choices yet
 * @returns {Object<string, string>} op for each entity id, in the same form processPart takes
 */
export function opsFromColors(file, part) {
  const ops = {};
  if (!file.hints) return ops;
  const decided = new Map(); // path -> { fill, line } as decided here
  // Outer shapes first, so each shape can look at the one around it.
  for (const path of [...part.paths].sort((x, y) => x.depth - y.depth)) {
    // A shape drawn twice (a fill and an outline on top of it) was merged into one on import,
    // so look at the colors of every copy.
    const hints = path.items
      .flatMap((item) => {
        const prim = part.prims[item.prim];
        return [prim.id, ...(prim.absorbed || [])];
      })
      .map((id) => file.hints[id])
      .filter(Boolean);
    const fillHint = hints.find((hint) => hint.startsWith('engrave'));
    let fill = path.closed && Boolean(fillHint);
    let line =
      hints.map((hint) => (hint.startsWith('engrave') ? parseOp(hint).edge : hint)).find(Boolean) || null;
    const around = path.parent && decided.get(path.parent);
    if (around && around.fill) {
      // This is the inside edge of a filled shape. It keeps the automatic choice ("inherit")
      // unless it has a line color of its own.
      fill = false;
      if (line === around.line || line === null) line = 'inherit';
    }
    decided.set(path, { fill, line: line === 'inherit' ? null : line });
    if (line === 'inherit') continue;
    const op = fill ? makeOp({ base: 'engrave', shade: parseOp(fillHint).shade, edge: line }) : line;
    // Nothing to store if it matches what would be chosen anyway.
    if (!op || op === (path.closed ? 'cut' : 'score')) continue;
    for (const id of path.primIds) ops[id] = op;
  }
  return ops;
}

// A key that puts prims in a fixed order: by their leftmost end point, then the other end.
function orderKey(prim) {
  const a = primStart(prim);
  const b = primEnd(prim);
  const [low, high] = a[0] < b[0] || (a[0] === b[0] && a[1] <= b[1]) ? [a, b] : [b, a];
  return [low[0], low[1], high[0], high[1]];
}

/**
 * Works out a part from a file and the student's choices.
 * @param {object} file the file as read (see read/read-file.js)
 * @param {object} [options]
 * @param {string} [options.unit] the file's units ('in', 'mm', ...); defaults to what the file says
 * @param {number} [options.tol] ends closer than this (mm) are joined
 * @param {Array} [options.links] gaps the student closed (see join-lines.js)
 * @param {Object<string, string>} [options.ops] the student's op choices, by entity id (e.g. { e12: 'engrave' }).
 *   Stored by entity id, not path, so they survive the paths being joined differently.
 * @param {Object<string, number[]>} [options.moves] shapes the student moved inside the part, by entity id, in mm
 * @returns {object} the part: { prims, paths, gaps, junctions, bbox, duplicatesRemoved, bridges }
 */
export function processPart(
  file,
  { unit = file.units.unit, tol = 0.01, links = [], ops = {}, moves = {} } = {},
) {
  // 1. Millimeters, visible layers only, moved shapes shifted.
  const toMillimeters = scaleTransform(UNIT_SCALE[unit]);
  let prims = file.rawPrims
    .filter((prim) => file.layers[prim.layer].on)
    .map((prim) => {
      const scaled = transformPrim(prim, toMillimeters);
      const move = moves[prim.id];
      return move ? transformPrim(scaled, [1, 0, 0, 1, move[0], move[1]]) : scaled;
    });

  // 2. The same result whatever order the entities were in.
  const keyed = prims.map((prim) => [orderKey(prim), prim]);
  keyed.sort((x, y) => {
    for (let i = 0; i < 4; i++) if (x[0][i] !== y[0][i]) return x[0][i] - y[0][i];
    return x[1].id < y[1].id ? -1 : 1;
  });
  prims = keyed.map((entry) => entry[1]);

  // 3 and 4. Remove duplicates, then join.
  const deduplicated = removeDuplicates(prims, tol);
  prims = deduplicated.prims;
  const { paths, gaps, junctions } = joinIntoPaths(prims, tol, links);

  const bbox = [Infinity, Infinity, -Infinity, -Infinity];
  paths.forEach((path, i) => {
    path.id = `p${i}`;
    path.poly = subPoints(path.sub, 0.05); // the path as points, for measuring and hit-testing
    path.bbox = boundingBox(path.poly);
    boundingBox(
      [
        [path.bbox[0], path.bbox[1]],
        [path.bbox[2], path.bbox[3]],
      ],
      bbox,
    );
    path.area = path.closed ? polygonArea(path.poly) : 0;
    path.parent = null;
    path.depth = 0;
  });

  // 5. Containment: a path's parent is the smallest closed path around it.
  // depth counts how many shapes it is inside (0 = outermost).
  const closedSmallestFirst = paths.filter((path) => path.closed).sort((a, b) => a.area - b.area);
  for (const path of paths) {
    const firstPoint = path.poly[0];
    for (const candidate of closedSmallestFirst) {
      if (candidate === path || candidate.area <= path.area) continue;
      const box = candidate.bbox;
      const outsideBox =
        firstPoint[0] < box[0] || firstPoint[0] > box[2] || firstPoint[1] < box[1] || firstPoint[1] > box[3];
      if (outsideBox) continue;
      if (pointInPolygon(firstPoint, candidate.poly)) {
        path.parent = candidate;
        break;
      }
    }
  }
  const depthOf = (path) => (path.parent ? depthOf(path.parent) + 1 : 0);
  for (const path of paths) path.depth = depthOf(path);

  // 6. The op for each path, outer shapes first. The student's choice if there is one (if the
  // entities in a path were given different choices, the one covering the most length wins).
  // Otherwise closed shapes are cut and open lines are vector engraved. Nothing is raster
  // engraved unless someone chooses it.
  for (const path of [...paths].sort((a, b) => a.depth - b.depth)) {
    const lengthByOp = {};
    for (const item of path.items) {
      const op = ops[prims[item.prim].id];
      if (op) lengthByOp[op] = (lengthByOp[op] || 0) + primLength(prims[item.prim]);
    }
    const chosen = Object.keys(lengthByOp).sort((a, b) => lengthByOp[b] - lengthByOp[a])[0];
    path.explicit = Boolean(chosen);
    path.op = chosen || (path.closed ? 'cut' : 'score');
    const { base, shade, edge } = parseOp(path.op);
    path.fill = base === 'engrave';
    path.shade = shade; // percent black, for raster engraving
    // The line drawn along the path: cut, score, one of the shop's own line types
    // ("pen-..."), the edge line of a raster engraving, or none.
    path.line =
      base === 'cut' || base === 'score' || base.startsWith('pen-') ? base : (path.fill && edge) || null;
    // The inside edge of an engraved shape (the middle of an "O") is left clear and not lasered,
    // unless the student chose something for it. If the engraving has a vector-engraved edge,
    // the inside edge gets one too, so the whole engraving has a crisp outline. It is never cut
    // automatically.
    if (!path.explicit && path.parent && path.parent.fill) {
      path.op = 'hole';
      path.fill = false;
      path.line = path.parent.line === 'score' ? 'score' : null;
    }
    path.invalid = path.fill && !path.closed; // an open line cannot be filled in
    // Every entity in the file behind this path, including copies merged into it.
    path.primIds = path.items.flatMap((item) => [prims[item.prim].id, ...(prims[item.prim].absorbed || [])]);
  }

  return {
    prims,
    paths,
    gaps,
    junctions,
    bbox: paths.length ? bbox : [0, 0, 0, 0],
    duplicatesRemoved: deduplicated.removed,
    bridges: paths.reduce((sum, path) => sum + path.sub.bridges, 0),
  };
}
