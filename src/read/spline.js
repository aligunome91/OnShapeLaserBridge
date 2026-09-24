// Turns a DXF SPLINE (a smooth "B-spline" curve, as CAD programs store it) into segs:
// Bézier curves where that can be done exactly, or short straight lines where it cannot.
//
// A B-spline is described by control points (which pull the curve toward them), a degree
// (1 = straight lines, 2 = gentle curves, 3 = the usual smooth curve), and knots (numbers that
// say where one piece of the curve hands over to the next). Some splines also have weights,
// which let a control point pull harder; those are called "rational".

import { distance, pointBetween } from '../shapes/geometry.js';

// The "blossom" is the standard building block for working with B-splines. Given one piece of
// the curve (the knot span `span`) and `degree` input numbers, it mixes the nearby control
// points together step by step. With every input equal to u, the answer is simply the point on
// the curve at u (this is de Boor's method). With a mix of the span's start and end values,
// the answers are that piece's Bézier control points.
function blossom(controlPoints, knots, degree, span, inputs) {
  const mixed = [];
  for (let j = 0; j <= degree; j++) mixed[j] = controlPoints[span - degree + j];
  for (let round = 1; round <= degree; round++) {
    for (let j = degree; j >= round; j--) {
      const low = knots[span - degree + j];
      const high = knots[span + j - round + 1];
      const fraction = high === low ? 0 : (inputs[round - 1] - low) / (high - low);
      mixed[j] = pointBetween(mixed[j - 1], mixed[j], fraction);
    }
  }
  return mixed[degree];
}

/**
 * The point on a B-spline at parameter u.
 * @param {number[][]} controlPoints
 * @param {number[]} knots
 * @param {number} degree
 * @param {number} u where along the curve, in knot values
 * @param {number[] | null} [weights] only for rational splines
 */
export function evalSpline(controlPoints, knots, degree, u, weights) {
  const lastIndex = controlPoints.length - 1;
  // Find which piece of the curve u falls in.
  let span = degree;
  while (span < lastIndex && u >= knots[span + 1]) span++;
  const inputs = new Array(degree).fill(u);
  if (!weights) return blossom(controlPoints, knots, degree, span, inputs);

  // Rational: multiply each point by its weight, work out the curve, then divide the weight back
  // out. Done one axis at a time, each paired with its weight.
  const weightedX = controlPoints.map((point, k) => [point[0] * weights[k], weights[k]]);
  const weightedY = controlPoints.map((point, k) => [point[1] * weights[k], weights[k]]);
  const x = blossom(weightedX, knots, degree, span, inputs);
  const y = blossom(weightedY, knots, degree, span, inputs);
  return [x[0] / x[1], y[0] / y[1]];
}

// Adds points along curve f between t0 and t1 to `out`, halving the stretch again and again
// until the straight line between neighboring points stays within `tolerance` of the curve.
function addPointsAlongCurve(f, t0, t1, point0, point1, tolerance, depth, out) {
  const tMiddle = (t0 + t1) / 2;
  const curveMiddle = f(tMiddle);
  const straightMiddle = pointBetween(point0, point1, 0.5);
  if (depth < 12 && distance(curveMiddle, straightMiddle) > tolerance) {
    addPointsAlongCurve(f, t0, tMiddle, point0, curveMiddle, tolerance, depth + 1, out);
    addPointsAlongCurve(f, tMiddle, t1, curveMiddle, point1, tolerance, depth + 1, out);
  } else {
    out.push(curveMiddle, point1);
  }
}

/**
 * Converts a spline to segs.
 * @param {object} spline
 * @param {number} spline.degree
 * @param {number[]} spline.knots
 * @param {number[][]} spline.ctrl control points
 * @param {number[]} spline.weights empty unless the spline is rational
 * @param {number[][]} spline.fit fit points (points the curve passes through), used only when
 *   there are no control points
 * @returns {{ segs: number[][][], exact: boolean } | null} the segs, and whether they match the
 *   curve exactly; null if the data cannot be used
 */
export function splineToSegs({ degree, knots, ctrl: controlPoints, weights, fit: fitPoints }) {
  // No control points, only points the curve passes through: join them with straight lines.
  if (!controlPoints.length && fitPoints && fitPoints.length > 1) {
    const segs = [];
    for (let i = 1; i < fitPoints.length; i++) segs.push([fitPoints[i - 1], fitPoints[i]]);
    return { segs, exact: false };
  }
  // A proper spline has exactly (control points + degree + 1) knots.
  if (degree < 1 || controlPoints.length < degree + 1 || knots.length !== controlPoints.length + degree + 1) {
    return null;
  }
  // Weights only matter if they are not all the same.
  const rational =
    weights &&
    weights.length === controlPoints.length &&
    weights.some((weight) => Math.abs(weight - weights[0]) > 1e-12);
  const lastIndex = controlPoints.length - 1;
  const segs = [];

  // Degree 1 to 3 without weights: each piece converts exactly into one line or cubic Bézier.
  if (!rational && degree <= 3) {
    for (let span = degree; span <= lastIndex; span++) {
      const spanStart = knots[span];
      const spanEnd = knots[span + 1];
      if (!(spanEnd > spanStart)) continue; // a zero-length piece
      const bezierPoints = [];
      for (let j = 0; j <= degree; j++) {
        const inputs = [];
        for (let k = 0; k < degree - j; k++) inputs.push(spanStart);
        for (let k = 0; k < j; k++) inputs.push(spanEnd);
        bezierPoints.push(blossom(controlPoints, knots, degree, span, inputs));
      }
      if (degree === 1) segs.push([bezierPoints[0], bezierPoints[1]]);
      else if (degree === 2) {
        // A degree-2 curve written as the equivalent cubic (standard conversion).
        segs.push([
          bezierPoints[0],
          pointBetween(bezierPoints[0], bezierPoints[1], 2 / 3),
          pointBetween(bezierPoints[2], bezierPoints[1], 2 / 3),
          bezierPoints[2],
        ]);
      } else segs.push(bezierPoints);
    }
    return segs.length ? { segs, exact: true } : null;
  }

  // Rational or higher degree: short straight lines within 0.005 mm of the curve.
  const usedWeights = rational ? weights : null;
  const curveAt = (u) => evalSpline(controlPoints, knots, degree, u, usedWeights);
  for (let span = degree; span <= lastIndex; span++) {
    const spanStart = knots[span];
    const spanEnd = knots[span + 1];
    if (!(spanEnd > spanStart)) continue;
    const points = [curveAt(spanStart)];
    const parts = 4;
    for (let k = 0; k < parts; k++) {
      const from = spanStart + ((spanEnd - spanStart) * k) / parts;
      const to = spanStart + ((spanEnd - spanStart) * (k + 1)) / parts;
      // At the very end of the span, stop a hair short so the point is still read from this
      // piece of the curve rather than the next.
      const endPoint = curveAt(Math.min(to, spanEnd - (k === parts - 1 ? 1e-12 * (spanEnd - spanStart) : 0)));
      addPointsAlongCurve(curveAt, from, to, points[points.length - 1], endPoint, 0.005, 0, points);
    }
    for (let k = 1; k < points.length; k++) {
      if (distance(points[k - 1], points[k]) > 0) segs.push([points[k - 1], points[k]]);
    }
  }
  return segs.length ? { segs, exact: false } : null;
}
