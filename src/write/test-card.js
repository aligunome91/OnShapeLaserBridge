// The laser test card: one 6 × 4 in card to cut once per laser (or per material). It answers the
// questions a new setup raises:
//
//   - the AG maker's mark and a title
//   - inch and millimeter rulers on one baseline: hold a real ruler to them to check true scale
//   - a 1 in square that is cut out: measure it; 1.000 minus the measurement is the kerf
//     (the width of material the beam burns away)
//   - a fit test: a 0.250 in key and six slots, each 0.004 in narrower than the last. The slot
//     the key fits snugly shows how much to take off a slot for a press fit in this material
//   - gray squares 10% to 100% and a smooth ramp: how this laser turns grays into dots or power
//   - fine bars 1 mm down to 0.1 mm: the thinnest engraved detail that survives
//   - lines 0, 0.001 in, and 0.0035 in wide: which widths the laser software treats as vector lines
//   - nested squares A (inner square first in the file) and B (outer first): whether the laser
//     keeps the file's order or sorts inside shapes first by itself
//   - an engraved circle with a vector engraved outline, and a ring whose center must stay clear
//   - a circle and a tight wave: whether curves come out smooth
//
// The card is built directly as export objects (see build-job.js), so it goes through exactly
// the same PDF and SVG writers as a real job. Sheet coordinates: mm from the top-left, Y down.

import { TAU, primSegs } from '../shapes/geometry.js';
import { textStrokes } from './stroke-font.js';

const INCH = 25.4; // mm

/** Where the card sits on the bed, and its size (mm). */
export const CARD = { x: 5, y: 5, w: 6 * INCH, h: 4 * INCH };

/** The fit test: key width, how much narrower each slot gets, and how many slots (mm). */
export const FIT = { key: 0.25 * INCH, step: 0.004 * INCH, count: 6 };

// Small helpers that build subs (see shapes/paths.js).
function subFromSegs(segs, closed) {
  return {
    start: segs[0][0],
    closed,
    segs: segs.map((seg) =>
      seg.length === 2 ? { t: 'L', p: seg[1] } : { t: 'C', c1: seg[1], c2: seg[2], p: seg[3] },
    ),
  };
}
const polyline = (points, closed) => ({
  start: points[0],
  closed,
  segs: points.slice(1).map((point) => ({ t: 'L', p: point })),
});
const rectangle = (x, y, width, height) =>
  polyline(
    [
      [x, y],
      [x + width, y],
      [x + width, y + height],
      [x, y + height],
    ],
    true,
  );
const circle = (centerX, centerY, radius) =>
  subFromSegs(primSegs({ kind: 'arc', c: [centerX, centerY], r: radius, a0: 0, sweep: TAU }), true);

/**
 * Everything on the test card, as export objects in cut order: the smooth ramp picture, then
 * engraved fills, then vector engrave lines, then cuts, with the card's own outline last.
 * @param {object} [setup]
 * @param {{cut: number[], score: number[]}} [setup.colors] line colors from Setup
 * @param {number} [setup.hairline] line width, mm
 */
