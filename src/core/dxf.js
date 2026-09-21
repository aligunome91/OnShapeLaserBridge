// ASCII DXF reader. Produces prims (see geom.js) in the file's own units.

import { TAU, IDENTITY, mulT, transformPrim, dist } from './geom.js';
import { splineToSegs } from './spline.js';

const DEG = Math.PI / 180;

class Ent {
  constructor(type) { this.type = type; this.groups = []; this.children = []; }
  str(code, def = '') { for (const g of this.groups) if (g[0] === code) return g[1]; return def; }
  num(code, def = 0) { for (const g of this.groups) if (g[0] === code) { const v = parseFloat(g[1]); return Number.isFinite(v) ? v : def; } return def; }
  all(code) { const out = []; for (const g of this.groups) if (g[0] === code) out.push(parseFloat(g[1])); return out; }
}

function readGroups(text) {
  if (text.startsWith('AutoCAD Binary DXF')) throw new Error('This is a binary DXF. Export an ASCII (text) DXF instead.');
  const lines = text.split(/\r\n|\r|\n/);
  const groups = [];
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = parseInt(lines[i], 10);
    if (Number.isNaN(code)) continue;
    groups.push([code, lines[i + 1].trim()]);
  }
  if (!groups.some((g) => g[0] === 0 && g[1] === 'SECTION')) throw new Error('This does not look like a DXF file.');
  return groups;
}

function readStructure(groups) {
  const header = {};
  const blocks = new Map();
  const entities = [];
  let section = null, headerVar = null, cur = null, block = null, poly = null;

  const close = () => { cur = null; };
  for (let i = 0; i < groups.length; i++) {
    const [code, val] = groups[i];
    if (code === 0) {
      close();
      if (val === 'SECTION') { section = groups[i + 1] ? groups[i + 1][1] : null; i++; continue; }
      if (val === 'ENDSEC') { section = null; poly = null; block = null; continue; }
      if (val === 'EOF') break;
      if (section === 'BLOCKS' || section === 'ENTITIES') {
        if (val === 'BLOCK') { block = new Ent('BLOCK'); cur = block; continue; }
        if (val === 'ENDBLK') { if (block) blocks.set(block.str(2), block); block = null; continue; }
        const e = new Ent(val);
        cur = e;
        if (val === 'VERTEX' && poly) { poly.children.push(e); continue; }
        if (val === 'SEQEND') { poly = null; cur = null; continue; }
        poly = val === 'POLYLINE' ? e : null;
        (block ? block.children : entities).push(e);
      }
      continue;
    }
    if (section === 'HEADER') {
      if (code === 9) { headerVar = val; header[headerVar] = {}; } else if (headerVar) header[headerVar][code] = val;
    } else if (cur) {
      cur.groups.push([code, val]);
    }
  }
  return { header, blocks, entities };
}

function bulgeArc(p1, p2, b) {
  const d = dist(p1, p2);
  if (d === 0) return null;
  const k = (1 - b * b) / (4 * b);
  const c = [(p1[0] + p2[0]) / 2 - (p2[1] - p1[1]) * k, (p1[1] + p2[1]) / 2 + (p2[0] - p1[0]) * k];
  const r = Math.abs((d * (1 + b * b)) / (4 * b));
  const from = b > 0 ? p1 : p2; // stored counter-clockwise
  let a0 = Math.atan2(from[1] - c[1], from[0] - c[0]);
  if (a0 < 0) a0 += TAU;
  return { kind: 'arc', c, r, a0, sweep: 4 * Math.atan(Math.abs(b)) };
}

function polyPrims(verts, closed) {
  const out = [];
  const n = verts.length;
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const v = verts[i], w = verts[(i + 1) % n];
    const p = Math.abs(v.bulge) > 1e-12 ? bulgeArc(v.p, w.p, v.bulge) : (dist(v.p, w.p) > 0 ? { kind: 'line', a: v.p, b: w.p } : null);
    if (p) out.push(p);
  }
  return out;
}

const SUPPORTED = new Set(['LINE', 'ARC', 'CIRCLE', 'ELLIPSE', 'LWPOLYLINE', 'POLYLINE', 'SPLINE', 'INSERT']);

