// Cut order: fills, then score lines, then inner cuts (deepest first), outer cuts last.
// Within each group, nearest-neighbour travel starting from the top-left of the sheet.

import { dist } from './geom.js';
import { reverseSub, subEnd } from './path.js';

function nearestFirst(items, from) {
  const left = items.slice();
  const out = [];
  let at = from;
  while (left.length) {
    let best = 0, bestD = Infinity, flip = false;
    left.forEach((it, i) => {
      const d0 = dist(at, it.sub.start);
      if (d0 < bestD) { bestD = d0; best = i; flip = false; }
      if (!it.sub.closed) {
        const d1 = dist(at, subEnd(it.sub));
        if (d1 < bestD) { bestD = d1; best = i; flip = true; }
      }
    });
    const it = left.splice(best, 1)[0];
    const sub = flip ? reverseSub(it.sub) : it.sub;
    out.push({ ...it, sub });
    at = sub.closed ? sub.start : subEnd(sub);
  }
  return { out, at };
}

// items: [{ op:'engrave'|'score'|'cut', depth, sub (sheet coordinates) }]
export function orderItems(items) {
  const groups = [items.filter((i) => i.op === 'engrave'), items.filter((i) => i.op === 'score')];
  const cuts = items.filter((i) => i.op === 'cut');
  const depths = [...new Set(cuts.map((c) => c.depth))].sort((a, b) => b - a);
  for (const d of depths) groups.push(cuts.filter((c) => c.depth === d));
  let at = [0, 0];
  const result = [];
  for (const g of groups) { const r = nearestFirst(g, at); result.push(...r.out); at = r.at; }
  return result;
}
