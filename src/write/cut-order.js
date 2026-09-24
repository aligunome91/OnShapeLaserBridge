// The order the laser does things in. Most laser software follows the order in the file, so
// this matters:
//   1. raster engraving (and pictures) first, while the material is still flat and in place
//   2. vector engrave lines next
//   3. cuts last, inside shapes before the shapes around them. If the outline were cut first,
//      the part could drop or shift before its holes were cut.
// Within each group the laser goes to whatever is nearest next, starting from the top-left
// corner of the bed, so it spends less time traveling.

import { distance } from '../shapes/geometry.js';
import { reverseSub, subEnd } from '../shapes/paths.js';

// Puts items in "nearest next" order, starting from the point `from`. An open line can be done
// from either end, so it is reversed if its far end is closer.
function nearestFirst(items, from) {
  const remaining = items.slice();
  const ordered = [];
  let at = from;
  while (remaining.length) {
    let best = 0;
    let bestDistance = Infinity;
    let reverse = false;
    remaining.forEach((item, i) => {
      const toStart = distance(at, item.sub.start);
      if (toStart < bestDistance) {
        bestDistance = toStart;
        best = i;
        reverse = false;
      }
      if (!item.sub.closed) {
        const toEnd = distance(at, subEnd(item.sub));
        if (toEnd < bestDistance) {
          bestDistance = toEnd;
          best = i;
          reverse = true;
        }
      }
    });
    const item = remaining.splice(best, 1)[0];
    const sub = reverse ? reverseSub(item.sub) : item.sub;
    ordered.push({ ...item, sub });
    at = sub.closed ? sub.start : subEnd(sub); // where the laser head finishes
  }
  return { out: ordered, at };
}

/**
 * Sorts everything into the order the laser should do it.
 * @param {Array<{op: 'engrave'|'score'|'cut', depth: number, sub: object}>} items in sheet coordinates.
 *   depth is how many shapes the item sits inside (0 = outermost).
 * @returns {Array} the same items, reordered (open lines may be reversed)
 */
export function putInCutOrder(items) {
  const groups = [items.filter((item) => item.op === 'engrave'), items.filter((item) => item.op === 'score')];
  // Cuts go deepest first: a hole inside a hole, then the hole, then the outline.
  const cuts = items.filter((item) => item.op === 'cut');
  const depths = [...new Set(cuts.map((cut) => cut.depth))].sort((a, b) => b - a);
  for (const depth of depths) groups.push(cuts.filter((cut) => cut.depth === depth));
  let at = [0, 0];
  const result = [];
  for (const group of groups) {
    const ordered = nearestFirst(group, at);
    result.push(...ordered.out);
    at = ordered.at;
  }
  return result;
}
