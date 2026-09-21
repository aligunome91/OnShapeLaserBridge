// Joins prims into continuous paths. Geometry is never moved: ends within the join
// tolerance are grouped, and any join wider than SNAP gets a straight bridge segment.

import { dist, isFull, primStart, primEnd, primLength, Grid } from './geom.js';
import { buildSub } from './path.js';

export const GAP_MAX = 0.5; // mm: free ends closer than this are flagged as a likely gap

// links: pairs of end keys ("<prim id>:0" start, "<prim id>:1" end) the student chose to bridge.
export function join(prims, tol, links = []) {
  const n = prims.length;
  const lengths = prims.map(primLength);
  const pos = new Array(2 * n);
  const selfClosed = new Array(n).fill(false);
  prims.forEach((p, i) => {
    pos[2 * i] = primStart(p); pos[2 * i + 1] = primEnd(p);
    selfClosed[i] = isFull(p) || (dist(pos[2 * i], pos[2 * i + 1]) <= tol && lengths[i] > 4 * tol);
  });
  const ends = [];
  for (let i = 0; i < n; i++) if (!selfClosed[i]) ends.push(2 * i, 2 * i + 1);

  // --- cluster ends (union-find; a cluster may not hold both ends of one prim)
  const parent = new Map(ends.map((e) => [e, e]));
  const members = new Map(ends.map((e) => [e, new Set([e >> 1])]));
  const find = (e) => { while (parent.get(e) !== e) { parent.set(e, parent.get(parent.get(e))); e = parent.get(e); } return e; };
  const union = (a, b, force) => {
    a = find(a); b = find(b);
    if (a === b) return;
    let [big, small] = members.get(a).size >= members.get(b).size ? [a, b] : [b, a];
    if (!force) for (const i of members.get(small)) if (members.get(big).has(i)) return;
    for (const i of members.get(small)) members.get(big).add(i);
    members.delete(small);
    parent.set(small, big);
  };
  const grid = new Grid(Math.max(tol, 1e-6));
  const pairs = [];
  for (const e of ends) {
    for (const j of grid.near(pos[e])) {
      if (j === (e ^ 1)) continue;
      const d = dist(pos[e], pos[j]);
      if (d <= tol) pairs.push([d, Math.min(e, j), Math.max(e, j)]);
    }
    grid.insert(pos[e], e);
  }
  pairs.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
  for (const [, a, b] of pairs) union(a, b, false);

  const endByKey = new Map();
  for (const e of ends) endByKey.set(`${prims[e >> 1].id}:${e & 1}`, e);
  for (const [ka, kb] of links) {
    const a = endByKey.get(ka), b = endByKey.get(kb);
    if (a !== undefined && b !== undefined) union(a, b, true);
  }

  const nodes = new Map(); // root -> ends
  for (const e of ends) { const r = find(e); if (!nodes.has(r)) nodes.set(r, []); nodes.get(r).push(e); }
  const degree = (e) => nodes.get(find(e)).length;

  // --- pair ends at nodes, then trace chains
  const mate = new Map();
  for (const list of nodes.values()) if (list.length === 2) { mate.set(list[0], list[1]); mate.set(list[1], list[0]); }

  const trace = () => {
    const visited = selfClosed.slice();
    const chains = [];
    const walk = (first, closed) => {
      const items = [];
      let cur = first, last = first ^ 1;
      while (!visited[cur >> 1]) {
        visited[cur >> 1] = true;
        items.push({ prim: cur >> 1, rev: (cur & 1) === 1 });
        last = cur ^ 1;
        const next = mate.get(last);
        if (next === undefined) break;
        cur = next;
      }
      chains.push({ items, closed, startEnd: first, endEnd: last });
    };
    for (const e of ends) if (!mate.has(e) && !visited[e >> 1]) walk(e, false);
    for (const e of ends) if (!visited[e >> 1]) walk(e, true);
    return chains;
  };

  // Junctions: set aside dangling branches (other end free). If exactly two ends remain, join them.
  const junctions = [];
  const hasJunction = [...nodes.values()].some((l) => l.length >= 3);
  if (hasJunction) {
    const otherEnd = new Map();
    for (const c of trace()) if (!c.closed) { otherEnd.set(c.startEnd, c.endEnd); otherEnd.set(c.endEnd, c.startEnd); }
    for (const list of nodes.values()) {
      if (list.length < 3) continue;
      const solid = list.filter((e) => otherEnd.has(e) && degree(otherEnd.get(e)) !== 1);
      if (solid.length === 2) { mate.set(solid[0], solid[1]); mate.set(solid[1], solid[0]); } else {
        const at = [0, 0];
        for (const e of list) { at[0] += pos[e][0] / list.length; at[1] += pos[e][1] / list.length; }
        junctions.push({ at, degree: list.length });
      }
    }
  }

  const paths = [];
  prims.forEach((p, i) => {
    if (selfClosed[i]) paths.push({ items: [{ prim: i, rev: false }], closed: true });
  });
  const free = []; // free ends of open paths, for gap detection
  for (const c of trace()) {
    const path = { items: c.items, closed: c.closed };
    paths.push(path);
    if (!c.closed) for (const e of [c.startEnd, c.endEnd]) if (degree(e) === 1) free.push({ e, path });
  }
  for (const path of paths) {
    path.sub = buildSub(path.items, prims, path.closed);
    path.length = path.items.reduce((s, it) => s + lengths[it.prim], 0);
  }

  // --- likely gaps: nearest pairs of free ends within GAP_MAX
  const gaps = [];
  const ggrid = new Grid(GAP_MAX);
  const cands = [];
  free.forEach((f, k) => {
    for (const j of ggrid.near(pos[f.e])) {
      const g = free[j];
      const d = dist(pos[f.e], pos[g.e]);
      if (d > GAP_MAX) continue;
      if (f.path === g.path && f.path.length < 5 * d) continue; // a short tick is not a gap against itself
      cands.push([d, j, k]);
    }
    ggrid.insert(pos[f.e], k);
  });
  cands.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
  const used = new Set();
  for (const [d, j, k] of cands) {
    if (used.has(j) || used.has(k)) continue;
    used.add(j); used.add(k);
    const a = free[j].e, b = free[k].e;
    const keys = [`${prims[a >> 1].id}:${a & 1}`, `${prims[b >> 1].id}:${b & 1}`].sort();
    gaps.push({ key: keys.join('|'), ends: keys, dist: d, at: [(pos[a][0] + pos[b][0]) / 2, (pos[a][1] + pos[b][1]) / 2] });
  }

  return { paths, gaps, junctions };
}
