// The laser test card: one compact 6 x 4 in cut-out that answers the questions a new laser
// (or a new material) raises. It is built directly as export objects, so it exercises exactly
// the same PDF and SVG writers as a real job.
//
//   - AG maker's mark
//   - inch and millimeter rulers scored on one baseline: true scale (score lines have no kerf issue)
//   - a 1 in square that is cut out: measure it; 1.000 minus the measurement is the kerf
//   - fit test: a 0.250 in key and six slots, each drawn narrower than the last by 0.004 in.
//     The slot the key fits snugly tells how much to allow for a press fit on this material
//   - gray steps 10..100 % and a smooth ramp: how this laser renders shades (halftone or power)
//   - fine bars 1.0 to 0.1 mm: the thinnest engraved detail that survives
//   - line widths 0, 0.001 in, 0.0035 in: which ones the driver treats as vector lines
//   - nested squares A (inner written first) and B (outer written first): whether file order is kept
//   - engraved circle with a scored outline, and a ring whose center must stay clear
//   - a scored circle and a dense wave: curve smoothness
//
// Sheet coordinates: mm, origin top-left, Y down.

import { TAU, primSegs } from './geom.js';
import { textStrokes } from './strokefont.js';

const IN = 25.4;
export const CARD = { x: 5, y: 5, w: 6 * IN, h: 4 * IN };
export const FIT = { key: 0.25 * IN, step: 0.004 * IN, count: 6 };

function fromSegs(segs, closed) {
  return { start: segs[0][0], closed, segs: segs.map((s) => (s.length === 2 ? { t: 'L', p: s[1] } : { t: 'C', c1: s[1], c2: s[2], p: s[3] })) };
}
const poly = (pts, closed) => ({ start: pts[0], closed, segs: pts.slice(1).map((p) => ({ t: 'L', p })) });
const rect = (x, y, w, h) => poly([[x, y], [x + w, y], [x + w, y + h], [x, y + h]], true);
const circle = (cx, cy, r) => fromSegs(primSegs({ kind: 'arc', c: [cx, cy], r, a0: 0, sweep: TAU }), true);

