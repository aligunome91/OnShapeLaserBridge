// Basic geometry used everywhere else: points, transforms, and the four kinds of drawn shape.
//
// Words used in this code (see also src/README.md):
//
//   point      [x, y], two numbers in an array. Inside LaserBridge these are millimeters.
//
//   prim       ("primitive") one piece of drawing exactly as it came from the file:
//                line     { kind: 'line', a, b }                    from point a to point b
//                arc      { kind: 'arc', c, r, a0, sweep }          part of a circle: center c, radius r,
//                                                                   starting angle a0, going counterclockwise
//                                                                   for `sweep` radians (a full circle is TAU)
//                ellipse  { kind: 'ell', c, M, m, t0, sweep }       point at angle t is c + M·cos(t) + m·sin(t)
//                curve    { kind: 'bez', segs }                     a run of connected segs (below)
//              Every prim also has an id (which entity in the file it came from), a layer, and src
//              (the entity type in the file, like LINE or CIRCLE).
//
//   seg        ("segment") the smallest drawable piece: either a straight line [start, end] or a
//              cubic Bézier curve [start, control1, control2, end]. Every prim can be turned into segs.
//
//   transform  six numbers [a, b, c, d, e, f] that move, turn, flip, or scale points:
//                new x = a·x + c·y + e
//                new y = b·x + d·y + f
//              This is the same form PDF and SVG use, so transforms can be written to them directly.

/** A full turn in radians (2π). */
export const TAU = Math.PI * 2;

/** Straight-line distance between two points. */
export const distance = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);

/** The point a fraction t of the way from p to q (t = 0 gives p, t = 1 gives q). */
export const pointBetween = (p, q, t) => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];

// ---------- transforms

/** The transform that changes nothing. */
export const IDENTITY = [1, 0, 0, 1, 0, 0];

/** Moves a point by a transform. */
export const applyTransform = (t, point) => [
  t[0] * point[0] + t[2] * point[1] + t[4],
  t[1] * point[0] + t[3] * point[1] + t[5],
];

/**
 * Applies a transform to a direction (an arrow, not a place). Directions turn and stretch
 * but do not move, so the last two numbers of the transform are left out.
 */
export const transformDirection = (t, direction) => [
  t[0] * direction[0] + t[2] * direction[1],
  t[1] * direction[0] + t[3] * direction[1],
];

/**
 * Combines two transforms into one. The result does `second` first, then `first`
 * (read it right to left, like f(g(x)) in math class).
 */
export const combineTransforms = (first, second) => [
  first[0] * second[0] + first[2] * second[1],
  first[1] * second[0] + first[3] * second[1],
  first[0] * second[2] + first[2] * second[3],
  first[1] * second[2] + first[3] * second[3],
  first[0] * second[4] + first[2] * second[5] + first[4],
  first[1] * second[4] + first[3] * second[5] + first[5],
];

/** A transform that makes everything `factor` times bigger, measured from 0, 0. */
export const scaleTransform = (factor) => [factor, 0, 0, factor, 0, 0];

// ---------- prims

/** True for a circle or ellipse that goes all the way around. */
export const isFullLoop = (prim) => (prim.kind === 'arc' || prim.kind === 'ell') && prim.sweep >= TAU - 1e-9;

// An arc is an ellipse whose two axes are equal, so both can be described the same way:
// center c, axis vectors M and m, starting angle t0.
const ellipseAxes = (prim) =>
  prim.kind === 'arc'
    ? { c: prim.c, M: [prim.r, 0], m: [0, prim.r], t0: prim.a0 }
    : { c: prim.c, M: prim.M, m: prim.m, t0: prim.t0 };

const pointOnEllipse = (axes, angle) => [
  axes.c[0] + axes.M[0] * Math.cos(angle) + axes.m[0] * Math.sin(angle),
  axes.c[1] + axes.M[1] * Math.cos(angle) + axes.m[1] * Math.sin(angle),
];

/** Where a prim starts. */
export function primStart(prim) {
  if (prim.kind === 'line') return prim.a;
  if (prim.kind === 'bez') return prim.segs[0][0];
  const axes = ellipseAxes(prim);
  return pointOnEllipse(axes, axes.t0);
}

/** Where a prim ends. */
export function primEnd(prim) {
  if (prim.kind === 'line') return prim.b;
  if (prim.kind === 'bez') {
    const lastSeg = prim.segs[prim.segs.length - 1];
    return lastSeg[lastSeg.length - 1];
  }
  const axes = ellipseAxes(prim);
  return pointOnEllipse(axes, axes.t0 + prim.sweep);
}

