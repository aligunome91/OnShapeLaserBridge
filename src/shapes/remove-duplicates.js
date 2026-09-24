// Removes lines drawn on top of other lines.
//
// CAD exports often contain the same edge twice (for example, where two faces meet). If both
// copies went to the laser, it would pass over the same spot twice, which can start a fire.
// So this runs on every file that comes in, before anything else is done with it:
//   - straight lines lying along the same line and overlapping are merged into one line
//   - overlapping arcs of the same circle are merged into one arc
//   - identical curves are reduced to one copy
// Each kept prim lists the ids it swallowed in `absorbed`, so choices made on any copy still apply.

import {
  TAU,
  distance,
  pointBetween,
  isFullLoop,
  primSegs,
  flattenSegs,
  pointAlongPolyline,
  PointGrid,
} from './geometry.js';

/**
 * Sorts items into groups ("union-find"). Start with every item alone. Each time two items are
 * found to overlap, their groups are joined. At the end, each group is a set of copies of one line.
 */
class Groups {
  constructor(count) {
    // leader[i] points toward the item that stands for i's group; a leader points to itself.
    this.leader = Array.from({ length: count }, (_, i) => i);
  }

  /** The item that stands for i's whole group. */
  find(i) {
    while (this.leader[i] !== i) {
      this.leader[i] = this.leader[this.leader[i]]; // shortcut the chain for next time
      i = this.leader[i];
    }
    return i;
  }

  /** Puts a and b in the same group. The lower number always leads, so results never depend on luck. */
  join(a, b) {
    a = this.find(a);
    b = this.find(b);
    if (a !== b) this.leader[Math.max(a, b)] = Math.min(a, b);
  }

  /** Every group, as a list of item numbers. */
  list() {
    const byLeader = new Map();
    this.leader.forEach((_, i) => {
      const leader = this.find(i);
      if (!byLeader.has(leader)) byLeader.set(leader, []);
      byLeader.get(leader).push(i);
    });
    return [...byLeader.values()];
  }
}

// True if two straight lines lie along the same infinite line (within `tolerance`) and share
// more than `tolerance` of their length.
function linesOverlap(lineA, lineB, tolerance) {
  const lengthA = distance(lineA.a, lineA.b);
  const lengthB = distance(lineB.a, lineB.b);
  // Measure everything along the longer line.
  const [reference, other, length] = lengthA >= lengthB ? [lineA, lineB, lengthA] : [lineB, lineA, lengthB];
  const directionX = (reference.b[0] - reference.a[0]) / length;
  const directionY = (reference.b[1] - reference.a[1]) / length;
  const along = (point) =>
    (point[0] - reference.a[0]) * directionX + (point[1] - reference.a[1]) * directionY;
  const sideways = (point) =>
    Math.abs((point[0] - reference.a[0]) * directionY - (point[1] - reference.a[1]) * directionX);
  if (sideways(other.a) > tolerance || sideways(other.b) > tolerance) return false;
  const otherFrom = Math.min(along(other.a), along(other.b));
  const otherTo = Math.max(along(other.a), along(other.b));
  const shared = Math.min(otherTo, length) - Math.max(otherFrom, 0);
  return shared > tolerance;
}

