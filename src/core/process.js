// Import pipeline: DXF text -> prims in mm -> de-duplicated, joined, nested paths with operations.

import { parseDxf } from './dxf.js';
import { readSvg } from './svgin.js';
import { readPdf } from './pdfin.js';
import { decideUnits, layerDefaultOn, UNIT_SCALE } from './units.js';
import { transformPrim, scaleT, primStart, primEnd, primLength as lengthOf, bboxOfPoints } from './geom.js';
import { dedupe } from './dedupe.js';
import { join } from './join.js';
import { subPoints, polygonArea, pointInPolygon } from './path.js';

// Parse once. Units and layers can then be changed without re-reading the file.
export function readDxf(text, { defaultUnit = 'in' } = {}) {
  const { header, prims, ignored } = parseDxf(text);
  const layers = {};
  for (const p of prims) {
    if (!layers[p.layer]) layers[p.layer] = { count: 0, on: layerDefaultOn(p.layer) };
    layers[p.layer].count++;
  }
  // If the defaults would hide everything, show everything rather than an empty part.
  if (prims.length && !Object.values(layers).some((l) => l.on)) for (const l of Object.values(layers)) l.on = true;
  return { rawPrims: prims, ignored, layers, units: decideUnits(header, defaultUnit) };
}

// Reads any supported vector file. data is an ArrayBuffer. DXF keeps its own units and layers;
// SVG and PDF arrive in millimetres with colour hints (red = cut, blue = score, dark fill = engrave).
export async function readVectorFile(name, data, { defaultUnit = 'in' } = {}) {
  const bytes = new Uint8Array(data);
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 2048));
  const ext = (/\.([a-z0-9]+)$/i.exec(name) || [, ''])[1].toLowerCase();
  const kind = head.startsWith('%PDF-') || ext === 'pdf' ? 'pdf' : ext === 'svg' || /<svg[\s>]/i.test(head) ? 'svg' : 'dxf';
  if (kind === 'dxf') return { ...readDxf(new TextDecoder('utf-8').decode(bytes), { defaultUnit }), kind };
  const { prims, hints, ignored } = kind === 'pdf' ? await readPdf(data) : readSvg(new TextDecoder('utf-8').decode(bytes));
  const layer = kind.toUpperCase();
  return { rawPrims: prims, ignored, hints, kind, fixedUnits: true, layers: { [layer]: { count: prims.length, on: true } }, units: { unit: 'mm', source: 'file' } };
}

// An op is one of: cut, score, an extra line type such as "pen-Green", ignore, hole, or engrave with an optional darkness and edge,
// written like "engrave", "engrave:60" (60% black), "engrave+score", "engrave:60+cut".
export function parseOp(op) {
  const [head, edge = null] = op.split('+');
  const [base, shade] = head.split(':');
  return { base, shade: shade === undefined ? 100 : parseFloat(shade), edge };
}
export function makeOp({ base, shade = 100, edge = null }) {
  if (base !== 'engrave') return base;
  return `engrave${shade < 100 ? `:${Math.round(shade)}` : ''}${edge ? `+${edge}` : ''}`;
}

// Starting choices for a file that came with colours: { entity id: op }.
export function opsFromHints(file, part) {
  const ops = {};
  if (!file.hints) return ops;
  const result = new Map(); // path -> { fill, line } as resolved here
  for (const p of [...part.paths].sort((x, y) => x.depth - y.depth)) {
    // a line drawn twice (a fill and an outline on the same shape) was merged on import; use both colours
    const hs = p.items.flatMap((it) => { const q = part.prims[it.prim]; return [q.id, ...(q.absorbed || [])]; }).map((id) => file.hints[id]).filter(Boolean);
    const filled = hs.find((h) => h.startsWith('engrave'));
    let fill = p.closed && Boolean(filled);
    let line = hs.map((h) => (h.startsWith('engrave') ? parseOp(h).edge : h)).find(Boolean) || null;
    const up = p.parent && result.get(p.parent);
    if (up && up.fill) { fill = false; if (line === up.line || (line === null)) line = 'inherit'; } // the inside edge of a filled shape
    result.set(p, { fill, line: line === 'inherit' ? null : line });
    if (line === 'inherit') continue;
    const op = fill ? makeOp({ base: 'engrave', shade: parseOp(filled).shade, edge: line }) : line;
    if (!op || op === (p.closed ? 'cut' : 'score')) continue;
    for (const id of p.primIds) ops[id] = op;
  }
  return ops;
}

