// Duplicate and overlap removal. Two lines stacked on each other make the laser pass
// twice over the same spot, which is a fire risk, so this runs on every import.

import { TAU, dist, lerp, isFull, primSegs, flattenSegs, polyPointAt, Grid } from './geom.js';

class UnionFind {
  constructor(n) { this.p = Array.from({ length: n }, (_, i) => i); }
  find(i) { while (this.p[i] !== i) { this.p[i] = this.p[this.p[i]]; i = this.p[i]; } return i; }
  union(a, b) { a = this.find(a); b = this.find(b); if (a !== b) this.p[Math.max(a, b)] = Math.min(a, b); }
  groups() {
    const m = new Map();
    this.p.forEach((_, i) => { const r = this.find(i); if (!m.has(r)) m.set(r, []); m.get(r).push(i); });
    return [...m.values()];
  }
}

// True if the two lines lie on the same infinite line (within tol) and share more than tol of length.
function linesOverlap(A, B, tol) {
  const la = dist(A.a, A.b), lb = dist(B.a, B.b);
  const [ref, oth, len] = la >= lb ? [A, B, la] : [B, A, lb];
  const dx = (ref.b[0] - ref.a[0]) / len, dy = (ref.b[1] - ref.a[1]) / len;
  const along = (q) => (q[0] - ref.a[0]) * dx + (q[1] - ref.a[1]) * dy;
  const off = (q) => Math.abs((q[0] - ref.a[0]) * dy - (q[1] - ref.a[1]) * dx);
  if (off(oth.a) > tol || off(oth.b) > tol) return false;
  const t0 = Math.min(along(oth.a), along(oth.b)), t1 = Math.max(along(oth.a), along(oth.b));
  return Math.min(t1, len) - Math.max(t0, 0) > tol;
}

function dedupeLines(lines, tol) {
  const cell = 4, key = (ix, iy) => ix * 2097151 + iy;
  const map = new Map();
  const uf = new UnionFind(lines.length);
  lines.forEach((L, i) => {
    const n = Math.max(1, Math.ceil(dist(L.a, L.b) / (cell / 2)));
    const seen = new Set(), own = new Set();
    for (let k = 0; k <= n; k++) {
      const q = lerp(L.a, L.b, k / n);
      const ix = Math.floor(q[0] / cell), iy = Math.floor(q[1] / cell);
      own.add(key(ix, iy));
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
        const list = map.get(key(ix + dx, iy + dy));
        if (!list) continue;
        for (const j of list) {
          if (seen.has(j)) continue;
          seen.add(j);
          if (linesOverlap(lines[j], L, tol)) uf.union(i, j);
        }
      }
    }
    for (const k of own) { const list = map.get(k); if (list) list.push(i); else map.set(k, [i]); }
  });

  const out = [];
  let removed = 0;
  for (const g of uf.groups()) {
    if (g.length === 1) { out.push([g[0], lines[g[0]]]); continue; }
    removed += g.length - 1;
    let ref = lines[g[0]];
    for (const i of g) if (dist(lines[i].a, lines[i].b) > dist(ref.a, ref.b)) ref = lines[i];
    const len = dist(ref.a, ref.b);
    const d = [(ref.b[0] - ref.a[0]) / len, (ref.b[1] - ref.a[1]) / len];
    let lo = Infinity, hi = -Infinity;
    for (const i of g) for (const q of [lines[i].a, lines[i].b]) {
      const t = (q[0] - ref.a[0]) * d[0] + (q[1] - ref.a[1]) * d[1];
      lo = Math.min(lo, t); hi = Math.max(hi, t);
    }
    const first = lines[g[0]];
    out.push([g[0], {
      ...first,
      absorbed: g.slice(1).map((i) => lines[i].id),
      a: [ref.a[0] + d[0] * lo, ref.a[1] + d[1] * lo],
      b: [ref.a[0] + d[0] * hi, ref.a[1] + d[1] * hi],
    }]);
  }
  return { kept: out, removed };
}

function arcsOverlap(A, B, tol) {
  if (isFull(A) || isFull(B)) return true;
  for (const shift of [-TAU, 0, TAU]) {
    const b0 = B.a0 + shift;
    const ov = Math.min(A.a0 + A.sweep, b0 + B.sweep) - Math.max(A.a0, b0);
    if (ov * A.r > tol) return true;
  }
  return false;
}