function removeDuplicateLines(lines, tolerance) {
  // Checking every pair of lines would be slow on big files. Instead, the page is split into
  // 4 mm squares, and each line is only compared with lines passing through nearby squares.
  const cellSize = 4;
  const cellKey = (column, row) => column * 2097151 + row;
  const linesByCell = new Map();
  const groups = new Groups(lines.length);
  lines.forEach((line, i) => {
    const samples = Math.max(1, Math.ceil(distance(line.a, line.b) / (cellSize / 2)));
    const alreadyCompared = new Set();
    const ownCells = new Set();
    for (let k = 0; k <= samples; k++) {
      const point = pointBetween(line.a, line.b, k / samples);
      const column = Math.floor(point[0] / cellSize);
      const row = Math.floor(point[1] / cellSize);
      ownCells.add(cellKey(column, row));
      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          const nearby = linesByCell.get(cellKey(column + dx, row + dy));
          if (!nearby) continue;
          for (const j of nearby) {
            if (alreadyCompared.has(j)) continue;
            alreadyCompared.add(j);
            if (linesOverlap(lines[j], line, tolerance)) groups.join(i, j);
          }
        }
      }
    }
    for (const key of ownCells) {
      const list = linesByCell.get(key);
      if (list) list.push(i);
      else linesByCell.set(key, [i]);
    }
  });

  // Replace each group of overlapping lines with one line covering all of them.
  const kept = [];
  let removed = 0;
  for (const group of groups.list()) {
    if (group.length === 1) {
      kept.push([group[0], lines[group[0]]]);
      continue;
    }
    removed += group.length - 1;
    let longest = lines[group[0]];
    for (const i of group)
      if (distance(lines[i].a, lines[i].b) > distance(longest.a, longest.b)) longest = lines[i];
    const length = distance(longest.a, longest.b);
    const direction = [(longest.b[0] - longest.a[0]) / length, (longest.b[1] - longest.a[1]) / length];
    // How far along the longest line the group reaches, in each direction.
    let lowest = Infinity;
    let highest = -Infinity;
    for (const i of group) {
      for (const point of [lines[i].a, lines[i].b]) {
        const along = (point[0] - longest.a[0]) * direction[0] + (point[1] - longest.a[1]) * direction[1];
        lowest = Math.min(lowest, along);
        highest = Math.max(highest, along);
      }
    }
    const first = lines[group[0]];
    kept.push([
      group[0],
      {
        ...first,
        absorbed: group.slice(1).map((i) => lines[i].id),
        a: [longest.a[0] + direction[0] * lowest, longest.a[1] + direction[1] * lowest],
        b: [longest.a[0] + direction[0] * highest, longest.a[1] + direction[1] * highest],
      },
    ]);
  }
  return { kept, removed };
}

// True if two arcs of the same circle share more than `tolerance` of length. Angles wrap around
// at a full turn, so arc B is also tried one turn earlier and one turn later.
function arcsOverlap(arcA, arcB, tolerance) {
  if (isFullLoop(arcA) || isFullLoop(arcB)) return true;
  for (const shift of [-TAU, 0, TAU]) {
    const startB = arcB.a0 + shift;
    const sharedAngle = Math.min(arcA.a0 + arcA.sweep, startB + arcB.sweep) - Math.max(arcA.a0, startB);
    if (sharedAngle * arcA.r > tolerance) return true;
  }
  return false;
}

function removeDuplicateArcs(arcs, tolerance) {
  const grid = new PointGrid(Math.max(tolerance * 4, 0.05)); // finds arcs with nearby centers
  const groups = new Groups(arcs.length);
  arcs.forEach((arc, i) => {
    for (const j of grid.near(arc.c)) {
      const other = arcs[j];
      const sameCircle = distance(arc.c, other.c) <= tolerance && Math.abs(arc.r - other.r) <= tolerance;
      if (sameCircle && arcsOverlap(other, arc, tolerance)) groups.join(i, j);
    }
    grid.insert(arc.c, i);
  });

  const kept = [];
  let removed = 0;
  for (const group of groups.list()) {
    if (group.length === 1) {
      kept.push([group[0], arcs[group[0]]]);
      continue;
    }
    removed += group.length - 1;
    const first = arcs[group[0]];
    // Grow one arc to cover the whole group, merging one overlapping arc at a time.
    let combined = { a0: first.a0, sweep: first.sweep };
    let fullCircle = group.some((i) => isFullLoop(arcs[i]));
    const notYetMerged = group.slice(1);
    while (!fullCircle && notYetMerged.length) {
      let merged = false;
      for (let k = 0; k < notYetMerged.length && !merged; k++) {
        const arc = arcs[notYetMerged[k]];
        for (const shift of [-TAU, 0, TAU]) {
          const start = arc.a0 + shift;
          const sharedAngle =
            Math.min(combined.a0 + combined.sweep, start + arc.sweep) - Math.max(combined.a0, start);
          if (sharedAngle * first.r > tolerance) {
            const from = Math.min(combined.a0, start);
            const to = Math.max(combined.a0 + combined.sweep, start + arc.sweep);
            combined = { a0: from, sweep: to - from };
            notYetMerged.splice(k, 1);
            merged = true;
            break;
          }
        }
      }
      if (!merged) break; // cannot happen for a connected group; guards against looping forever
      if (combined.sweep * first.r >= TAU * first.r - tolerance) fullCircle = true;
    }
    const absorbed = group.slice(1).map((i) => arcs[i].id);
    kept.push([
      group[0],
      fullCircle
        ? { ...first, absorbed, a0: 0, sweep: TAU }
        : { ...first, absorbed, a0: ((combined.a0 % TAU) + TAU) % TAU, sweep: combined.sweep },
    ]);
  }
  return { kept, removed };
}

