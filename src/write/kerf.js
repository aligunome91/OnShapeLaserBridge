// Fit compensation: moving cut lines so parts come out the size they were drawn.
//
// The laser burns away a thin strip of material, the "kerf", about as wide as its beam. The beam
// follows the drawn line, so half the kerf comes off each side: pieces come out smaller than drawn
// and holes come out bigger. To make up for it, each cut line is moved half the kerf away from the
// material being kept: the outside edge of a piece moves out, the edge of a hole moves in.
//
// Which is which is decided on the whole bed at once, by counting how many other closed cut lines
// surround each one: none (or two, four, ...) means it is the outside edge of a piece; one (or
// three, ...) means it is a hole in a piece. That works across parts too, so letters cut out of a
// tag (a separate text part placed on the tag) count as holes in the tag.
//
// Curves are turned into many short straight lines (never more than 0.01 mm off the curve) for
// this; laser software handles those as smoothly as curves.

import { boundingBox } from '../shapes/geometry.js';
import { pointInPolygon, subPoints } from '../shapes/paths.js';

const CURVE_TOLERANCE_MM = 0.01;

// A sharp outside corner moved outward would stick out in a long point; past this length
// (in multiples of the distance moved) the corner is cut off square instead.
const MAX_CORNER_STRETCH = 2;

/**
 * Moves every closed cut line by half the kerf, out for the edge of a piece and in for a hole.
 * @param {Array<{op, sub}>} items the lines to be lasered, on the sheet (see buildJob); changed in place
 * @param {number} kerfMm the kerf, in mm
 */
export function compensateKerf(items, kerfMm) {
  const cuts = items.filter((item) => item.op === 'cut' && item.sub.closed);
  const outlines = cuts.map((item) => {
    const points = subPoints(item.sub, CURVE_TOLERANCE_MM);
    return { item, points, box: boundingBox(points) };
  });
  for (const outline of outlines) {
    const probe = outline.points[0];
    let around = 0;
    for (const other of outlines) {
      if (other === outline || !inBox(probe, other.box)) continue;
      if (pointInPolygon(probe, other.points)) around++;
    }
    const outward = around % 2 === 0 ? kerfMm / 2 : -kerfMm / 2;
    outline.item.sub = offsetOutline(outline.points, outward);
  }
}

const inBox = (point, box) =>
  point[0] >= box[0] && point[0] <= box[2] && point[1] >= box[1] && point[1] <= box[3];

/**
 * A closed outline moved `distance` mm outward (a negative distance moves it inward), as a sub
 * made of straight lines.
 * @param {number[][]} points the outline's corners, in order (the last may repeat the first)
 */
export function offsetOutline(points, distance) {
  // Drop repeated points, including a last point that closes back onto the first.
  const corners = [];
  for (const point of points) {
    const last = corners[corners.length - 1];
    if (!last || Math.hypot(point[0] - last[0], point[1] - last[1]) > 1e-9) corners.push(point);
  }
  const closesOnFirst = () => {
    const last = corners[corners.length - 1];
    return Math.hypot(corners[0][0] - last[0], corners[0][1] - last[1]) <= 1e-6;
  };
  while (corners.length > 1 && closesOnFirst()) corners.pop();
  if (corners.length < 3)
    return { start: points[0], segs: points.slice(1).map((p) => ({ t: 'L', p })), closed: true };

  // Which way round the outline goes decides which side is "out" (the shoelace formula).
  let doubleArea = 0;
  corners.forEach((p, i) => {
    const q = corners[(i + 1) % corners.length];
    doubleArea += p[0] * q[1] - q[0] * p[1];
  });
  const turnSign = doubleArea > 0 ? 1 : -1;
  // The outward direction of the edge from p to q: square to it, on the outside.
  const outwardNormal = (p, q) => {
    const length = Math.hypot(q[0] - p[0], q[1] - p[1]);
    return [(turnSign * (q[1] - p[1])) / length, (-turnSign * (q[0] - p[0])) / length];
  };

  const moved = [];
  corners.forEach((corner, i) => {
    const previous = corners[(i - 1 + corners.length) % corners.length];
    const next = corners[(i + 1) % corners.length];
    const n1 = outwardNormal(previous, corner);
    const n2 = outwardNormal(corner, next);
    const cosine = n1[0] * n2[0] + n1[1] * n2[1]; // 1 = straight on, -1 = doubling back
    // The corner where the two moved edges meet ("miter"): along the average of the two normals.
    const stretch = 1 / Math.sqrt((1 + cosine) / 2 || 1e-12);
    const edgeIn = [corner[0] - previous[0], corner[1] - previous[1]];
    const edgeOut = [next[0] - corner[0], next[1] - corner[1]];
    const bendsOutward = turnSign * (edgeIn[0] * edgeOut[1] - edgeIn[1] * edgeOut[0]) > 0; // an outside corner
    const pointStickingOut = bendsOutward === distance > 0;
    if (pointStickingOut && stretch > MAX_CORNER_STRETCH) {
      // Square off a sharp corner instead of a long spike: one point off each edge.
      moved.push([corner[0] + n1[0] * distance, corner[1] + n1[1] * distance]);
      moved.push([corner[0] + n2[0] * distance, corner[1] + n2[1] * distance]);
    } else {
      const scale = distance / (1 + cosine || 1e-12);
      moved.push([corner[0] + (n1[0] + n2[0]) * scale, corner[1] + (n1[1] + n2[1]) * scale]);
    }
  });
  // End back where it started, like every closed outline.
  return { start: moved[0], segs: [...moved.slice(1), moved[0]].map((p) => ({ t: 'L', p })), closed: true };
}