export function testCardObjects({
  colors = { cut: [255, 0, 0], score: [0, 0, 255] },
  hairline = 0.0254,
} = {}) {
  const X = CARD.x;
  const Y = CARD.y;
  const W = CARD.w;
  const H = CARD.h;
  const fills = [];
  const scores = [];
  const cuts = [];
  // In the helpers below, x and y are measured from the card's top-left corner.
  const fill = (shade, subs) => {
    const level = Math.round(255 * (1 - shade / 100));
    fills.push({ kind: 'fill', rgb: [level, level, level], widthMm: 0, subs });
  };
  const score = (sub, widthMm = hairline) =>
    scores.push({ kind: 'stroke', rgb: colors.score, widthMm, subs: [sub] });
  const cut = (sub) => cuts.push({ kind: 'stroke', rgb: colors.cut, widthMm: hairline, subs: [sub] });
  const text = (words, x, y, height, align) =>
    textStrokes(words, X + x, Y + y, height, align).forEach((points) => score(polyline(points, false)));
  const line = (x0, y0, x1, y1, width) =>
    score(
      polyline(
        [
          [X + x0, Y + y0],
          [X + x1, Y + y1],
        ],
        false,
      ),
      width,
    );

  // ---- maker's mark and title
  // The mark was drawn on a 500-unit grid; this shrinks it to 5% and puts it in the top-left corner.
  const markStroke = (points) =>
    polyline(
      points.map(([px, py]) => [X + 3.5 + (px - 125) * 0.05, Y + 3 + (py - 32) * 0.05]),
      false,
    );
  // prettier-ignore
  [
    [[268, 32], [240, 72], [215, 112], [190, 180], [160, 262], [125, 355], [190, 354], [250, 350], [330, 342], [400, 335], [445, 340], [436, 300], [429, 256]],
    [[268, 32], [300, 72], [330, 112], [360, 160], [385, 210]],
    [[255, 215], [305, 200]],
    [[340, 292], [390, 270], [440, 250]],
  ].forEach((points) => score(markStroke(points)));
  text('LASER TEST CARD', 22, 6, 3.6);
  text('TRUE SIZE  FIT  SHADES', 22, 12.5, 2.2);

  // ---- fit test: slots cut into the top edge, each narrower than the key by n × 0.004 in
  const slotDepth = 8;
  const slotPitch = 11.5; // distance between slot centers
  const firstSlot = 80;
  const outline = [[X, Y]];
  for (let i = 0; i < FIT.count; i++) {
    const slotWidth = FIT.key - i * FIT.step;
    const center = X + firstSlot + i * slotPitch;
    outline.push(
      [center - slotWidth / 2, Y],
      [center - slotWidth / 2, Y + slotDepth],
      [center + slotWidth / 2, Y + slotDepth],
      [center + slotWidth / 2, Y],
    );
    text(String(i * 4), firstSlot + i * slotPitch, slotDepth + 1.5, 2.4, 'center');
  }
  outline.push([X + W, Y], [X + W, Y + H], [X, Y + H]);
  text('FIT: SLOT IS KEY MINUS N/1000 IN', firstSlot - FIT.key / 2, slotDepth + 5.5, 1.9);

  // ---- the 1 in square and the fit key, both cut out
  cut(rectangle(X + 8, Y + 22, INCH, INCH));
  text('1 IN SQUARE', 8, 22 + INCH + 1.5, 2);
  const keyX = 40;
  const keyY = 22;
  const keyWidth = FIT.key;
  // A T shape: a 16 mm wide handle with the key hanging below it.
  // prettier-ignore
  const keyShape = [
    [keyX, keyY], [keyX + 16, keyY], [keyX + 16, keyY + 9],
    [keyX + 8 + keyWidth / 2, keyY + 9], [keyX + 8 + keyWidth / 2, keyY + 25],
    [keyX + 8 - keyWidth / 2, keyY + 25], [keyX + 8 - keyWidth / 2, keyY + 9], [keyX, keyY + 9],
  ];
  cut(
    polyline(
      keyShape.map(([px, py]) => [X + px, Y + py]),
      true,
    ),
  );
  text('KEY', 48, keyY + 3, 2.6, 'center');
  text('.250 IN', 48, 22 + INCH + 1.5, 2, 'center');

  // ---- vector checks
  const nestedSquares = (x, innerFirst, label) => {
    const outer = rectangle(X + x, Y + 22, 14, 14);
    const inner = rectangle(X + x + 3.5, Y + 25.5, 7, 7);
    (innerFirst ? [inner, outer] : [outer, inner]).forEach(cut);
    text(label, x + 7, 37.5, 2.2, 'center');
  };
  nestedSquares(64, true, 'A');
  nestedSquares(82, false, 'B');
  // Three short lines of different widths, labeled in thousandths of an inch.
  [
    [0, '0'],
    [hairline, '1'],
    [0.0035 * INCH, '3.5'],
  ].forEach(([width, label], i) => {
    line(102, 24 + i * 5, 116, 24 + i * 5, width);
    text(label, 118, 22.8 + i * 5, 2.2);
  });
  text('WIDTH /1000', 102, 37.5, 1.9);
  score(circle(X + 138, Y + 29, 7));
  const wave = [];
  for (let i = 0; i <= 600; i++) {
    const x = 128 + i * 0.03;
    wave.push([X + x, Y + 41 + 1.6 * Math.sin(((x - 128) / 4.5) * TAU)]);
  }
  score(polyline(wave, false));

  // ---- engraving
  fill(100, [circle(X + 70, Y + 47, 4.5)]);
  score(circle(X + 70, Y + 47, 4.5));
  fill(100, [circle(X + 84, Y + 47, 4.5), circle(X + 84, Y + 47, 2.2)]); // a ring: the center must stay clear
  [1, 0.5, 0.25, 0.1].forEach((barWidth, i) => {
    fill(100, [rectangle(X + 98 + i * 6, Y + 43, barWidth, 8)]);
    text(['1', '.5', '.25', '.1'][i], 98 + i * 6 + barWidth / 2, 52.5, 1.7, 'center');
  });
  text('MM', 122, 46, 2);

  // Ten gray squares, 10% to 100% black.
  const square = 10;
  const squareGap = 1.6;
  const grayX = 8;
  const grayY = 58;
  for (let i = 0; i < 10; i++) {
    fill((i + 1) * 10, [rectangle(X + grayX + i * (square + squareGap), Y + grayY, square, square)]);
    text(
      String((i + 1) * 10),
      grayX + i * (square + squareGap) + square / 2,
      grayY + square + 1.2,
      2,
      'center',
    );
  }
  text('% BLACK', grayX + 10 * (square + squareGap) + 1.5, grayY + 3.5, 2.2);
  // The smooth ramp under the squares: a picture one pixel tall, white on the left to black on the right.
  const rampWidth = 10 * square + 9 * squareGap;
  const ramp = new Uint8Array(256);
  for (let i = 0; i < 256; i++) ramp[i] = 255 - i;
  const image = {
    kind: 'image',
    op: 'engrave',
    M: [rampWidth, 0, 0, 5, X + grayX, Y + 74],
    wPx: 256,
    hPx: 1,
    gray: ramp,
    url: null, // the page fills this in when it writes an SVG
  };
  text('SMOOTH', grayX + rampWidth + 2.5, 75.2, 2.2);

  // ---- rulers: inches above the baseline, millimeters below
  const rulerX = 12;
  const rulerY = 89;
  line(rulerX, rulerY, rulerX + 5 * INCH, rulerY);
  // Quarter-inch marks along the whole ruler; sixteenths only inside the first inch.
  for (let i = 0; i <= 80; i++) {
    if (i % 4 !== 0 && i > 16) continue;
    const x = rulerX + (i * INCH) / 16;
    const markLength = i % 16 === 0 ? 4 : i % 8 === 0 ? 3 : i % 4 === 0 ? 2.2 : 1.2;
    line(x, rulerY, x, rulerY - markLength);
  }
  for (let i = 0; i <= 5; i++) text(String(i), rulerX + i * INCH + 0.8, rulerY - 6.6, 2.2);
  text('IN', rulerX + 5 * INCH + 3.5, rulerY - 4.5, 2.2);
  // A mark every 5 mm along the whole ruler; single millimeters only inside the first 10.
  for (let i = 0; i <= 125; i++) {
    if (i % 5 !== 0 && i > 10) continue;
    const markLength = i % 10 === 0 ? 3.2 : i % 5 === 0 ? 2.2 : 1.2;
    line(rulerX + i, rulerY, rulerX + i, rulerY + markLength);
  }
  for (let i = 0; i <= 12; i++) text(String(i * 10), rulerX + i * 10 + 0.8, rulerY + 3.6, 1.9);
  text('MM', rulerX + 5 * INCH + 3.5, rulerY + 2, 2.2);

  cut(polyline(outline, true)); // the card itself, last
  return [image, ...fills, ...scores, ...cuts];
}