// Geometry of one entity, before any INSERT transform. Returns null if it cannot be used.
function entityPrims(e) {
  const flip = e.num(230, 1) < 0; // extrusion (0,0,-1): object coordinates have X mirrored
  const fx = (x) => (flip ? -x : x);
  switch (e.type) {
    case 'LINE': {
      const a = [e.num(10), e.num(20)], b = [e.num(11), e.num(21)];
      return dist(a, b) > 0 ? [{ kind: 'line', a, b }] : [];
    }
    case 'CIRCLE':
      return e.num(40) > 0 ? [{ kind: 'arc', c: [fx(e.num(10)), e.num(20)], r: e.num(40), a0: 0, sweep: TAU }] : [];
    case 'ARC': {
      if (!(e.num(40) > 0)) return [];
      let a0 = e.num(50) * DEG, a1 = e.num(51) * DEG;
      let sweep = (a1 - a0) % TAU;
      if (sweep <= 1e-12) sweep += TAU;
      if (flip) a0 = Math.PI - (a0 + sweep);
      a0 = ((a0 % TAU) + TAU) % TAU;
      return [{ kind: 'arc', c: [fx(e.num(10)), e.num(20)], r: e.num(40), a0, sweep }];
    }
    case 'ELLIPSE': {
      const M = [e.num(11), e.num(21)], ratio = e.num(40, 1);
      if (!(Math.hypot(M[0], M[1]) > 0) || !(ratio > 0)) return [];
      const m = flip ? [M[1] * ratio, -M[0] * ratio] : [-M[1] * ratio, M[0] * ratio];
      const t0 = e.num(41, 0);
      let sweep = (e.num(42, TAU) - t0) % TAU;
      if (sweep <= 1e-9) sweep += TAU;
      return [{ kind: 'ell', c: [e.num(10), e.num(20)], M, m, t0, sweep }];
    }
    case 'LWPOLYLINE': {
      const verts = [];
      for (const [code, val] of e.groups) {
        if (code === 10) verts.push({ p: [fx(parseFloat(val)), 0], bulge: 0 });
        else if (code === 20 && verts.length) verts[verts.length - 1].p[1] = parseFloat(val);
        else if (code === 42 && verts.length) verts[verts.length - 1].bulge = (flip ? -1 : 1) * parseFloat(val);
      }
      return polyPrims(verts, (e.num(70) & 1) === 1);
    }
    case 'POLYLINE': {
      const flags = e.num(70);
      if (flags & (16 | 64)) return null; // meshes
      const verts = e.children.map((v) => ({ p: [fx(v.num(10)), v.num(20)], bulge: (flip ? -1 : 1) * v.num(42) }));
      return polyPrims(verts, (flags & 1) === 1);
    }
    case 'SPLINE': {
      const xs = e.all(10), ys = e.all(20), fxs = e.all(11), fys = e.all(21);
      const res = splineToSegs({
        degree: e.num(71, 3),
        knots: e.all(40),
        ctrl: xs.map((x, i) => [x, ys[i]]),
        weights: e.all(41),
        fit: fxs.map((x, i) => [x, fys[i]]),
      });
      return res ? [{ kind: 'bez', segs: res.segs, exact: res.exact }] : null;
    }
    default:
      return null;
  }
}

// Reads a DXF. Returns { header, prims, ignored: {TYPE: count} }.
// Each prim has id (stable for a given file), layer, and src (the DXF entity type).
export function parseDxf(text) {
  const { header, blocks, entities } = readStructure(readGroups(text));
  const prims = [];
  const ignored = {};
  const skip = (type) => { ignored[type] = (ignored[type] || 0) + 1; };

  const emit = (e, id, T, parentLayer, depth) => {
    if (!SUPPORTED.has(e.type)) { skip(e.type); return; }
    let layer = e.str(8, '0');
    if (layer === '0' && parentLayer) layer = parentLayer;
    if (e.type === 'INSERT') {
      const block = blocks.get(e.str(2));
      if (!block || depth > 8) { skip('INSERT'); return; }
      const rot = e.num(50) * DEG, sx = e.num(41, 1), sy = e.num(42, 1);
      const c = Math.cos(rot), s = Math.sin(rot);
      const place = [c * sx, s * sx, -s * sy, c * sy, e.num(10), e.num(20)];
      const base = [1, 0, 0, 1, -block.num(10), -block.num(20)];
      const TT = mulT(T, mulT(place, base));
      block.children.forEach((child, k) => emit(child, `${id}.${k}`, TT, layer, depth + 1));
      return;
    }
    const list = entityPrims(e);
    if (!list) { skip(e.type); return; }
    list.forEach((p, k) => {
      p.id = list.length > 1 ? `${id}.${k}` : id;
      p.layer = layer;
      p.src = e.type;
      prims.push(T === IDENTITY ? p : transformPrim(p, T));
    });
  };

  entities.forEach((e, i) => emit(e, `e${i}`, IDENTITY, null, 0));
  return { header, prims, ignored };
}
