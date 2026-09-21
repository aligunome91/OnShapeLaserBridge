// Turns placed parts into the ordered list of objects that gets written to PDF or SVG.
//
// Export object: { kind:'stroke'|'fill', rgb:[r,g,b], widthMm, subs:[sub] } in sheet
// coordinates: millimetres, origin at the top-left of the bed, Y pointing down.

import { mulT, applyT, transformPrim } from './geom.js';
import { transformSub } from './path.js';
import { orderItems } from './order.js';
import { dedupe } from './dedupe.js';

export const DEFAULT_PROFILE = {
  name: 'Universal 24 x 12 in',
  version: 1,
  bed: { w: 609.6, h: 304.8 },
  hairline: 0.0254, // 0.001 in
  colors: { cut: [255, 0, 0], score: [0, 0, 255], engrave: [0, 0, 0] },
  margin: 3,
  spacing: 5,
  tolerance: 0.01,
  defaultUnit: 'in',
};

// Engraving darkness (percent black) -> the grey written to the file, equal R = G = B.
export const greyFor = (shade) => { const g = Math.round(255 * (1 - shade / 100)); return [g, g, g]; };

// Part coordinates -> a box whose top-left corner is at 0,0, after turning the part by deg
// (clockwise as seen on screen). This is the one place where Y flips: DXF is Y-up; the sheet
// (like the laser software and the screen) is Y-down. With deg = 0 the part keeps the
// orientation it had in Onshape.
function placement(part, deg = 0) {
  if (!part._place) part._place = new Map();
  const key = ((deg % 360) + 360) % 360;
  if (part._place.has(key)) return part._place.get(key);
  const quarter = key % 90 === 0;
  const rad = (key * Math.PI) / 180;
  const c = quarter ? [1, 0, -1, 0][key / 90] : Math.cos(rad), s = quarter ? [0, 1, 0, -1][key / 90] : Math.sin(rad);
  const T = mulT([c, s, -s, c, 0, 0], [1, 0, 0, -1, 0, 0]);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const see = (q) => { const r = applyT(T, q); x0 = Math.min(x0, r[0]); y0 = Math.min(y0, r[1]); x1 = Math.max(x1, r[0]); y1 = Math.max(y1, r[1]); };
  if (quarter || !part.paths.length) {
    const b = part.bbox;
    [[b[0], b[1]], [b[2], b[1]], [b[2], b[3]], [b[0], b[3]]].forEach(see);
  } else for (const p of part.paths) p.poly.forEach(see);
  const res = { T: mulT([1, 0, 0, 1, -x0, -y0], T), size: [x1 - x0, y1 - y0] };
  part._place.set(key, res);
  return res;
}

export const placedSize = (part, deg = 0) => placement(part, deg).size;

// pos is the top-left corner of the turned part's box on the sheet.
export const partTransform = (part, pos, deg = 0) => mulT([1, 0, 0, 1, pos[0], pos[1]], placement(part, deg).T);

// placed: [{ part, pos:[x,y], rot (degrees) }]
export function buildJob(placed, profile = DEFAULT_PROFILE) {
  const items = [];
  for (const { part, pos, rot } of placed) {
    const T = partTransform(part, pos, rot);
    if (part.image) {
      // unit square (image upright, Y up) -> part coordinates -> sheet
      const M = mulT(T, [part.bbox[2], 0, 0, part.bbox[3], 0, 0]);
      items.push({ op: 'engrave', depth: 0, image: { ...part.image, M }, sub: { start: pos, segs: [], closed: true } });
    }
    for (const p of part.paths) {
      if (p.invalid) continue;
      if (p.fill) {
        // Even-odd fill: direct children are left clear, unless the student set one to "ignore".
        const subs = [p, ...part.paths.filter((c) => c.parent === p && c.closed && c.op !== 'ignore')].map((q) => transformSub(q.sub, T));
        items.push({ op: 'engrave', shade: p.shade, depth: p.depth, sub: subs[0], subs });
      }
      if (p.line) {
        // Extra line types (profile.lines, keyed "pen-Green" etc.) have their own colour and say whether
        // they cut through. One that is no longer set up falls back to an ordinary score line.
        const extra = p.line.startsWith('pen-') ? (profile.lines && profile.lines[p.line]) || { rgb: profile.colors.score, cuts: false } : null;
        items.push({ op: extra ? (extra.cuts ? 'cut' : 'score') : p.line, rgb: extra && extra.rgb, depth: p.depth, sub: transformSub(p.sub, T) });
      }
    }
  }
  return orderItems(items).map((it) => (it.image ? { kind: 'image', op: 'engrave', ...it.image } : {
    kind: it.op === 'engrave' ? 'fill' : 'stroke',
    rgb: it.rgb || (it.op === 'engrave' && it.shade < 100 ? greyFor(it.shade) : profile.colors[it.op]),
    widthMm: profile.hairline,
    op: it.op,
    subs: it.op === 'engrave' ? it.subs : [it.sub], // a stroked open path may have been reversed by ordering
  }));
}

// How many lasered lines lie on top of a line from another part. Stacked lines make the
// laser pass twice over the same spot, which is a fire risk. (Within a part they were
// already removed on import, so anything found here comes from how parts are placed.)
export function stackedLines(placed) {
  const all = [];
  placed.forEach(({ part, pos, rot }, i) => {
    const T = partTransform(part, pos, rot);
    for (const p of part.paths) {
      if (!p.line || p.invalid) continue;
      for (const it of p.items) all.push({ ...transformPrim(part.prims[it.prim], T), id: `${i}:${part.prims[it.prim].id}` });
    }
  });
  return dedupe(all, 0.05).removed;
}