function dedupeArcs(arcs, tol) {
  const grid = new Grid(Math.max(tol * 4, 0.05));
  const uf = new UnionFind(arcs.length);
  arcs.forEach((A, i) => {
    for (const j of grid.near(A.c)) {
      const B = arcs[j];
      if (dist(A.c, B.c) <= tol && Math.abs(A.r - B.r) <= tol && arcsOverlap(B, A, tol)) uf.union(i, j);
    }
    grid.insert(A.c, i);
  });

  const out = [];
  let removed = 0;
  for (const g of uf.groups()) {
    if (g.length === 1) { out.push([g[0], arcs[g[0]]]); continue; }
    removed += g.length - 1;
    const first = arcs[g[0]];
    let cur = { a0: first.a0, sweep: first.sweep };
    let full = g.some((i) => isFull(arcs[i]));
    const rest = g.slice(1);
    while (!full && rest.length) {
      let merged = false;
      for (let k = 0; k < rest.length && !merged; k++) {
        const B = arcs[rest[k]];
        for (const shift of [-TAU, 0, TAU]) {
          const b0 = B.a0 + shift;
          const ov = Math.min(cur.a0 + cur.sweep, b0 + B.sweep) - Math.max(cur.a0, b0);
          if (ov * first.r > tol) {
            const s = Math.min(cur.a0, b0), e = Math.max(cur.a0 + cur.sweep, b0 + B.sweep);
            cur = { a0: s, sweep: e - s };
            rest.splice(k, 1);
            merged = true;
            break;
          }
        }
      }
      if (!merged) break; // cannot happen for a connected group; guards against a loop
      if (cur.sweep * first.r >= TAU * first.r - tol) full = true;
    }
    const absorbed = g.slice(1).map((i) => arcs[i].id);
    out.push([g[0], full ? { ...first, absorbed, a0: 0, sweep: TAU } : { ...first, absorbed, a0: ((cur.a0 % TAU) + TAU) % TAU, sweep: cur.sweep }]);
  }
  return { kept: out, removed };
}

function dedupeCurves(curves, tol) {
  const sig = curves.map((p) => {
    const pts = flattenSegs(primSegs(p), 0.01);
    return [0, 0.25, 0.5, 0.75, 1].map((f) => polyPointAt(pts, f));
  });
  const grid = new Grid(Math.max(tol * 4, 0.05));
  const out = [], kept = new Map();
  let removed = 0;
  const same = (a, b) => a.every((q, k) => dist(q, b[k]) <= 2 * tol) || a.every((q, k) => dist(q, b[4 - k]) <= 2 * tol);
  curves.forEach((p, i) => {
    const dup = grid.near(sig[i][2]).find((j) => same(sig[i], sig[j]));
    if (dup !== undefined) { removed++; kept.get(dup).absorbed.push(p.id); return; }
    grid.insert(sig[i][2], i);
    const copy = { ...p, absorbed: [] };
    kept.set(i, copy);
    out.push([i, copy]);
  });
  return { kept: out, removed };
}

// Returns { prims, removed }. Overlapping collinear lines are merged into one line;
// overlapping arcs of one circle are merged; identical curves are dropped.
export function dedupe(prims, tol) {
  const t = Math.max(tol, 0.001);
  const buckets = { line: [], arc: [], curve: [] };
  const index = { line: [], arc: [], curve: [] };
  prims.forEach((p, i) => {
    const k = p.kind === 'line' ? 'line' : p.kind === 'arc' ? 'arc' : 'curve';
    buckets[k].push(p); index[k].push(i);
  });
  const results = [
    ['line', dedupeLines(buckets.line, t)],
    ['arc', dedupeArcs(buckets.arc, t)],
    ['curve', dedupeCurves(buckets.curve, t)],
  ];
  const all = [];
  let removed = 0;
  for (const [k, r] of results) {
    removed += r.removed;
    for (const [local, p] of r.kept) all.push([index[k][local], p]);
  }
  all.sort((a, b) => a[0] - b[0]);
  return { prims: all.map((x) => x[1]), removed };
}
