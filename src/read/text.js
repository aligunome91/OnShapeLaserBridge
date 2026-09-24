// Text typed into LaserBridge, turned into prims (see shapes/geometry.js) as if it had been read
// from a drawing. From there it goes through the same steps as a DXF: joining, holes, line types.
//
// Two kinds of lettering:
//   outline fonts      each letter is a closed shape (with holes, like the middle of an O), so it
//                      can be raster engraved, outlined, or cut. Read with opentype.js.
//   the single-line font (write/stroke-font.js)  each letter is a few strokes, for quick vector
//                      engraving. Capitals only.
//
// Lines of text are centered on each other. Everything is in millimeters with y pointing up,
// like a DXF.

import { distance } from '../shapes/geometry.js';
import { textStrokes } from '../write/stroke-font.js';

/**
 * Outlines of the text in an outline font.
 * @param {object} font a font read by opentype.js
 * @param {string} words the text; each new line is a line of text
 * @param {number} capHeightMm how tall the capital letters are
 * @returns {object[]} prims, ids t0, t1, ...
 */
export function outlineTextPrims(font, words, capHeightMm) {
  // A font's size counts from the top of the tallest letters to below the bottom of the lowest
  // ones (the "em"). Capital letters are only part of that; the font says how much.
  const capHeightShare = (font.tables.os2 && font.tables.os2.sCapHeight) / font.unitsPerEm || 0.7;
  const fontSize = capHeightMm / capHeightShare;
  const lineSpacing = ((font.ascender - font.descender) / font.unitsPerEm) * fontSize;

  const prims = [];
  words.split('\n').forEach((line, lineNumber) => {
    const width = font.getAdvanceWidth(line, fontSize);
    // opentype.js measures y downward, like the screen; the baseline of each line is further down.
    const path = font.getPath(line, -width / 2, lineNumber * lineSpacing, fontSize);
    addPathCommands(path.commands, prims);
  });
  return prims;
}

// Turns opentype.js drawing commands (M move, L line, Q and C curves, Z close) into prims,
// flipping y so it points up.
function addPathCommands(commands, prims) {
  const flip = (x, y) => [x, -y];
  let pen = null;
  let shapeStart = null;
  const add = (prim) => prims.push({ ...prim, id: `t${prims.length}`, layer: 'TEXT', src: 'TEXT' });
  const lineTo = (point) => {
    if (distance(pen, point) > 0) add({ kind: 'line', a: pen, b: point });
    pen = point;
  };
  for (const command of commands) {
    if (command.type === 'M') {
      pen = flip(command.x, command.y);
      shapeStart = pen;
    } else if (command.type === 'L') {
      lineTo(flip(command.x, command.y));
    } else if (command.type === 'Q') {
      // A simple (quadratic) curve written as the equivalent cubic curve, as in svg.js.
      const control = flip(command.x1, command.y1);
      const end = flip(command.x, command.y);
      add({
        kind: 'bez',
        segs: [
          [
            pen,
            [pen[0] + (2 / 3) * (control[0] - pen[0]), pen[1] + (2 / 3) * (control[1] - pen[1])],
            [end[0] + (2 / 3) * (control[0] - end[0]), end[1] + (2 / 3) * (control[1] - end[1])],
            end,
          ],
        ],
      });
      pen = end;
    } else if (command.type === 'C') {
      const end = flip(command.x, command.y);
      add({ kind: 'bez', segs: [[pen, flip(command.x1, command.y1), flip(command.x2, command.y2), end]] });
      pen = end;
    } else if (command.type === 'Z' && shapeStart) {
      lineTo(shapeStart);
    }
  }
}

/**
 * Strokes of the text in the single-line font: open lines, vector engraved by default.
 * @param {string} words the text; each new line is a line of text
 * @param {number} capHeightMm how tall the letters are
 * @returns {object[]} prims, ids t0, t1, ...
 */
export function singleLineTextPrims(words, capHeightMm) {
  const prims = [];
  const lineSpacing = capHeightMm * 1.6;
  words.split('\n').forEach((line, lineNumber) => {
    // textStrokes works with y pointing down, from the top-left of the text; flip y to point up.
    for (const stroke of textStrokes(line, 0, lineNumber * lineSpacing, capHeightMm, 'center')) {
      for (let i = 1; i < stroke.length; i++) {
        const a = [stroke[i - 1][0], -stroke[i - 1][1]];
        const b = [stroke[i][0], -stroke[i][1]];
        if (distance(a, b) > 0)
          prims.push({ kind: 'line', a, b, id: `t${prims.length}`, layer: 'TEXT', src: 'TEXT' });
      }
    }
  });
  return prims;
}

/**
 * Wraps text prims up like a file that has been read (see read-file.js), so the rest of
 * LaserBridge treats them like any drawing.
 * @param {object[]} prims from outlineTextPrims or singleLineTextPrims
 * @param {string|null} op the line type every letter starts with, such as 'engrave' or 'cut'
 *   (null: LaserBridge's usual choice, which is cut for closed shapes and vector engrave for open ones)
 */
export function textFile(prims, op) {
  const hints = {};
  if (op) for (const prim of prims) hints[prim.id] = op;
  return {
    kind: 'text',
    rawPrims: prims,
    hints,
    ignored: {},
    fixedUnits: true,
    layers: { TEXT: { count: prims.length, on: true } },
    units: { unit: 'mm', source: 'file' },
  };
}
