// A small single-stroke font for the test card. Every letter is a few straight strokes, so text
// is vector engraved as plain lines: nothing is written as PDF text, and the laser computer does
// not need any fonts.
//
// Each letter is drawn on a grid 4 wide and 6 tall, with Y going up. A letter is a list of
// strokes; each stroke is a list of [x, y] grid points joined by straight lines.

// Shapes shared by more than one character: the ring of O, Q, and 0, and the bowl of P and R.
// prettier-ignore
const RING = [[1, 0], [0, 1], [0, 5], [1, 6], [3, 6], [4, 5], [4, 1], [3, 0], [1, 0]];
// prettier-ignore
const P_SHAPE = [[0, 0], [0, 6], [3, 6], [4, 5], [4, 4], [3, 3], [0, 3]];
// prettier-ignore
const GLYPHS = {
  A: [[[0, 0], [0, 4], [2, 6], [4, 4], [4, 0]], [[0, 2], [4, 2]]],
  B: [[[0, 0], [0, 6], [3, 6], [4, 5], [4, 4], [3, 3], [0, 3]], [[3, 3], [4, 2], [4, 1], [3, 0], [0, 0]]],
  C: [[[4, 5], [3, 6], [1, 6], [0, 5], [0, 1], [1, 0], [3, 0], [4, 1]]],
  D: [[[0, 0], [0, 6], [2, 6], [4, 4], [4, 2], [2, 0], [0, 0]]],
  E: [[[4, 6], [0, 6], [0, 0], [4, 0]], [[0, 3], [3, 3]]],
  F: [[[4, 6], [0, 6], [0, 0]], [[0, 3], [3, 3]]],
  G: [[[4, 5], [3, 6], [1, 6], [0, 5], [0, 1], [1, 0], [3, 0], [4, 1], [4, 3], [2, 3]]],
  H: [[[0, 0], [0, 6]], [[4, 0], [4, 6]], [[0, 3], [4, 3]]],
  I: [[[1, 0], [3, 0]], [[2, 0], [2, 6]], [[1, 6], [3, 6]]],
  J: [[[0, 1], [1, 0], [3, 0], [4, 1], [4, 6]]],
  K: [[[0, 0], [0, 6]], [[4, 6], [0, 2]], [[1.5, 3.5], [4, 0]]],
  L: [[[0, 6], [0, 0], [4, 0]]],
  M: [[[0, 0], [0, 6], [2, 3], [4, 6], [4, 0]]],
  N: [[[0, 0], [0, 6], [4, 0], [4, 6]]],
  O: [RING],
  P: [P_SHAPE],
  Q: [RING, [[2.5, 1.5], [4, 0]]],
  R: [P_SHAPE, [[2, 3], [4, 0]]],
  S: [[[4, 5], [3, 6], [1, 6], [0, 5], [0, 4], [1, 3], [3, 3], [4, 2], [4, 1], [3, 0], [1, 0], [0, 1]]],
  T: [[[0, 6], [4, 6]], [[2, 6], [2, 0]]],
  U: [[[0, 6], [0, 1], [1, 0], [3, 0], [4, 1], [4, 6]]],
  V: [[[0, 6], [2, 0], [4, 6]]],
  W: [[[0, 6], [1, 0], [2, 4], [3, 0], [4, 6]]],
  X: [[[0, 0], [4, 6]], [[0, 6], [4, 0]]],
  Y: [[[0, 6], [2, 3], [4, 6]], [[2, 3], [2, 0]]],
  Z: [[[0, 6], [4, 6], [0, 0], [4, 0]]],
  0: [RING],
  1: [[[1, 5], [2, 6], [2, 0]], [[1, 0], [3, 0]]],
  2: [[[0, 5], [1, 6], [3, 6], [4, 5], [4, 4], [0, 0], [4, 0]]],
  3: [[[0, 5], [1, 6], [3, 6], [4, 5], [4, 4], [3, 3], [1.5, 3]], [[3, 3], [4, 2], [4, 1], [3, 0], [1, 0], [0, 1]]],
  4: [[[3, 0], [3, 6], [0, 2], [4, 2]]],
  5: [[[4, 6], [0, 6], [0, 3.5], [3, 3.5], [4, 2.5], [4, 1], [3, 0], [1, 0], [0, 1]]],
  6: [[[4, 5], [3, 6], [1, 6], [0, 5], [0, 1], [1, 0], [3, 0], [4, 1], [4, 2.5], [3, 3.5], [0, 3.5]]],
  7: [[[0, 6], [4, 6], [1.5, 0]]],
  8: [[[1, 3], [0, 4], [0, 5], [1, 6], [3, 6], [4, 5], [4, 4], [3, 3], [1, 3], [0, 2], [0, 1], [1, 0], [3, 0], [4, 1], [4, 2], [3, 3]]],
  9: [[[0, 1], [1, 0], [3, 0], [4, 1], [4, 5], [3, 6], [1, 6], [0, 5], [0, 3.5], [1, 2.5], [4, 2.5]]],
  '.': [[[1.7, 0], [2.3, 0], [2.3, 0.6], [1.7, 0.6], [1.7, 0]]],
  '-': [[[1, 3], [3, 3]]],
  '/': [[[0, 0], [4, 6]]],
  '%': [[[0, 0], [4, 6]], [[0, 4.5], [1.5, 4.5], [1.5, 6], [0, 6], [0, 4.5]], [[2.5, 0], [4, 0], [4, 1.5], [2.5, 1.5], [2.5, 0]]],
  ' ': [],
};
// How far along the grid each character moves the next one (4 wide plus a gap).
const ADVANCE = 5.6;

/** Width of a line of text (mm) at a given letter height (mm). */
export const textWidth = (text, height) => (text.length * ADVANCE - 1.6) * (height / 6);

/**
 * The strokes for a line of text, as lists of [x, y] points in sheet coordinates (Y going down).
 * Letters the font does not have are left blank.
 * @param {string} text
 * @param {number} x left edge (or center, or right edge, depending on `align`)
 * @param {number} y top of the letters
 * @param {number} height letter height
 * @param {'left'|'center'|'right'} [align]
 */
export function textStrokes(text, x, y, height, align = 'left') {
  const scale = height / 6;
  const width = textWidth(text, height);
  const left = align === 'center' ? x - width / 2 : align === 'right' ? x - width : x;
  const strokes = [];
  [...String(text).toUpperCase()].forEach((character, i) => {
    for (const stroke of GLYPHS[character] || []) {
      strokes.push(
        stroke.map(([gridX, gridY]) => [left + (i * ADVANCE + gridX) * scale, y + (6 - gridY) * scale]),
      );
    }
  });
  return strokes;
}
