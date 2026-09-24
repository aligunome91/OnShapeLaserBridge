// Drawn paths ("subs") and a few measurements on them.
//
// A "sub" (short for subpath, the name PDF uses) is one continuous line the laser can follow
// without lifting: { start, segs, closed }.
//   start    the first point
//   segs     the pieces that follow, each ending where the next begins:
//              { t: 'L', p }              a straight line to point p
//              { t: 'C', c1, c2, p }      a Bézier curve to point p, bent toward c1 and c2
//   closed   true if the path comes back around to its start (a loop, like a circle or a hole)
//
// join-lines.js builds subs from prims; the preview, PDF, and SVG all draw subs.

import { distance, primSegs, flattenSeg, applyTransform } from './geometry.js';

/**
 * Line ends closer than this (mm) count as the same point. Ends further apart than this, but
 * still joined, get a short straight "bridge" line between them.
 */
export const SNAP = 0.01;

/**
 * Builds one sub from a chain of prims.
 * @param {Array<{prim: number, rev: boolean}>} items which prims, in order, and whether each runs backward
 * @param {Array} prims all the prims of the part
 * @param {boolean} closed whether the chain loops back to its start
 * @returns {{start, segs, closed, bridges: number}} bridges counts the short lines added to close gaps
 */
export function buildSub(items, prims, closed) {
  let start = null;
  let current = null; // where the path has reached so far
  let bridges = 0;
  const segs = [];
  for (const item of items) {
    const primPieces = primSegs(prims[item.prim], item.rev);
    const pieceStart = primPieces[0][0];
    if (!current) {
      start = pieceStart;
      current = pieceStart;
    } else if (distance(current, pieceStart) > SNAP) {
      // The ends were joined but do not quite touch: draw a short line across the gap.
      segs.push({ t: 'L', p: pieceStart, bridge: true });
      bridges++;
    }
    for (const piece of primPieces) {
      if (piece.length === 2) segs.push({ t: 'L', p: piece[1] });
      else segs.push({ t: 'C', c1: piece[1], c2: piece[2], p: piece[3] });
      current = piece[piece.length - 1];
    }
  }
  if (closed && distance(current, start) > SNAP) {
    segs.push({ t: 'L', p: start, bridge: true });
    bridges++;
  }
  return { start, segs, closed, bridges };
}

/** Where a sub ends. */
export const subEnd = (sub) => (sub.segs.length ? sub.segs[sub.segs.length - 1].p : sub.start);

/** A sub as a list of points, with curves broken into short straight steps within `tolerance`. */
export function subPoints(sub, tolerance) {
  const points = [sub.start];
  let current = sub.start;
  for (const seg of sub.segs) {
    if (seg.t === 'L') points.push(seg.p);
    else flattenSeg([current, seg.c1, seg.c2, seg.p], tolerance, points);
    current = seg.p;
  }
  return points;
}

/** The same sub traced in the opposite direction (the laser can start an open line from either end). */
export function reverseSub(sub) {
  // Every point where one seg ends and the next begins, in order.
  const corners = [sub.start, ...sub.segs.map((seg) => seg.p)];
  const segs = [];
  for (let i = sub.segs.length - 1; i >= 0; i--) {
    const seg = sub.segs[i];
    const goingTo = corners[i];
    // A curve backward swaps its two control points.
    segs.push(seg.t === 'L' ? { t: 'L', p: goingTo } : { t: 'C', c1: seg.c2, c2: seg.c1, p: goingTo });
  }
  return { ...sub, start: corners[corners.length - 1], segs };
}

/** A copy of a sub moved by a transform (see geometry.js). */
export function transformSub(sub, t) {
  return {
    ...sub,
    start: applyTransform(t, sub.start),
    segs: sub.segs.map((seg) =>
      seg.t === 'L'
        ? { ...seg, p: applyTransform(t, seg.p) }
        : {
            ...seg,
            c1: applyTransform(t, seg.c1),
            c2: applyTransform(t, seg.c2),
            p: applyTransform(t, seg.p),
          },
    ),
  };
}

/** The area inside a closed list of points (the "shoelace formula"). */
export function polygonArea(points) {
  let twiceArea = 0;
  for (let i = 0, previous = points.length - 1; i < points.length; previous = i++) {
    twiceArea += points[previous][0] * points[i][1] - points[i][0] * points[previous][1];
  }
  return Math.abs(twiceArea) / 2;
}

/**
 * True if `point` is inside the closed shape `points`. Imagine a ray going right from the
 * point: each time it crosses the outline it goes in or out, so an odd number of crossings
 * means inside.
 */
export function pointInPolygon(point, points) {
  let inside = false;
  for (let i = 0, previous = points.length - 1; i < points.length; previous = i++) {
    const a = points[i];
    const b = points[previous];
    const edgeSpansPointHeight = a[1] > point[1] !== b[1] > point[1];
    if (edgeSpansPointHeight && point[0] < ((b[0] - a[0]) * (point[1] - a[1])) / (b[1] - a[1]) + a[0]) {
      inside = !inside;
    }
  }
  return inside;
}
