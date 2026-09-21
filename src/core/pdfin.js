// PDF reader for vector artwork (for example files saved from Illustrator, Inkscape, or
// LaserBridge itself). It reads drawn paths only: no text, images, or clipping. It does not
// walk the PDF's object tree; it unpacks every content stream it can find, which is enough
// for ordinary single-page artwork.

import { IDENTITY, mulT, applyT, dist } from './geom.js';
import { hintFromPaint } from './svgin.js';

async function inflate(bytes) {
  const ds = new DecompressionStream('deflate');
  const out = new Response(new Blob([bytes]).stream().pipeThrough(ds));
  return new Uint8Array(await out.arrayBuffer());
}

const latin1 = (bytes) => { let s = ''; for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192)); return s; };

async function contentStreams(bytes) {
  const text = latin1(bytes);
  const pages = [], forms = [];
  const re = /stream\r?\n/g;
  let m;
  while ((m = re.exec(text))) {
    const dictStart = text.lastIndexOf('obj', m.index);
    const dict = text.slice(dictStart, m.index);
    const begin = m.index + m[0].length;
    let end = text.indexOf('endstream', begin);
    if (end < 0) break;
    const len = /\/Length\s+(\d+)(?!\s+\d+\s+R)/.exec(dict);
    if (len) { const L = parseInt(len[1], 10); if (/^\r?\n?endstream/.test(text.slice(begin + L, begin + L + 12))) end = begin + L; }
    re.lastIndex = end;
    if (/\/Subtype\s*\/Image|\/Type\s*\/(XRef|ObjStm|Metadata|Pattern)|\/Length1\b|\/FontFile|\/Subtype\s*\/(Type1C|CIDFontType0C|OpenType|XML)|\/N\s+\d+\s*\/Alternate/.test(dict)) continue;
    const filters = (/\/Filter\s*(\[[^\]]*\]|\/\w+)/.exec(dict) || [, ''])[1];
    let data = bytes.subarray(begin, end);
    if (/Flate/.test(filters)) { try { data = await inflate(data); } catch (_) { continue; } } else if (filters) continue;
    const body = latin1(data);
    if (!/(^|\s)(re|l|c)\s[\s\S]*?(^|\s)(S|s|f|F|f\*|B|B\*|b|b\*)(\s|$)/.test(body)) continue;
    (/\/Subtype\s*\/Form/.test(dict) ? forms : pages).push(body);
  }
  return pages.length ? pages : forms;
}

function* tokens(s) {
  const re = /%[^\r\n]*|\((?:\\.|[^\\()]|\((?:\\.|[^\\()])*\))*\)|<<|>>|<[0-9A-Fa-f\s]*>|\[|\]|\/[^\s()<>[\]{}/%]*|[-+]?(?:\d+\.?\d*|\.\d+)|[A-Za-z'"*]+/g;
  let m;
  while ((m = re.exec(s))) {
    const t = m[0];
    if (t[0] === '%') continue;
    if (t === 'ID') { const e = s.indexOf('EI', re.lastIndex); re.lastIndex = e < 0 ? s.length : e + 2; yield 'EI'; continue; }
    yield t;
  }
}

const cmyk = (c, m, y, k) => [255 * (1 - c) * (1 - k), 255 * (1 - m) * (1 - k), 255 * (1 - y) * (1 - k)];
const colourOf = (v) => (v.length === 1 ? [v[0] * 255, v[0] * 255, v[0] * 255] : v.length === 3 ? v.map((x) => x * 255) : v.length === 4 ? cmyk(...v) : [0, 0, 0]);

export async function readPdf(arrayBuffer) {
  const bytes = new Uint8Array(arrayBuffer);
  if (latin1(bytes.subarray(0, 5)) !== '%PDF-') throw new Error('This does not look like a PDF file.');
  const streams = await contentStreams(bytes);
  const K = 25.4 / 72;
  const prims = [], hints = {}, ignored = {};
  let count = 0, sawText = false;

  for (const body of streams) {
    let gs = { T: IDENTITY, stroke: [0, 0, 0], fill: [0, 0, 0] };
    const stack = [];
    let nums = [], subs = [], cur = null;
    const P = (x, y) => { const q = applyT(gs.T, [x, y]); return [q[0] * K, q[1] * K]; };
    const lineTo = (sub, to) => { if (dist(sub.at, to) > 0) sub.prims.push({ kind: 'line', a: sub.at, b: to }); sub.at = to; };
    const paint = (stroke, fill, close) => {
      const hint = hintFromPaint(stroke ? gs.stroke : null, fill ? gs.fill : null);
      if (hint !== 'skip-background') for (const sub of subs) {
        if ((close || fill) && sub.prims.length) lineTo(sub, sub.start);
        for (const p of sub.prims) { const id = `f${count++}`; prims.push({ ...p, id, layer: 'PDF', src: 'PATH' }); if (hint) hints[id] = hint; }
      }
      subs = []; cur = null;
    };
    for (const t of tokens(body)) {
      if (/^[-+.\d]/.test(t)) { nums.push(parseFloat(t)); continue; }
      const n = nums; nums = [];
      switch (t) {
        case 'q': stack.push({ ...gs }); break;
        case 'Q': if (stack.length) gs = stack.pop(); break;
        case 'cm': if (n.length === 6) gs = { ...gs, T: mulT(gs.T, n) }; break;
        case 'm': cur = { start: P(n[0], n[1]), at: null, prims: [] }; cur.at = cur.start; subs.push(cur); break;
        case 'l': if (cur) lineTo(cur, P(n[0], n[1])); break;
        case 'c': case 'v': case 'y': if (cur) {
          const to = P(n[n.length - 2], n[n.length - 1]);
          const c1 = t === 'v' ? cur.at : P(n[0], n[1]);
          const c2 = t === 'c' ? P(n[2], n[3]) : t === 'v' ? P(n[0], n[1]) : to;
          cur.prims.push({ kind: 'bez', segs: [[cur.at, c1, c2, to]] });
          cur.at = to;
        } break;
        case 'h': if (cur) lineTo(cur, cur.start); break;
        case 're': {
          const [x, y, w, h] = n;
          cur = { start: P(x, y), at: null, prims: [] }; cur.at = cur.start; subs.push(cur);
          lineTo(cur, P(x + w, y)); lineTo(cur, P(x + w, y + h)); lineTo(cur, P(x, y + h)); lineTo(cur, cur.start);
          break;
        }
        case 'S': paint(true, false, false); break;
        case 's': paint(true, false, true); break;
        case 'f': case 'F': case 'f*': paint(false, true, true); break;
        case 'B': case 'B*': paint(true, true, false); break;
        case 'b': case 'b*': paint(true, true, true); break;
        case 'n': subs = []; cur = null; break; // a clipping path or nothing: not drawn
        case 'RG': case 'K': case 'G': gs = { ...gs, stroke: colourOf(n) }; break;
        case 'rg': case 'k': case 'g': gs = { ...gs, fill: colourOf(n) }; break;
        case 'SC': case 'SCN': if (n.length) gs = { ...gs, stroke: colourOf(n) }; break;
        case 'sc': case 'scn': if (n.length) gs = { ...gs, fill: colourOf(n) }; break;
        case 'BT': sawText = true; break;
        case 'EI': ignored.image = (ignored.image || 0) + 1; break;
        case 'Do': ignored['placed object'] = (ignored['placed object'] || 0) + 1; break;
        default: break;
      }
    }
  }
  if (sawText) ignored.text = 1;
  return { prims, hints, ignored };
}