export function stepZeroObjects({ colors = { cut: [255, 0, 0], score: [0, 0, 255] }, hairline = 0.0254 } = {}) {
  const X = CARD.x, Y = CARD.y, W = CARD.w, H = CARD.h;
  const fills = [], scores = [], cuts = [];
  const fill = (shade, subs) => { const g = Math.round(255 * (1 - shade / 100)); fills.push({ kind: 'fill', rgb: [g, g, g], widthMm: 0, subs }); };
  const score = (sub, widthMm = hairline) => scores.push({ kind: 'stroke', rgb: colors.score, widthMm, subs: [sub] });
  const cut = (sub) => cuts.push({ kind: 'stroke', rgb: colors.cut, widthMm: hairline, subs: [sub] });
  const text = (str, x, y, h, align) => textStrokes(str, X + x, Y + y, h, align).forEach((pts) => score(poly(pts, false)));
  const line = (x0, y0, x1, y1, w) => score(poly([[X + x0, Y + y0], [X + x1, Y + y1]], false), w);

  // --- maker's mark and title
  const mark = (pts) => poly(pts.map(([px, py]) => [X + 3.5 + (px - 125) * 0.05, Y + 3 + (py - 32) * 0.05]), false);
  [
    [[268, 32], [240, 72], [215, 112], [190, 180], [160, 262], [125, 355], [190, 354], [250, 350], [330, 342], [400, 335], [445, 340], [436, 300], [429, 256]],
    [[268, 32], [300, 72], [330, 112], [360, 160], [385, 210]],
    [[255, 215], [305, 200]],
    [[340, 292], [390, 270], [440, 250]],
  ].forEach((pts) => score(mark(pts)));
  text('LASER TEST CARD', 22, 6, 3.6);
  text('TRUE SIZE  FIT  SHADES', 22, 12.5, 2.2);

  // --- fit test: slots in the top edge, each narrower than the key by n x 0.004 in
  const slotDepth = 8, pitch = 11.5, first = 80;
  const outline = [[X, Y]];
  for (let i = 0; i < FIT.count; i++) {
    const w = FIT.key - i * FIT.step, cx = X + first + i * pitch;
    outline.push([cx - w / 2, Y], [cx - w / 2, Y + slotDepth], [cx + w / 2, Y + slotDepth], [cx + w / 2, Y]);
    text(String(i * 4), first + i * pitch, slotDepth + 1.5, 2.4, 'center');
  }
  outline.push([X + W, Y], [X + W, Y + H], [X, Y + H]);
  text('FIT: SLOT IS KEY MINUS N/1000 IN', first - FIT.key / 2, slotDepth + 5.5, 1.9);

  // --- 1 in square and the fit key, both cut out
  cut(rect(X + 8, Y + 22, IN, IN));
  text('1 IN SQUARE', 8, 22 + IN + 1.5, 2);
  const kx = 40, ky = 22, kw = FIT.key;
  cut(poly([[kx, ky], [kx + 16, ky], [kx + 16, ky + 9], [kx + 8 + kw / 2, ky + 9], [kx + 8 + kw / 2, ky + 25], [kx + 8 - kw / 2, ky + 25], [kx + 8 - kw / 2, ky + 9], [kx, ky + 9]].map(([px, py]) => [X + px, Y + py]), true));
  text('KEY', 48, ky + 3, 2.6, 'center');
  text('.250 IN', 48, 22 + IN + 1.5, 2, 'center');

  // --- vector checks
  const nested = (x, innerFirst, label) => {
    const outer = rect(X + x, Y + 22, 14, 14), inner = rect(X + x + 3.5, Y + 25.5, 7, 7);
    (innerFirst ? [inner, outer] : [outer, inner]).forEach(cut);
    text(label, x + 7, 37.5, 2.2, 'center');
  };
  nested(64, true, 'A');
  nested(82, false, 'B');
  [[0, '0'], [hairline, '1'], [0.0035 * IN, '3.5']].forEach(([w, label], i) => { line(102, 24 + i * 5, 116, 24 + i * 5, w); text(label, 118, 22.8 + i * 5, 2.2); });
  text('WIDTH /1000', 102, 37.5, 1.9);
  score(circle(X + 138, Y + 29, 7));
  const wave = [];
  for (let i = 0; i <= 600; i++) { const x = 128 + i * 0.03; wave.push([X + x, Y + 41 + 1.6 * Math.sin(((x - 128) / 4.5) * TAU)]); }
  score(poly(wave, false));

  // --- engraving
  fill(100, [circle(X + 70, Y + 47, 4.5)]);
  score(circle(X + 70, Y + 47, 4.5));
  fill(100, [circle(X + 84, Y + 47, 4.5), circle(X + 84, Y + 47, 2.2)]); // ring: the center must stay clear
  [1, 0.5, 0.25, 0.1].forEach((w, i) => { fill(100, [rect(X + 98 + i * 6, Y + 43, w, 8)]); text(['1', '.5', '.25', '.1'][i], 98 + i * 6 + w / 2, 52.5, 1.7, 'center'); });
  text('MM', 122, 46, 2);

  const sq = 10, gap = 1.6, gx = 8, gy = 58;
  for (let i = 0; i < 10; i++) {
    fill((i + 1) * 10, [rect(X + gx + i * (sq + gap), Y + gy, sq, sq)]);
    text(String((i + 1) * 10), gx + i * (sq + gap) + sq / 2, gy + sq + 1.2, 2, 'center');
  }
  text('% BLACK', gx + 10 * (sq + gap) + 1.5, gy + 3.5, 2.2);
  const rampW = 10 * sq + 9 * gap, ramp = new Uint8Array(256);
  for (let i = 0; i < 256; i++) ramp[i] = 255 - i; // white on the left to black on the right, under the steps
  const image = { kind: 'image', op: 'engrave', M: [rampW, 0, 0, 5, X + gx, Y + 74], wPx: 256, hPx: 1, gray: ramp, url: null };
  text('SMOOTH', gx + rampW + 2.5, 75.2, 2.2);

  // --- rulers: inches above the baseline, millimeters below
  const rx = 12, ry = 89;
  line(rx, ry, rx + 5 * IN, ry);
  // quarter inches along the whole ruler; sixteenths only inside the first inch
  for (let i = 0; i <= 80; i++) { if (i % 4 !== 0 && i > 16) continue; const x = rx + (i * IN) / 16; line(x, ry, x, ry - (i % 16 === 0 ? 4 : i % 8 === 0 ? 3 : i % 4 === 0 ? 2.2 : 1.2)); }
  for (let i = 0; i <= 5; i++) text(String(i), rx + i * IN + 0.8, ry - 6.6, 2.2);
  text('IN', rx + 5 * IN + 3.5, ry - 4.5, 2.2);
  // every 5 mm along the whole ruler; single millimeters only inside the first 10
  for (let i = 0; i <= 125; i++) { if (i % 5 !== 0 && i > 10) continue; line(rx + i, ry, rx + i, ry + (i % 10 === 0 ? 3.2 : i % 5 === 0 ? 2.2 : 1.2)); }
  for (let i = 0; i <= 12; i++) text(String(i * 10), rx + i * 10 + 0.8, ry + 3.6, 1.9);
  text('MM', rx + 5 * IN + 3.5, ry + 2, 2.2);

  cut(poly(outline, true)); // the card itself, last
  return [image, ...fills, ...scores, ...cuts];
}