// A Bézier curve can only imitate a circle, not match it exactly. The error grows quickly with
// the angle each curve covers, so this finds how many pieces keep the error under maxError (mm).
function piecesNeededForArc(sweep, radius, maxError) {
  let pieces = Math.max(1, Math.ceil(sweep / (Math.PI / 2) - 1e-9)); // at least one per quarter turn
  for (; pieces < 4096; pieces++) {
    const quarterOfPieceAngle = sweep / pieces / 4;
    // Known formula for how far a cubic Bézier strays from a circular arc.
    const error =
      (radius * (2 / 27) * Math.sin(quarterOfPieceAngle) ** 6) / Math.cos(quarterOfPieceAngle) ** 2;
    if (error <= maxError) break;
  }
  return pieces;
}

// Cubic Bézier curves that trace an arc or ellipse to within 0.002 mm.
function ellipseAsCurves(prim) {
  const axes = ellipseAxes(prim);
  const radius = Math.max(Math.hypot(axes.M[0], axes.M[1]), Math.hypot(axes.m[0], axes.m[1]));
  const pieces = piecesNeededForArc(prim.sweep, radius, 0.002);
  const step = prim.sweep / pieces;
  // How far the control points sit from the ends, for a circle of radius 1 (standard formula).
  const handle = (4 / 3) * Math.tan(step / 4);
  // Turns a point on a circle of radius 1 into the matching point on this ellipse.
  const onEllipse = (x, y) => [
    axes.c[0] + axes.M[0] * x + axes.m[0] * y,
    axes.c[1] + axes.M[1] * x + axes.m[1] * y,
  ];
  const curves = [];
  for (let i = 0; i < pieces; i++) {
    const from = axes.t0 + step * i;
    const to = from + step;
    const cosFrom = Math.cos(from);
    const sinFrom = Math.sin(from);
    const cosTo = Math.cos(to);
    const sinTo = Math.sin(to);
    curves.push([
      onEllipse(cosFrom, sinFrom),
      onEllipse(cosFrom - handle * sinFrom, sinFrom + handle * cosFrom),
      onEllipse(cosTo + handle * sinTo, sinTo - handle * cosTo),
      onEllipse(cosTo, sinTo),
    ]);
  }
  return curves;
}

/**
 * A prim as a list of segs (straight lines and Bézier curves), ready to draw.
 * @param {object} prim
 * @param {boolean} [reversed] true to list them from the prim's end back to its start
 */
export function primSegs(prim, reversed = false) {
  let segs;
  if (prim.kind === 'line') segs = [[prim.a, prim.b]];
  else if (prim.kind === 'bez') segs = prim.segs;
  else segs = ellipseAsCurves(prim);
  if (!reversed) return segs;
  return segs.map((seg) => seg.slice().reverse()).reverse();
}

/** The point a fraction t (0 to 1) of the way along a seg. */
export function pointOnSeg(seg, t) {
  if (seg.length === 2) return pointBetween(seg[0], seg[1], t);
  // Cubic Bézier formula: a weighted mix of the four points.
  const u = 1 - t;
  const w0 = u * u * u;
  const w1 = 3 * u * u * t;
  const w2 = 3 * u * t * t;
  const w3 = t * t * t;
  return [
    w0 * seg[0][0] + w1 * seg[1][0] + w2 * seg[2][0] + w3 * seg[3][0],
    w0 * seg[0][1] + w1 * seg[1][1] + w2 * seg[2][1] + w3 * seg[3][1],
  ];
}

/**
 * Adds points along a seg to `out`, close enough together that the straight lines between them
 * stay within `tolerance` (mm) of the true curve. The seg's first point is not added (the
 * previous seg already ended there).
 */
export function flattenSeg(seg, tolerance, out) {
  if (seg.length === 2) {
    out.push(seg[1]);
    return;
  }
  // How sharply the curve bends decides how many points it needs.
  const bend = Math.max(
    Math.hypot(seg[0][0] - 2 * seg[1][0] + seg[2][0], seg[0][1] - 2 * seg[1][1] + seg[2][1]),
    Math.hypot(seg[1][0] - 2 * seg[2][0] + seg[3][0], seg[1][1] - 2 * seg[2][1] + seg[3][1]),
  );
  const count = Math.max(1, Math.ceil(Math.sqrt((0.75 * bend) / tolerance)));
  for (let i = 1; i <= count; i++) out.push(pointOnSeg(seg, i / count));
}

/** A run of segs as a list of points (a "polyline") within `tolerance` of the true shape. */
export function flattenSegs(segs, tolerance) {
  const points = [segs[0][0]];
  for (const seg of segs) flattenSeg(seg, tolerance, points);
  return points;
}

/** Total length of a polyline (the sum of the gaps between its points). */
export function polylineLength(points) {
  let length = 0;
  for (let i = 1; i < points.length; i++) length += distance(points[i - 1], points[i]);
  return length;
}

/** Length of a prim, in the same units as its points. */
export function primLength(prim) {
  if (prim.kind === 'line') return distance(prim.a, prim.b);
  if (prim.kind === 'arc') return prim.r * prim.sweep;
  return polylineLength(flattenSegs(primSegs(prim), 0.01));
}

