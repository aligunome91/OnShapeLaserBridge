// Parts placed inside other parts: a name inside a tag, or a small part placed in the hole of a
// big one to save material.
//
// A part counts as nested when all of it sits in one region of another part (inside the tag's
// outline, say) and none of its lines touch or cross the other part's lines. Two things follow:
//   - no overlap warning is needed: the parts share the space on purpose
//   - the nested part must be cut first. Once the region around it is cut free it can drop or
//     shift, and anything cut after that would land in the wrong place. So its lines count as
//     deeper than the region's outline when putting cuts in order (see cut-order.js).

import { applyTransform, boundingBox } from '../shapes/geometry.js';
import { pointInPolygon } from '../shapes/paths.js';
import { partTransform, placedSize } from './build-job.js';

/**
 * Finds which parts are nested inside which.
 * @param {Array<{part, pos, rot, mirror}>} placed the parts on the bed
 * @returns {Array<{inside: number, depth: number}>} for each part: the part it is nested in (its
 *   position in `placed`, or -1), and how many levels deeper its cuts count
 */
export function findNesting(placed) {
  // The box each part takes up on the sheet. Only parts whose box is inside another's need their
  // lines checked, so those are worked out only when needed (and then kept).
  const boxes = placed.map(({ part, pos, rot, mirror }) => {
    const [width, height] = placedSize(part, rot, mirror);
    return [pos[0], pos[1], pos[0] + width, pos[1] + height];
  });
  const outlines = [];
  const outlineOf = (i) => outlines[i] || (outlines[i] = sheetOutlines(placed[i]));
  const result = placed.map(() => ({ inside: -1, depth: 0 }));
  // Biggest parts first, so a container's own depth is known before the parts inside it.
  const order = placed.map((item, i) => i).sort((i, j) => area(boxes[j]) - area(boxes[i]));
  for (const inner of order) {
    let best = null;
    for (const outer of order) {
      if (outer === inner || !boxInside(boxes[inner], boxes[outer])) continue;
      const region = regionHolding(outlineOf(inner), outlineOf(outer));
      // Of several parts it is nested in, the smallest one is the one right around it.
      if (region && (!best || area(boxes[outer]) < area(boxes[best.outer]))) {
        best = { outer, regionDepth: region.depth };
      }
    }
    if (best) result[inner] = { inside: best.outer, depth: result[best.outer].depth + best.regionDepth + 1 };
  }
  return result;
}

// A part's lines on the sheet: each path's points and box. A picture has no lines, so its
// rectangle stands in for them.
function sheetOutlines({ part, pos, rot, mirror }) {
  const transform = partTransform(part, pos, rot, mirror);
  const toSheet = (points) => points.map((point) => applyTransform(transform, point));
  let paths = part.paths.map((path) => {
    const points = toSheet(path.poly);
    return { points, box: boundingBox(points), closed: path.closed, depth: path.depth };
  });
  if (part.image) {
    const [left, bottom, right, top] = part.bbox;
    const points = toSheet([
      [left, bottom],
      [right, bottom],
      [right, top],
      [left, top],
      [left, bottom],
    ]);
    paths = [...paths, { points, box: boundingBox(points), closed: true, depth: 0 }];
  }
  return { paths };
}

const area = (box) => Math.max(0, box[2] - box[0]) * Math.max(0, box[3] - box[1]);
const boxInside = (inner, outer) =>
  inner[0] >= outer[0] && inner[1] >= outer[1] && inner[2] <= outer[2] && inner[3] <= outer[3];
const boxesTouch = (a, b) => a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3];

// If every path of `inner` lies in the same region of `outer` without touching any of its lines,
// the closed path of `outer` that bounds that region (the innermost one around it). Otherwise null.
function regionHolding(inner, outer) {
  if (!inner.paths.length) return null;
  let region;
  for (const path of inner.paths) {
    const around = innermostAround(path.points[0], outer.paths);
    if (!around) return null; // outside the part's outline (in the notch of an L, say)
    if (region === undefined) region = around;
    else if (around !== region) return null; // spread over different regions
  }
  for (const innerPath of inner.paths) {
    for (const outerPath of outer.paths) {
      if (boxesTouch(innerPath.box, outerPath.box) && linesMeet(innerPath.points, outerPath.points))
        return null;
    }
  }
  return region;
}

// The deepest closed path that has `point` inside it.
function innermostAround(point, paths) {
  let found = null;
  for (const path of paths) {
    if (!path.closed || (found && path.depth <= found.depth)) continue;
    if (pointInPolygon(point, path.points)) found = path;
  }
  return found;
}

// True if any segment of one line touches or crosses any segment of the other.
function linesMeet(a, b) {
  for (let i = 1; i < a.length; i++) {
    for (let j = 1; j < b.length; j++) {
      if (segmentsMeet(a[i - 1], a[i], b[j - 1], b[j])) return true;
    }
  }
  return false;
}

// Which side of the line through p and q the point r is on: positive, negative, or 0 (on the line).
const side = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
const between = (p, q, r) =>
  Math.min(p[0], q[0]) <= r[0] &&
  r[0] <= Math.max(p[0], q[0]) &&
  Math.min(p[1], q[1]) <= r[1] &&
  r[1] <= Math.max(p[1], q[1]);

// True if segment p1–p2 touches or crosses segment q1–q2 (the standard test: each segment's ends
// are on opposite sides of the other, or an end lies on the other segment).
function segmentsMeet(p1, p2, q1, q2) {
  const d1 = side(q1, q2, p1);
  const d2 = side(q1, q2, p2);
  const d3 = side(p1, p2, q1);
  const d4 = side(p1, p2, q2);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return true;
  return (
    (d1 === 0 && between(q1, q2, p1)) ||
    (d2 === 0 && between(q1, q2, p2)) ||
    (d3 === 0 && between(p1, p2, q1)) ||
    (d4 === 0 && between(p1, p2, q2))
  );
}