const sortKey = (p) => {
  const a = primStart(p), b = primEnd(p);
  const [lo, hi] = a[0] < b[0] || (a[0] === b[0] && a[1] <= b[1]) ? [a, b] : [b, a];
  return [lo[0], lo[1], hi[0], hi[1]];
};

// options: unit, tol (mm), links (closed gaps), ops (student choices, keyed by source entity id
// so they survive re-joining: { 'e12': 'engrave', ... }), moves (shapes the student shifted inside
// the part, also by entity id, in mm: { 'e12': [dx, dy] })
export function processPart(file, { unit = file.units.unit, tol = 0.01, links = [], ops = {}, moves = {} } = {}) {
  const T = scaleT(UNIT_SCALE[unit]);
  let prims = file.rawPrims.filter((p) => file.layers[p.layer].on).map((p) => {
    const q = transformPrim(p, T), m = moves[p.id];
    return m ? transformPrim(q, [1, 0, 0, 1, m[0], m[1]]) : q;
  });

  // Same result whatever order the entities were in.
  const keyed = prims.map((p) => [sortKey(p), p]);
  keyed.sort((x, y) => { for (let i = 0; i < 4; i++) if (x[0][i] !== y[0][i]) return x[0][i] - y[0][i]; return x[1].id < y[1].id ? -1 : 1; });
  prims = keyed.map((k) => k[1]);

  const dd = dedupe(prims, tol);
  prims = dd.prims;
  const { paths, gaps, junctions } = join(prims, tol, links);

  const bbox = [Infinity, Infinity, -Infinity, -Infinity];
  paths.forEach((path, i) => {
    path.id = `p${i}`;
    path.poly = subPoints(path.sub, 0.05);
    path.bbox = bboxOfPoints(path.poly);
    bboxOfPoints([[path.bbox[0], path.bbox[1]], [path.bbox[2], path.bbox[3]]], bbox);
    path.area = path.closed ? polygonArea(path.poly) : 0;
    path.parent = null;
    path.depth = 0;
  });

  // Containment: parent is the smallest closed path that contains this one.
  const closed = paths.filter((p) => p.closed).sort((a, b) => a.area - b.area);
  for (const p of paths) {
    const q = p.poly[0];
    for (const c of closed) {
      if (c === p || c.area <= p.area) continue;
      if (q[0] < c.bbox[0] || q[0] > c.bbox[2] || q[1] < c.bbox[1] || q[1] > c.bbox[3]) continue;
      if (pointInPolygon(q, c.poly)) { p.parent = c; break; }
    }
  }
  const depthOf = (p) => (p.parent ? depthOf(p.parent) + 1 : 0);
  for (const p of paths) p.depth = depthOf(p);

  // Operation: the student's choice if there is one (by greatest length when a path's entities
  // disagree), otherwise closed -> cut, open -> score. Nothing is auto-assigned to engrave.
  for (const p of [...paths].sort((a, b) => a.depth - b.depth)) {
    const tally = {};
    for (const it of p.items) {
      const op = ops[prims[it.prim].id];
      if (op) tally[op] = (tally[op] || 0) + lengthOf(prims[it.prim]);
    }
    const chosen = Object.keys(tally).sort((a, b) => tally[b] - tally[a])[0];
    p.explicit = Boolean(chosen);
    // op is one of: cut, score, engrave, engrave+score, engrave+cut, ignore, hole
    p.op = chosen || (p.closed ? 'cut' : 'score');
    const { base, shade, edge } = parseOp(p.op);
    p.fill = base === 'engrave';
    p.shade = shade; // percent black, for engraving
    // a line is cut, score, or one of the shop's own extra line types ("pen-Green" and so on)
    p.line = base === 'cut' || base === 'score' || base.startsWith('pen-') ? base : (p.fill && edge) || null;
    // The inside edge of an engraved shape (the middle of an "O") is not lasered on its own
    // unless the student says otherwise. If the engraving has a scored edge, the inside edge
    // is scored too, so the whole engraving gets a crisp outline. It is never cut automatically.
    if (!p.explicit && p.parent && p.parent.fill) { p.op = 'hole'; p.fill = false; p.line = p.parent.line === 'score' ? 'score' : null; }
    p.invalid = p.fill && !p.closed;
    // every source entity behind this path, including duplicates that were merged into it
    p.primIds = p.items.flatMap((it) => [prims[it.prim].id, ...(prims[it.prim].absorbed || [])]);
  }

  return {
    prims, paths, gaps, junctions,
    bbox: paths.length ? bbox : [0, 0, 0, 0],
    duplicatesRemoved: dd.removed,
    bridges: paths.reduce((s, p) => s + p.sub.bridges, 0),
  };
}
