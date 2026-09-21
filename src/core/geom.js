// Geometry primitives. All coordinates are [x, y] arrays.
//
// A "prim" is one piece of source geometry:
//   line: { kind:'line', a, b }
//   arc:  { kind:'arc', c, r, a0, sweep }        counter-clockwise, sweep in (0, TAU]
//   ell:  { kind:'ell', c, M, m, t0, sweep }     point(t) = c + M cos t + m sin t
//   bez:  { kind:'bez', segs }                   contiguous segs; each is [p0,p1] or [p0,p1,p2,p3]
// plus id, layer, src on every prim.
//
// A "seg" is a 2-point line or a 4-point cubic Bézier.

export const TAU = Math.PI * 2;

export const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
export const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

// Affine transform T = [a, b, c, d, e, f]:  x' = a x + c y + e,  y' = b x + d y + f
export const IDENTITY = [1, 0, 0, 1, 0, 0];
export const applyT = (T, p) => [T[0] * p[0] + T[2] * p[1] + T[4], T[1] * p[0] + T[3] * p[1] + T[5]];
export const applyL = (T, v) => [T[0] * v[0] + T[2] * v[1], T[1] * v[0] + T[3] * v[1]];
// mulT(A, B) applies B first, then A.
export const mulT = (A, B) => [
  A[0] * B[0] + A[2] * B[1], A[1] * B[0] + A[3] * B[1],
  A[0] * B[2] + A[2] * B[3], A[1] * B[2] + A[3] * B[3],
  A[0] * B[4] + A[2] * B[5] + A[4], A[1] * B[4] + A[3] * B[5] + A[5],
];
export const scaleT = (s) => [s, 0, 0, s, 0, 0];

export const isFull = (p) => (p.kind === 'arc' || p.kind === 'ell') && p.sweep >= TAU - 1e-9;

const frame = (p) => (p.kind === 'arc' ? { c: p.c, M: [p.r, 0], m: [0, p.r], t0: p.a0 } : { c: p.c, M: p.M, m: p.m, t0: p.t0 });
const framePoint = (f, t) => [
  f.c[0] + f.M[0] * Math.cos(t) + f.m[0] * Math.sin(t),
  f.c[1] + f.M[1] * Math.cos(t) + f.m[1] * Math.sin(t),
];

export function primStart(p) {
  if (p.kind === 'line') return p.a;
  if (p.kind === 'bez') return p.segs[0][0];
  const f = frame(p);
  return framePoint(f, f.t0);
}

export function primEnd(p) {
  if (p.kind === 'line') return p.b;
  if (p.kind === 'bez') { const s = p.segs[p.segs.length - 1]; return s[s.length - 1]; }
  const f = frame(p);
  return framePoint(f, f.t0 + p.sweep);
}

// Largest angle per cubic so that a circle of radius r is approximated within maxErr.
function arcPieces(sweep, r, maxErr) {
  let n = Math.max(1, Math.ceil(sweep / (Math.PI / 2) - 1e-9));
  for (; n < 4096; n++) {
    const q = sweep / n / 4;
    const err = r * (2 / 27) * Math.sin(q) ** 6 / Math.cos(q) ** 2;
    if (err <= maxErr) break;
  }
  return n;
}

// Cubic Béziers for an arc or ellipse prim. Error under 0.002 mm.
function frameCubics(p) {
  const f = frame(p);
  const r = Math.max(Math.hypot(f.M[0], f.M[1]), Math.hypot(f.m[0], f.m[1]));
  const n = arcPieces(p.sweep, r, 0.002);
  const step = p.sweep / n;
  const k = (4 / 3) * Math.tan(step / 4);
  const map = (x, y) => [f.c[0] + f.M[0] * x + f.m[0] * y, f.c[1] + f.M[1] * x + f.m[1] * y];
  const out = [];
  for (let i = 0; i < n; i++) {
    const a = f.t0 + step * i, b = a + step;
    const ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b);
    out.push([map(ca, sa), map(ca - k * sa, sa + k * ca), map(cb + k * sb, sb - k * cb), map(cb, sb)]);
  }
  return out;
}

export function primSegs(p, reversed = false) {
  let segs;
  if (p.kind === 'line') segs = [[p.a, p.b]];
  else if (p.kind === 'bez') segs = p.segs;
  else segs = frameCubics(p);
  if (!reversed) return segs;
  return segs.map((s) => s.slice().reverse()).reverse();
}

export function segPoint(s, t) {
  if (s.length === 2) return lerp(s[0], s[1], t);
  const u = 1 - t;
  const a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t;
  return [
    a * s[0][0] + b * s[1][0] + c * s[2][0] + d * s[3][0],
    a * s[0][1] + b * s[1][1] + c * s[2][1] + d * s[3][1],
  ];
}