function removeDuplicateCurves(curves, tolerance) {
  // Describe each curve by five points spread along it (start, quarter, middle, three quarters,
  // end). Two curves with matching points, in either direction, are copies.
  const fivePoints = curves.map((curve) => {
    const points = flattenSegs(primSegs(curve), 0.01);
    return [0, 0.25, 0.5, 0.75, 1].map((fraction) => pointAlongPolyline(points, fraction));
  });
  const grid = new PointGrid(Math.max(tolerance * 4, 0.05)); // finds curves with nearby middles
  const kept = [];
  const keptByIndex = new Map();
  let removed = 0;
  const same = (a, b) =>
    a.every((point, k) => distance(point, b[k]) <= 2 * tolerance) ||
    a.every((point, k) => distance(point, b[4 - k]) <= 2 * tolerance);
  curves.forEach((curve, i) => {
    const copyOf = grid.near(fivePoints[i][2]).find((j) => same(fivePoints[i], fivePoints[j]));
    if (copyOf !== undefined) {
      removed++;
      keptByIndex.get(copyOf).absorbed.push(curve.id);
      return;
    }
    grid.insert(fivePoints[i][2], i);
    const copy = { ...curve, absorbed: [] };
    keptByIndex.set(i, copy);
    kept.push([i, copy]);
  });
  return { kept, removed };
}

/**
 * Removes lines, arcs, and curves drawn on top of each other.
 * @param {Array} prims the part's prims, in millimeters
 * @param {number} tolerance how close (mm) two lines must be to count as the same
 * @returns {{prims: Array, removed: number}} the prims left, in their original order, and how many were removed
 */
export function removeDuplicates(prims, tolerance) {
  const tol = Math.max(tolerance, 0.001);
  // Lines, arcs, and everything else are checked separately, remembering each one's place in the list.
  const byKind = { line: [], arc: [], curve: [] };
  const originalIndex = { line: [], arc: [], curve: [] };
  prims.forEach((prim, i) => {
    const kind = prim.kind === 'line' ? 'line' : prim.kind === 'arc' ? 'arc' : 'curve';
    byKind[kind].push(prim);
    originalIndex[kind].push(i);
  });
  const results = [
    ['line', removeDuplicateLines(byKind.line, tol)],
    ['arc', removeDuplicateArcs(byKind.arc, tol)],
    ['curve', removeDuplicateCurves(byKind.curve, tol)],
  ];
  const all = [];
  let removed = 0;
  for (const [kind, result] of results) {
    removed += result.removed;
    for (const [indexInKind, prim] of result.kept) all.push([originalIndex[kind][indexInKind], prim]);
  }
  all.sort((a, b) => a[0] - b[0]); // back into the original order
  return { prims: all.map((entry) => entry[1]), removed };
}
