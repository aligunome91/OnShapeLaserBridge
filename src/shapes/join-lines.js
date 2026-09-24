// Joins loose prims into continuous paths.
//
// A DXF lists every line and arc separately, in no useful order. To cut a shape cleanly the
// laser needs to follow it as one continuous path, so this works out which ends meet which.
// Nothing is ever moved: ends closer than the join tolerance are treated as touching, and if
// they are further apart than SNAP (paths.js) a short straight "bridge" is drawn between them.
//
// It also reports:
//   gaps       pairs of loose ends that almost meet (within LIKELY_GAP_MM). A shape with a gap
//              cannot be cut out, so the page asks the student about each one.
//   junctions  places where three or more ends meet, where the path could go more than one way.

import { distance, isFullLoop, primStart, primEnd, primLength, PointGrid } from './geometry.js';
import { buildSub } from './paths.js';

/** Loose ends closer than this (mm) are flagged as a likely gap. */
export const LIKELY_GAP_MM = 0.5;

// How ends are numbered: prim number i has two ends, 2·i (its start) and 2·i + 1 (its end).
// So `end >> 1` gives the prim an end belongs to, `end & 1` says start (0) or end (1), and
// `end ^ 1` is the other end of the same prim.

/**
 * Joins prims into paths.
 * @param {Array} prims the part's prims, in millimeters
 * @param {number} tolerance ends closer than this (mm) are joined automatically
 * @param {Array<[string, string]>} [links] pairs of ends the student chose to join (closed gaps).
 *   Each end is named "<prim id>:0" (its start) or "<prim id>:1" (its end).
 * @returns {{paths: Array, gaps: Array, junctions: Array}}
 */