// Points along a seg, excluding its first point. Chord error under tol.
export function flattenSeg(s, tol, out) {
  if (s.length === 2) { out.push(s[1]); return; }
  const dd = Math.max(
    Math.hypot(s[0][0] - 2 * s[1][0] + s[2][0], s[0][1] - 2 * s[1][1] + s[2][1]),
    Math.hypot(s[1][0] - 2 * s[2][0] + s[3][0], s[1][1] - 2 * s[2][1] + s[3][1]),
  );
  const n = Math.max(1, Math.ceil(Math.sqrt((0.75 * dd) / tol)));
  for (let i = 1; i <= n; i++) out.push(segPoint(s, i / n));
}

export function flattenSegs(segs, tol) {
  const out = [segs[0][0]];
  for (const s of segs) flattenSeg(s, tol, out);
  return out;
}

export function polyLength(pts) {
  let L = 0;
  for (let i = 1; i < pts.length; i++) L += dist(pts[i - 1], pts[i]);
  return L;
}

export function primLength(p) {
  if (p.kind === 'line') return dist(p.a, p.b);
  if (p.kind === 'arc') return p.r * p.sweep;
  return polyLength(flattenSegs(primSegs(p), 0.01));
}

// Point at a fraction (0..1) of a polyline's length.
export function polyPointAt(pts, frac) {
  const total = polyLength(pts);
  let want = total * frac;
  for (let i = 1; i < pts.length; i++) {
    const d = dist(pts[i - 1], pts[i]);
    if (want <= d || i === pts.length - 1) return d === 0 ? pts[i] : lerp(pts[i - 1], pts[i], Math.min(1, want / d));
    want -= d;
  }
  return pts[pts.length - 1];
}

export function transformPrim(p, T) {
  const base = { id: p.id, layer: p.layer, src: p.src };
  if (p.kind === 'line') return { ...base, kind: 'line', a: applyT(T, p.a), b: applyT(T, p.b) };
  if (p.kind === 'bez') return { ...base, kind: 'bez', segs: p.segs.map((s) => s.map((q) => applyT(T, q))) };
  if (p.kind === 'ell') return { ...base, kind: 'ell', c: applyT(T, p.c), M: applyL(T, p.M), m: applyL(T, p.m), t0: p.t0, sweep: p.sweep };
  // arc: stays an arc under a similarity (uniform scale, rotation, mirror); otherwise becomes an ellipse.
  const sx2 = T[0] * T[0] + T[1] * T[1], sy2 = T[2] * T[2] + T[3] * T[3];
  const dot = T[0] * T[2] + T[1] * T[3];
  const similar = Math.abs(sx2 - sy2) <= 1e-12 * Math.max(sx2, sy2) && Math.abs(dot) <= 1e-12 * Math.max(sx2, sy2);
  if (!similar) {
    return { ...base, kind: 'ell', c: applyT(T, p.c), M: applyL(T, [p.r, 0]), m: applyL(T, [0, p.r]), t0: p.a0, sweep: p.sweep };
  }
  const det = T[0] * T[3] - T[1] * T[2];
  const from = det < 0 ? p.a0 + p.sweep : p.a0; // a mirror reverses direction, so start from the old end
  const v = applyL(T, [Math.cos(from), Math.sin(from)]);
  let a0 = Math.atan2(v[1], v[0]);
  if (a0 < 0) a0 += TAU;
  return { ...base, kind: 'arc', c: applyT(T, p.c), r: p.r * Math.sqrt(sx2), a0, sweep: p.sweep };
}

export function bboxOfPoints(pts, box = [Infinity, Infinity, -Infinity, -Infinity]) {
  for (const q of pts) {
    if (q[0] < box[0]) box[0] = q[0];
    if (q[1] < box[1]) box[1] = q[1];
    if (q[0] > box[2]) box[2] = q[0];
    if (q[1] > box[3]) box[3] = q[1];
  }
  return box;
}

// Simple spatial hash for points.
export class Grid {
  constructor(cell) { this.cell = cell; this.map = new Map(); }
  key(ix, iy) { return ix * 2097151 + iy; }
  insert(pt, item) {
    const k = this.key(Math.floor(pt[0] / this.cell), Math.floor(pt[1] / this.cell));
    const list = this.map.get(k);
    if (list) list.push(item); else this.map.set(k, [item]);
  }
  // Items in the 3 × 3 block of cells around pt.
  near(pt) {
    const ix = Math.floor(pt[0] / this.cell), iy = Math.floor(pt[1] / this.cell);
    const out = [];
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
      const list = this.map.get(this.key(ix + dx, iy + dy));
      if (list) for (const it of list) out.push(it);
    }
    return out;
  }
}
