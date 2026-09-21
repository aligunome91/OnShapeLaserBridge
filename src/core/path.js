// A "sub" is one continuous drawn path: { start, segs, closed }
// where each seg is { t:'L', p } or { t:'C', c1, c2, p }.

import { dist, primSegs, flattenSeg, applyT } from './geom.js';

// Ends closer than this are treated as the same point; wider joins get a bridge segment.
export const SNAP = 0.01;

export function buildSub(items, prims, closed) {
  let start = null, cur = null, bridges = 0;
  const segs = [];
  for (const it of items) {
    const ss = primSegs(prims[it.prim], it.rev);
    const s0 = ss[0][0];
    if (!cur) { start = s0; cur = s0; } else if (dist(cur, s0) > SNAP) { segs.push({ t: 'L', p: s0, bridge: true }); bridges++; }
    for (const s of ss) {
      if (s.length === 2) segs.push({ t: 'L', p: s[1] });
      else segs.push({ t: 'C', c1: s[1], c2: s[2], p: s[3] });
      cur = s[s.length - 1];
    }
  }
  if (closed && dist(cur, start) > SNAP) { segs.push({ t: 'L', p: start, bridge: true }); bridges++; }
  return { start, segs, closed, bridges };
}

export const subEnd = (sub) => (sub.segs.length ? sub.segs[sub.segs.length - 1].p : sub.start);

export function subPoints(sub, tol) {
  const out = [sub.start];
  let cur = sub.start;
  for (const s of sub.segs) {
    if (s.t === 'L') out.push(s.p); else flattenSeg([cur, s.c1, s.c2, s.p], tol, out);
    cur = s.p;
  }
  return out;
}

export function reverseSub(sub) {
  const nodes = [sub.start, ...sub.segs.map((s) => s.p)];
  const segs = [];
  for (let i = sub.segs.length - 1; i >= 0; i--) {
    const s = sub.segs[i], to = nodes[i];
    segs.push(s.t === 'L' ? { t: 'L', p: to } : { t: 'C', c1: s.c2, c2: s.c1, p: to });
  }
  return { ...sub, start: nodes[nodes.length - 1], segs };
}

export function transformSub(sub, T) {
  return {
    ...sub,
    start: applyT(T, sub.start),
    segs: sub.segs.map((s) => (s.t === 'L' ? { ...s, p: applyT(T, s.p) } : { ...s, c1: applyT(T, s.c1), c2: applyT(T, s.c2), p: applyT(T, s.p) })),
  };
}

export function polygonArea(pts) {
  let a = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) a += pts[j][0] * pts[i][1] - pts[i][0] * pts[j][1];
  return Math.abs(a) / 2;
}

export function pointInPolygon(q, pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i], b = pts[j];
    if ((a[1] > q[1]) !== (b[1] > q[1]) && q[0] < ((b[0] - a[0]) * (q[1] - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}
