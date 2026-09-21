// B-spline (DXF SPLINE) to Bézier segments.

import { dist, lerp } from './geom.js';

// Blossom of a non-rational B-spline on knot span i, evaluated at args (length = degree).
// With all args equal to u this is ordinary de Boor evaluation.
function blossom(ctrl, knots, p, i, args) {
  const d = [];
  for (let j = 0; j <= p; j++) d[j] = ctrl[i - p + j];
  for (let r = 1; r <= p; r++) {
    for (let j = p; j >= r; j--) {
      const lo = knots[i - p + j], hi = knots[i + j - r + 1];
      const a = hi === lo ? 0 : (args[r - 1] - lo) / (hi - lo);
      d[j] = lerp(d[j - 1], d[j], a);
    }
  }
  return d[p];
}

export function evalSpline(ctrl, knots, p, u, weights) {
  const n = ctrl.length - 1;
  let i = p;
  while (i < n && u >= knots[i + 1]) i++;
  const args = new Array(p).fill(u);
  if (!weights) return blossom(ctrl, knots, p, i, args);
  // Rational: evaluate in homogeneous coordinates, one axis pair at a time.
  const hx = ctrl.map((c, k) => [c[0] * weights[k], weights[k]]);
  const hy = ctrl.map((c, k) => [c[1] * weights[k], weights[k]]);
  const X = blossom(hx, knots, p, i, args), Y = blossom(hy, knots, p, i, args);
  return [X[0] / X[1], Y[0] / Y[1]];
}

function adaptive(f, t0, t1, p0, p1, tol, depth, out) {
  const tm = (t0 + t1) / 2, pm = f(tm);
  const mid = lerp(p0, p1, 0.5);
  if (depth < 12 && dist(pm, mid) > tol) {
    adaptive(f, t0, tm, p0, pm, tol, depth + 1, out);
    adaptive(f, tm, t1, pm, p1, tol, depth + 1, out);
  } else {
    out.push(pm, p1);
  }
}

// Returns an array of segs ([p0,p1] lines or [p0..p3] cubics), or null if the data is unusable.
// exact: true when the conversion has no approximation error.
export function splineToSegs({ degree: p, knots, ctrl, weights, fit }) {
  if (!ctrl.length && fit && fit.length > 1) {
    const segs = [];
    for (let i = 1; i < fit.length; i++) segs.push([fit[i - 1], fit[i]]);
    return { segs, exact: false };
  }
  if (p < 1 || ctrl.length < p + 1 || knots.length !== ctrl.length + p + 1) return null;
  const rational = weights && weights.length === ctrl.length && weights.some((w) => Math.abs(w - weights[0]) > 1e-12);
  const n = ctrl.length - 1;
  const segs = [];

  if (!rational && p <= 3) {
    for (let i = p; i <= n; i++) {
      const u0 = knots[i], u1 = knots[i + 1];
      if (!(u1 > u0)) continue;
      const b = [];
      for (let j = 0; j <= p; j++) {
        const args = [];
        for (let k = 0; k < p - j; k++) args.push(u0);
        for (let k = 0; k < j; k++) args.push(u1);
        b.push(blossom(ctrl, knots, p, i, args));
      }
      if (p === 1) segs.push([b[0], b[1]]);
      else if (p === 2) segs.push([b[0], lerp(b[0], b[1], 2 / 3), lerp(b[2], b[1], 2 / 3), b[2]]);
      else segs.push(b);
    }
    return segs.length ? { segs, exact: true } : null;
  }

  // Rational or high degree: polyline within 0.005 mm of the curve.
  const w = rational ? weights : null;
  const f = (u) => evalSpline(ctrl, knots, p, u, w);
  for (let i = p; i <= n; i++) {
    const u0 = knots[i], u1 = knots[i + 1];
    if (!(u1 > u0)) continue;
    const pts = [f(u0)];
    const parts = 4;
    for (let k = 0; k < parts; k++) {
      const a = u0 + ((u1 - u0) * k) / parts, b = u0 + ((u1 - u0) * (k + 1)) / parts;
      adaptive(f, a, b, pts[pts.length - 1], f(Math.min(b, u1 - (k === parts - 1 ? 1e-12 * (u1 - u0) : 0))), 0.005, 0, pts);
    }
    for (let k = 1; k < pts.length; k++) if (dist(pts[k - 1], pts[k]) > 0) segs.push([pts[k - 1], pts[k]]);
  }
  return segs.length ? { segs, exact: false } : null;
}