/** The point a fraction (0 to 1) of the way along a polyline, measured by length. */
export function pointAlongPolyline(points, fraction) {
  const total = polylineLength(points);
  let remaining = total * fraction;
  for (let i = 1; i < points.length; i++) {
    const stepLength = distance(points[i - 1], points[i]);
    if (remaining <= stepLength || i === points.length - 1) {
      return stepLength === 0
        ? points[i]
        : pointBetween(points[i - 1], points[i], Math.min(1, remaining / stepLength));
    }
    remaining -= stepLength;
  }
  return points[points.length - 1];
}

/** A copy of a prim moved by a transform. Keeps its id, layer, and src. */
export function transformPrim(prim, t) {
  const labels = { id: prim.id, layer: prim.layer, src: prim.src };
  if (prim.kind === 'line') {
    return { ...labels, kind: 'line', a: applyTransform(t, prim.a), b: applyTransform(t, prim.b) };
  }
  if (prim.kind === 'bez') {
    return {
      ...labels,
      kind: 'bez',
      segs: prim.segs.map((seg) => seg.map((point) => applyTransform(t, point))),
    };
  }
  if (prim.kind === 'ell') {
    return {
      ...labels,
      kind: 'ell',
      c: applyTransform(t, prim.c),
      M: transformDirection(t, prim.M),
      m: transformDirection(t, prim.m),
      t0: prim.t0,
      sweep: prim.sweep,
    };
  }

  // An arc. It stays a circle only if the transform stretches every direction equally (it may
  // still turn or mirror it). Otherwise the circle becomes an ellipse.
  const xStretchSquared = t[0] * t[0] + t[1] * t[1];
  const yStretchSquared = t[2] * t[2] + t[3] * t[3];
  const skew = t[0] * t[2] + t[1] * t[3];
  const largest = Math.max(xStretchSquared, yStretchSquared);
  const staysCircle =
    Math.abs(xStretchSquared - yStretchSquared) <= 1e-12 * largest && Math.abs(skew) <= 1e-12 * largest;
  if (!staysCircle) {
    return {
      ...labels,
      kind: 'ell',
      c: applyTransform(t, prim.c),
      M: transformDirection(t, [prim.r, 0]),
      m: transformDirection(t, [0, prim.r]),
      t0: prim.a0,
      sweep: prim.sweep,
    };
  }
  // Arcs always run counterclockwise. A mirror flips the direction, so the old end becomes the new start.
  const mirrored = t[0] * t[3] - t[1] * t[2] < 0;
  const startAngle = mirrored ? prim.a0 + prim.sweep : prim.a0;
  const startDirection = transformDirection(t, [Math.cos(startAngle), Math.sin(startAngle)]);
  let a0 = Math.atan2(startDirection[1], startDirection[0]);
  if (a0 < 0) a0 += TAU;
  return {
    ...labels,
    kind: 'arc',
    c: applyTransform(t, prim.c),
    r: prim.r * Math.sqrt(xStretchSquared),
    a0,
    sweep: prim.sweep,
  };
}

/**
 * The smallest box around some points, as [left, bottom, right, top] (smallest x, smallest y,
 * largest x, largest y). Pass an existing box to grow it instead of starting a new one.
 */
export function boundingBox(points, box = [Infinity, Infinity, -Infinity, -Infinity]) {
  for (const point of points) {
    if (point[0] < box[0]) box[0] = point[0];
    if (point[1] < box[1]) box[1] = point[1];
    if (point[0] > box[2]) box[2] = point[0];
    if (point[1] > box[3]) box[3] = point[1];
  }
  return box;
}

/**
 * A quick way to find things near a point without checking every item. The page is divided
 * into square cells; each item is filed under the cell its point falls in. Looking up a point
 * checks only its own cell and the eight around it.
 */
export class PointGrid {
  /** @param {number} cellSize width of each square cell */
  constructor(cellSize) {
    this.cellSize = cellSize;
    this.cells = new Map();
  }

  // One number per cell, so cells can be kept in a Map.
  cellKey(column, row) {
    return column * 2097151 + row;
  }

  /** Files `item` under the cell that `point` falls in. */
  insert(point, item) {
    const key = this.cellKey(Math.floor(point[0] / this.cellSize), Math.floor(point[1] / this.cellSize));
    const list = this.cells.get(key);
    if (list) list.push(item);
    else this.cells.set(key, [item]);
  }

  /** Every item in the 3 × 3 block of cells around `point`. */
  near(point) {
    const column = Math.floor(point[0] / this.cellSize);
    const row = Math.floor(point[1] / this.cellSize);
    const found = [];
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const list = this.cells.get(this.cellKey(column + dx, row + dy));
        if (list) for (const item of list) found.push(item);
      }
    }
    return found;
  }
}