export function joinIntoPaths(prims, tolerance, links = []) {
  const primCount = prims.length;
  const lengths = prims.map(primLength);
  const endPoint = new Array(2 * primCount);
  // A full circle, or a curve whose ends meet, is already a closed path on its own.
  const closesOnItself = new Array(primCount).fill(false);
  prims.forEach((prim, i) => {
    endPoint[2 * i] = primStart(prim);
    endPoint[2 * i + 1] = primEnd(prim);
    closesOnItself[i] =
      isFullLoop(prim) ||
      (distance(endPoint[2 * i], endPoint[2 * i + 1]) <= tolerance && lengths[i] > 4 * tolerance);
  });
  const ends = [];
  for (let i = 0; i < primCount; i++) if (!closesOnItself[i]) ends.push(2 * i, 2 * i + 1);

  // ---- Step 1: group ends that touch.
  // Each group ("node") is a place where lines meet. Groups are tracked union-find style: every
  // end points toward a leader end that stands for its group. A group may not hold both ends of
  // the same prim (that would fold a short line onto itself), unless the student asked for it.
  const leader = new Map(ends.map((end) => [end, end]));
  const primsInGroup = new Map(ends.map((end) => [end, new Set([end >> 1])]));
  const find = (end) => {
    while (leader.get(end) !== end) {
      leader.set(end, leader.get(leader.get(end))); // shortcut the chain for next time
      end = leader.get(end);
    }
    return end;
  };
  const joinGroups = (endA, endB, evenIfSamePrim) => {
    endA = find(endA);
    endB = find(endB);
    if (endA === endB) return;
    // The smaller group is folded into the bigger one.
    const [bigger, smaller] =
      primsInGroup.get(endA).size >= primsInGroup.get(endB).size ? [endA, endB] : [endB, endA];
    if (!evenIfSamePrim) {
      for (const prim of primsInGroup.get(smaller)) if (primsInGroup.get(bigger).has(prim)) return;
    }
    for (const prim of primsInGroup.get(smaller)) primsInGroup.get(bigger).add(prim);
    primsInGroup.delete(smaller);
    leader.set(smaller, bigger);
  };

  // Find every pair of ends within the tolerance (the grid means only nearby ends are compared),
  // then join the closest pairs first so the result never depends on the order of the file.
  const grid = new PointGrid(Math.max(tolerance, 1e-6));
  const closePairs = [];
  for (const end of ends) {
    for (const other of grid.near(endPoint[end])) {
      if (other === (end ^ 1)) continue;
      const gap = distance(endPoint[end], endPoint[other]);
      if (gap <= tolerance) closePairs.push([gap, Math.min(end, other), Math.max(end, other)]);
    }
    grid.insert(endPoint[end], end);
  }
  closePairs.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
  for (const [, endA, endB] of closePairs) joinGroups(endA, endB, false);

  // Gaps the student chose to close.
  const endByName = new Map();
  for (const end of ends) endByName.set(`${prims[end >> 1].id}:${end & 1}`, end);
  for (const [nameA, nameB] of links) {
    const endA = endByName.get(nameA);
    const endB = endByName.get(nameB);
    if (endA !== undefined && endB !== undefined) joinGroups(endA, endB, true);
  }

  const endsAtNode = new Map(); // leader end -> every end in that group
  for (const end of ends) {
    const root = find(end);
    if (!endsAtNode.has(root)) endsAtNode.set(root, []);
    endsAtNode.get(root).push(end);
  }
  const linesMeetingAt = (end) => endsAtNode.get(find(end)).length;

  // ---- Step 2: where exactly two ends meet, they continue into each other.
  const continuesInto = new Map();
  for (const list of endsAtNode.values()) {
    if (list.length === 2) {
      continuesInto.set(list[0], list[1]);
      continuesInto.set(list[1], list[0]);
    }
  }

  // Follows the connections to make chains of prims. Open chains are traced first, starting
  // from an end that continues nowhere; whatever is left over must be closed loops.
  const traceChains = () => {
    const used = closesOnItself.slice();
    const chains = [];
    const follow = (firstEnd, closed) => {
      const items = [];
      let current = firstEnd;
      let lastEnd = firstEnd ^ 1;
      while (!used[current >> 1]) {
        used[current >> 1] = true;
        items.push({ prim: current >> 1, rev: (current & 1) === 1 }); // entered at its end: runs backward
        lastEnd = current ^ 1;
        const next = continuesInto.get(lastEnd);
        if (next === undefined) break;
        current = next;
      }
      chains.push({ items, closed, startEnd: firstEnd, endEnd: lastEnd });
    };
    for (const end of ends) if (!continuesInto.has(end) && !used[end >> 1]) follow(end, false);
    for (const end of ends) if (!used[end >> 1]) follow(end, true);
    return chains;
  };

  // ---- Step 3: junctions (three or more ends at one place).
  // Short dead-end branches (whose other end touches nothing) are set aside. If exactly two
  // real lines are left at the junction, they are joined through it. Otherwise it is reported.
  const junctions = [];
  const hasJunction = [...endsAtNode.values()].some((list) => list.length >= 3);
  if (hasJunction) {
    const otherEndOfChain = new Map();
    for (const chain of traceChains()) {
      if (!chain.closed) {
        otherEndOfChain.set(chain.startEnd, chain.endEnd);
        otherEndOfChain.set(chain.endEnd, chain.startEnd);
      }
    }
    for (const list of endsAtNode.values()) {
      if (list.length < 3) continue;
      const notDeadEnds = list.filter(
        (end) => otherEndOfChain.has(end) && linesMeetingAt(otherEndOfChain.get(end)) !== 1,
      );
      if (notDeadEnds.length === 2) {
        continuesInto.set(notDeadEnds[0], notDeadEnds[1]);
        continuesInto.set(notDeadEnds[1], notDeadEnds[0]);
      } else {
        const at = [0, 0]; // the average position of the ends meeting here
        for (const end of list) {
          at[0] += endPoint[end][0] / list.length;
          at[1] += endPoint[end][1] / list.length;
        }
        junctions.push({ at, degree: list.length });
      }
    }
  }

  // ---- Step 4: build the paths.
  const paths = [];
  prims.forEach((prim, i) => {
    if (closesOnItself[i]) paths.push({ items: [{ prim: i, rev: false }], closed: true });
  });
  const looseEnds = []; // ends of open paths that touch nothing, for finding gaps
  for (const chain of traceChains()) {
    const path = { items: chain.items, closed: chain.closed };
    paths.push(path);
    if (!chain.closed) {
      for (const end of [chain.startEnd, chain.endEnd]) {
        if (linesMeetingAt(end) === 1) looseEnds.push({ e: end, path });
      }
    }
  }
  for (const path of paths) {
    path.sub = buildSub(path.items, prims, path.closed);
    path.length = path.items.reduce((sum, item) => sum + lengths[item.prim], 0);
  }

  // ---- Step 5: likely gaps. Pair up loose ends within LIKELY_GAP_MM, closest pairs first,
  // each end used at most once.
  const gaps = [];
  const gapGrid = new PointGrid(LIKELY_GAP_MM);
  const candidates = [];
  looseEnds.forEach((loose, k) => {
    for (const j of gapGrid.near(endPoint[loose.e])) {
      const other = looseEnds[j];
      const gap = distance(endPoint[loose.e], endPoint[other.e]);
      if (gap > LIKELY_GAP_MM) continue;
      // Both ends of one short line are not a gap: that is just a short line.
      if (loose.path === other.path && loose.path.length < 5 * gap) continue;
      candidates.push([gap, j, k]);
    }
    gapGrid.insert(endPoint[loose.e], k);
  });
  candidates.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
  const paired = new Set();
  for (const [gap, j, k] of candidates) {
    if (paired.has(j) || paired.has(k)) continue;
    paired.add(j);
    paired.add(k);
    const endA = looseEnds[j].e;
    const endB = looseEnds[k].e;
    const names = [`${prims[endA >> 1].id}:${endA & 1}`, `${prims[endB >> 1].id}:${endB & 1}`].sort();
    gaps.push({
      key: names.join('|'),
      ends: names,
      dist: gap,
      at: [(endPoint[endA][0] + endPoint[endB][0]) / 2, (endPoint[endA][1] + endPoint[endB][1]) / 2],
    });
  }

  return { paths, gaps, junctions };
}
