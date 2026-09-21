// SVG reader. Produces prims in millimetres, Y-up (like a DXF), plus a per-prim hint of what
// the drawing's colours say the laser should do: red stroke = cut, blue stroke = score,
// dark fill = engrave. Uses its own small XML reader so it runs the same in tests and browsers.

import { TAU, IDENTITY, mulT, transformPrim, dist } from './geom.js';

// ---------- tiny XML reader (elements and attributes only)
function parseXml(text) {
  const root = { name: '#root', attrs: {}, children: [], text: '' };
  const stack = [root];
  const re = /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<\?[\s\S]*?\?>|<![^>]*>|<\/([^\s>]+)\s*>|<([^\s/>]+)((?:"[^"]*"|'[^']*'|[^>"'])*?)(\/?)>|([^<]+)/g;
  let m;
  while ((m = re.exec(text))) {
    const top = stack[stack.length - 1];
    if (m[1] !== undefined) top.text += m[1];
    else if (m[2] !== undefined) { if (stack.length > 1) stack.pop(); } else if (m[3] !== undefined) {
      const node = { name: m[3].replace(/^.*:/, ''), attrs: {}, children: [], text: '' };
      const ar = /([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
      let a;
      while ((a = ar.exec(m[4]))) node.attrs[a[1]] = a[2] !== undefined ? a[2] : a[3];
      top.children.push(node);
      if (!m[5]) stack.push(node);
    } else if (m[6] !== undefined) top.text += m[6];
  }
  return root;
}

// ---------- lengths, colours, transforms
const UNIT_MM = { mm: 1, cm: 10, in: 25.4, pt: 25.4 / 72, pc: 25.4 / 6, px: 25.4 / 96, '': 25.4 / 96 };
function lengthMm(s) {
  const m = /^\s*([-+]?[\d.]+(?:e[-+]?\d+)?)\s*(mm|cm|in|pt|pc|px)?\s*$/i.exec(s || '');
  return m ? parseFloat(m[1]) * UNIT_MM[(m[2] || '').toLowerCase()] : null;
}

const NAMED = { black: [0, 0, 0], white: [255, 255, 255], red: [255, 0, 0], blue: [0, 0, 255], lime: [0, 255, 0], green: [0, 128, 0], gray: [128, 128, 128], grey: [128, 128, 128], yellow: [255, 255, 0] };
export function parseColour(s) {
  if (!s) return undefined;
  s = s.trim().toLowerCase();
  if (s === 'none' || s === 'transparent') return null;
  let m = /^#([0-9a-f]{3})$/.exec(s);
  if (m) return [...m[1]].map((h) => parseInt(h + h, 16));
  m = /^#([0-9a-f]{6})/.exec(s);
  if (m) return [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16));
  m = /^rgba?\(([^)]+)\)/.exec(s);
  if (m) return m[1].split(/[\s,/]+/).slice(0, 3).map((v) => (v.endsWith('%') ? Math.round(parseFloat(v) * 2.55) : parseFloat(v)));
  return NAMED[s] || [0, 0, 0]; // an unknown paint (gradient, odd name) still means "painted"
}

// What a stroke and fill colour mean in the shop's convention. Returns an op or null.
export function hintFromPaint(stroke, fill) {
  const isRed = (c) => c && c[0] > 180 && c[1] < 90 && c[2] < 90;
  const isBlue = (c) => c && c[2] > 180 && c[0] < 90 && c[1] < 90;
  const isWhite = (c) => c && c[0] > 245 && c[1] > 245 && c[2] > 245;
  const line = isRed(stroke) ? 'cut' : isBlue(stroke) ? 'score' : null;
  const filled = fill && !isWhite(fill) && !isRed(fill) && !isBlue(fill);
  if (filled) {
    // grey fills keep their darkness: 50% grey comes in as engrave:50
    const dark = Math.round((1 - (0.299 * fill[0] + 0.587 * fill[1] + 0.114 * fill[2]) / 255) * 100);
    return `engrave${dark < 97 ? `:${Math.max(5, dark)}` : ''}${line ? `+${line}` : ''}`;
  }
  if (line) return line;
  if (!stroke && isWhite(fill)) return 'skip-background';
  return null;
}

function parseTransform(s) {
  let T = IDENTITY;
  const re = /(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)/g;
  let m;
  while ((m = re.exec(s || ''))) {
    const v = m[2].split(/[\s,]+/).filter(Boolean).map(parseFloat);
    let M = IDENTITY;
    if (m[1] === 'matrix' && v.length === 6) M = v;
    else if (m[1] === 'translate') M = [1, 0, 0, 1, v[0] || 0, v[1] || 0];
    else if (m[1] === 'scale') M = [v[0], 0, 0, v.length > 1 ? v[1] : v[0], 0, 0];
    else if (m[1] === 'rotate') {
      const a = (v[0] * Math.PI) / 180, c = Math.cos(a), sn = Math.sin(a);
      M = [c, sn, -sn, c, 0, 0];
      if (v.length === 3) M = mulT([1, 0, 0, 1, v[1], v[2]], mulT(M, [1, 0, 0, 1, -v[1], -v[2]]));
    } else if (m[1] === 'skewX') M = [1, 0, Math.tan((v[0] * Math.PI) / 180), 1, 0, 0];
    else if (m[1] === 'skewY') M = [1, Math.tan((v[0] * Math.PI) / 180), 0, 1, 0, 0];
    T = mulT(T, M);
  }
  return T;
}

// ---------- path data
// SVG endpoint arc -> ellipse prim (SVG spec, implementation notes F.6.5)
function arcPrim(p0, rx, ry, phiDeg, large, sweepFlag, p1) {
  rx = Math.abs(rx); ry = Math.abs(ry);
  if (rx === 0 || ry === 0 || dist(p0, p1) === 0) return dist(p0, p1) > 0 ? { kind: 'line', a: p0, b: p1 } : null;
  const phi = (phiDeg * Math.PI) / 180, c = Math.cos(phi), s = Math.sin(phi);
  const dx = (p0[0] - p1[0]) / 2, dy = (p0[1] - p1[1]) / 2;
  const x1 = c * dx + s * dy, y1 = -s * dx + c * dy;
  const lam = (x1 * x1) / (rx * rx) + (y1 * y1) / (ry * ry);
  if (lam > 1) { rx *= Math.sqrt(lam); ry *= Math.sqrt(lam); }
  const num = rx * rx * ry * ry - rx * rx * y1 * y1 - ry * ry * x1 * x1;
  const k = (large !== sweepFlag ? 1 : -1) * Math.sqrt(Math.max(0, num / (rx * rx * y1 * y1 + ry * ry * x1 * x1)));
  const cx1 = (k * rx * y1) / ry, cy1 = (-k * ry * x1) / rx;
  const centre = [c * cx1 - s * cy1 + (p0[0] + p1[0]) / 2, s * cx1 + c * cy1 + (p0[1] + p1[1]) / 2];
  const ang = (x, y) => Math.atan2(y, x);
  const t1 = ang((x1 - cx1) / rx, (y1 - cy1) / ry);
  let dt = ang((-x1 - cx1) / rx, (-y1 - cy1) / ry) - t1;
  if (sweepFlag && dt < 0) dt += TAU;
  if (!sweepFlag && dt > 0) dt -= TAU;
  const M = [c * rx, s * rx], m = [-s * ry, c * ry];
  // ell prims always sweep forwards; going the other way round is the same ellipse with m reversed
  return dt >= 0 ? { kind: 'ell', c: centre, M, m, t0: t1, sweep: dt } : { kind: 'ell', c: centre, M, m: [-m[0], -m[1]], t0: -t1, sweep: -dt };
}

// Returns { prims, closedAll } for one path's data. closeForFill adds the implicit closing line.
export function pathPrims(d, closeForFill) {
  const tokens = [];
  const re = /([MmLlHhVvCcSsQqTtAaZz])|([-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?)/g;
  let m;
  while ((m = re.exec(d || ''))) tokens.push(m[1] || parseFloat(m[2]));
  const prims = [];
  let i = 0, cmd = null, cur = [0, 0], start = [0, 0], lastC = null, lastQ = null, open = false;
  const num = () => tokens[i++];
  const flag = () => { // arc flags may be written without separators ("1 0" as "10"); the tokenizer keeps numbers whole, which covers normal exporters
    return num() ? 1 : 0;
  };
  const line = (to) => { if (dist(cur, to) > 0) prims.push({ kind: 'line', a: cur, b: to }); cur = to; };
  const closeSub = () => { if (open) line(start); open = false; };
  while (i < tokens.length) {
    if (typeof tokens[i] === 'string') cmd = tokens[i++];
    else if (cmd === 'M') cmd = 'L'; else if (cmd === 'm') cmd = 'l';
    if (cmd === null) break;
    const rel = cmd === cmd.toLowerCase() && cmd !== 'z';
    const pt = () => { const x = num(), y = num(); return rel ? [cur[0] + x, cur[1] + y] : [x, y]; };
    const C = cmd.toUpperCase();
    if (C === 'Z') { line(start); open = false; lastC = lastQ = null; continue; }
    if (i >= tokens.length) break;
    if (C === 'M') { if (closeForFill) closeSub(); cur = pt(); start = cur; open = true; lastC = lastQ = null; continue; }
    open = true;
    if (C === 'L') { line(pt()); lastC = lastQ = null; } else if (C === 'H') { const x = num(); line([rel ? cur[0] + x : x, cur[1]]); lastC = lastQ = null; } else if (C === 'V') { const y = num(); line([cur[0], rel ? cur[1] + y : y]); lastC = lastQ = null; } else if (C === 'C' || C === 'S') {
      const c1 = C === 'C' ? pt() : (lastC ? [2 * cur[0] - lastC[0], 2 * cur[1] - lastC[1]] : cur);
      const c2 = pt(), to = pt();
      prims.push({ kind: 'bez', segs: [[cur, c1, c2, to]] });
      lastC = c2; lastQ = null; cur = to;
    } else if (C === 'Q' || C === 'T') {
      const q = C === 'Q' ? pt() : (lastQ ? [2 * cur[0] - lastQ[0], 2 * cur[1] - lastQ[1]] : cur);
      const to = pt();
      prims.push({ kind: 'bez', segs: [[cur, [cur[0] + (2 / 3) * (q[0] - cur[0]), cur[1] + (2 / 3) * (q[1] - cur[1])], [to[0] + (2 / 3) * (q[0] - to[0]), to[1] + (2 / 3) * (q[1] - to[1])], to]] });
      lastQ = q; lastC = null; cur = to;
    } else if (C === 'A') {
      const rx = num(), ry = num(), phi = num(), large = flag(), sw = flag(), to = pt();
      const p = arcPrim(cur, rx, ry, phi, large, sw, to);
      if (p) prims.push(p);
      cur = to; lastC = lastQ = null;
    } else break;
  }
  if (closeForFill) closeSub();
  return prims;
}

const rectPath = (x, y, w, h, rx, ry) => {
  if (!(rx > 0) && !(ry > 0)) return `M${x} ${y}H${x + w}V${y + h}H${x}Z`;
  rx = Math.min(rx > 0 ? rx : ry, w / 2); ry = Math.min(ry > 0 ? ry : rx, h / 2);
  return `M${x + rx} ${y}H${x + w - rx}A${rx} ${ry} 0 0 1 ${x + w} ${y + ry}V${y + h - ry}A${rx} ${ry} 0 0 1 ${x + w - rx} ${y + h}H${x + rx}A${rx} ${ry} 0 0 1 ${x} ${y + h - ry}V${y + ry}A${rx} ${ry} 0 0 1 ${x + rx} ${y}Z`;
};

// ---------- the reader
const SKIP = new Set(['defs', 'clipPath', 'mask', 'pattern', 'symbol', 'marker', 'metadata', 'title', 'desc', 'style', 'linearGradient', 'radialGradient', 'filter', 'namedview', 'script']);

export function readSvg(text) {
  const doc = parseXml(text);
  const svg = doc.children.find((n) => n.name === 'svg');
  if (!svg) throw new Error('This does not look like an SVG file.');

  // class rules from <style> blocks (Illustrator writes colours this way)
  const rules = {};
  const byId = new Map();
  const scan = (n) => {
    if (n.attrs.id) byId.set(n.attrs.id, n);
    if (n.name === 'style') {
      const re = /([^{}]+)\{([^}]*)\}/g;
      let m;
      while ((m = re.exec(n.text))) for (const sel of m[1].split(',')) { const c = /^\s*\.([\w-]+)\s*$/.exec(sel); if (c) rules[c[1]] = { ...(rules[c[1]] || {}), ...declarations(m[2]) }; }
    }
    n.children.forEach(scan);
  };
  const declarations = (s) => Object.fromEntries((s || '').split(';').map((kv) => kv.split(':').map((x) => x.trim())).filter((kv) => kv.length === 2 && kv[0]));
  scan(svg);

  // user units -> mm
  const vb = (svg.attrs.viewBox || '').split(/[\s,]+/).filter(Boolean).map(parseFloat);
  const wMm = lengthMm(svg.attrs.width), hMm = lengthMm(svg.attrs.height);
  let sx = UNIT_MM.px, sy = UNIT_MM.px, ox = 0, oy = 0;
  if (vb.length === 4 && vb[2] > 0 && vb[3] > 0) {
    ox = vb[0]; oy = vb[1];
    if (wMm && hMm) { sx = wMm / vb[2]; sy = hMm / vb[3]; } else if (wMm) sx = sy = wMm / vb[2]; else if (hMm) sx = sy = hMm / vb[3];
  }
  const toMm = [sx, 0, 0, -sy, -ox * sx, oy * sy]; // also flips Y: SVG is Y-down, parts are Y-up

  const prims = [], hints = {}, ignored = {};
  let count = 0;
  const skip = (name) => { ignored[name] = (ignored[name] || 0) + 1; };

  const walk = (n, T, inherited, depth) => {
    if (SKIP.has(n.name)) return;
    const own = { ...(n.attrs.class ? n.attrs.class.split(/\s+/).reduce((acc, c) => ({ ...acc, ...(rules[c] || {}) }), {}) : {}) };
    for (const k of ['stroke', 'fill', 'display', 'visibility']) if (n.attrs[k] !== undefined) own[k] = n.attrs[k];
    Object.assign(own, declarations(n.attrs.style));
    const st = { ...inherited };
    for (const k of ['stroke', 'fill', 'visibility']) if (own[k] !== undefined && own[k] !== 'inherit') st[k] = own[k];
    if (own.display === 'none') return;
    const TT = n.attrs.transform ? mulT(T, parseTransform(n.attrs.transform)) : T;

    if (n.name === 'g' || n.name === 'svg' || n.name === 'a' || n.name === 'switch') { n.children.forEach((c) => walk(c, TT, st, depth)); return; }
    if (n.name === 'use') {
      const ref = byId.get((n.attrs.href || n.attrs['xlink:href'] || '').replace(/^#/, ''));
      if (!ref || depth > 8) { skip('use'); return; }
      walk(ref, mulT(TT, [1, 0, 0, 1, parseFloat(n.attrs.x) || 0, parseFloat(n.attrs.y) || 0]), st, depth + 1);
      return;
    }
    if (st.visibility === 'hidden') return;
    const stroke = parseColour(st.stroke === undefined ? 'none' : st.stroke);
    const fill = parseColour(st.fill === undefined ? 'black' : st.fill);
    const f = (k) => parseFloat(n.attrs[k]) || 0;
    let list = null;
    if (n.name === 'path') list = pathPrims(n.attrs.d, Boolean(fill));
    else if (n.name === 'rect') list = f('width') > 0 && f('height') > 0 ? pathPrims(rectPath(f('x'), f('y'), f('width'), f('height'), f('rx'), f('ry')), true) : [];
    else if (n.name === 'circle') list = f('r') > 0 ? [{ kind: 'arc', c: [f('cx'), f('cy')], r: f('r'), a0: 0, sweep: TAU }] : [];
    else if (n.name === 'ellipse') list = f('rx') > 0 && f('ry') > 0 ? [{ kind: 'ell', c: [f('cx'), f('cy')], M: [f('rx'), 0], m: [0, f('ry')], t0: 0, sweep: TAU }] : [];
    else if (n.name === 'line') list = pathPrims(`M${f('x1')} ${f('y1')}L${f('x2')} ${f('y2')}`, false);
    else if (n.name === 'polyline' || n.name === 'polygon') list = pathPrims(`M${n.attrs.points || ''}${n.name === 'polygon' ? 'Z' : ''}`, Boolean(fill));
    else { skip(n.name); return; }

    const hint = hintFromPaint(stroke, fill);
    if (hint === 'skip-background' || (!stroke && !fill)) return; // invisible, or a white backdrop
    const full = mulT(toMm, TT);
    for (const p of list) {
      const q = transformPrim({ ...p, id: `s${count++}`, layer: 'SVG', src: n.name.toUpperCase() }, full);
      prims.push(q);
      if (hint) hints[q.id] = hint;
    }
  };
  walk(svg, IDENTITY, {}, 0);
  return { prims, hints, ignored };
}
