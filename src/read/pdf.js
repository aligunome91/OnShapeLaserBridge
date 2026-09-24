// Reads vector artwork from a PDF (for example a file saved from Illustrator, Inkscape, or
// LaserBridge itself) and turns it into prims in millimeters, Y up. Like the SVG reader, it
// notes what each shape's colors say the laser should do. read-file.js calls this.
//
// It reads drawn paths only: no text, pictures, or clipping. It does not follow the PDF's
// internal table of contents; it simply unpacks every drawing-instruction block ("content
// stream") it can find, which is enough for ordinary one-page artwork.
//
// A PDF's drawing instructions are numbers followed by a short command, for example
// "10 20 m" (move the pen to 10, 20), "30 20 l" (line to 30, 20), "S" (draw the line).

import { IDENTITY, combineTransforms, applyTransform, distance } from '../shapes/geometry.js';
import { hintFromPaint } from './svg.js';

// Unpacks zip-style ("Flate") compressed bytes, using the browser's built-in decompressor.
async function inflate(bytes) {
  const decompressor = new DecompressionStream('deflate');
  const result = new Response(new Blob([bytes]).stream().pipeThrough(decompressor));
  return new Uint8Array(await result.arrayBuffer());
}

// Bytes -> text, one character per byte, so binary data passes through unchanged.
// Done in chunks because very long argument lists can crash the browser.
const bytesToText = (bytes) => {
  let text = '';
  for (let i = 0; i < bytes.length; i += 8192)
    text += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192));
  return text;
};

// Finds every block of drawing instructions in the file and returns their text. Page contents
// are preferred; "forms" (reusable drawings placed on a page) are used only if there are none.
async function drawingStreams(bytes) {
  const text = bytesToText(bytes);
  const pageStreams = [];
  const formStreams = [];
  const streamPattern = /stream\r?\n/g;
  let match;
  while ((match = streamPattern.exec(text))) {
    // The description of the stream sits between "obj" and "stream".
    const descriptionStart = text.lastIndexOf('obj', match.index);
    const description = text.slice(descriptionStart, match.index);
    const begin = match.index + match[0].length;
    let end = text.indexOf('endstream', begin);
    if (end < 0) break;
    // Trust the stated /Length when it lands right on "endstream" (binary data could contain
    // the word "endstream" by chance).
    const lengthMatch = /\/Length\s+(\d+)(?!\s+\d+\s+R)/.exec(description);
    if (lengthMatch) {
      const length = parseInt(lengthMatch[1], 10);
      if (/^\r?\n?endstream/.test(text.slice(begin + length, begin + length + 12))) end = begin + length;
    }
    streamPattern.lastIndex = end;
    // Skip pictures, fonts, and other streams that are not drawing instructions.
    if (
      /\/Subtype\s*\/Image|\/Type\s*\/(XRef|ObjStm|Metadata|Pattern)|\/Length1\b|\/FontFile|\/Subtype\s*\/(Type1C|CIDFontType0C|OpenType|XML)|\/N\s+\d+\s*\/Alternate/.test(
        description,
      )
    ) {
      continue;
    }
    const filters = (/\/Filter\s*(\[[^\]]*\]|\/\w+)/.exec(description) || [undefined, ''])[1];
    let data = bytes.subarray(begin, end);
    if (/Flate/.test(filters)) {
      try {
        data = await inflate(data);
      } catch (_) {
        continue;
      }
    } else if (filters) continue; // a kind of compression this reader does not know
    const body = bytesToText(data);
    // Keep it only if it draws something: a shape command and later a paint command. (Two
    // separate searches: one pattern covering both slows down badly on long streams.)
    const shape = /(^|\s)(re|l|c)\s/.exec(body);
    const afterShape = shape ? body.slice(shape.index + shape[0].length) : '';
    if (!shape || !/\s(S|s|f|F|f\*|B|B\*|b|b\*)(\s|$)/.test(afterShape)) continue;
    (/\/Subtype\s*\/Form/.test(description) ? formStreams : pageStreams).push(body);
  }
  return pageStreams.length ? pageStreams : formStreams;
}

// Splits drawing instructions into words: numbers, commands, names, strings, and brackets.
// Comments are dropped, and inline picture data (between ID and EI) is skipped as one "EI".
function* instructionWords(text) {
  const pattern =
    /%[^\r\n]*|\((?:\\.|[^\\()]|\((?:\\.|[^\\()])*\))*\)|<<|>>|<[0-9A-Fa-f\s]*>|\[|\]|\/[^\s()<>[\]{}/%]*|[-+]?(?:\d+\.?\d*|\.\d+)|[A-Za-z'"*]+/g;
  let match;
  while ((match = pattern.exec(text))) {
    const word = match[0];
    if (word[0] === '%') continue;
    if (word === 'ID') {
      const endOfData = text.indexOf('EI', pattern.lastIndex);
      pattern.lastIndex = endOfData < 0 ? text.length : endOfData + 2;
      yield 'EI';
      continue;
    }
    yield word;
  }
}

// Printing-ink colors (cyan, magenta, yellow, black from 0 to 1) -> screen colors (0 to 255).
const cmykToRgb = (cyan, magenta, yellow, black) => [
  255 * (1 - cyan) * (1 - black),
  255 * (1 - magenta) * (1 - black),
  255 * (1 - yellow) * (1 - black),
];

// A PDF color has 1 number (gray), 3 (red, green, blue), or 4 (CMYK), each from 0 to 1.
const colorFromNumbers = (values) => {
  if (values.length === 1) return [values[0] * 255, values[0] * 255, values[0] * 255];
  if (values.length === 3) return values.map((value) => value * 255);
  if (values.length === 4) return cmykToRgb(...values);
  return [0, 0, 0];
};

/**
 * Reads a PDF file.
 * @param {ArrayBuffer} arrayBuffer the whole file
 * @returns {Promise<{ prims: object[], hints: Object<string, string>, ignored: Object<string, number> }>}
 *   prims in millimeters with Y up (ids "f0", "f1", ...), the op each prim's colors suggest (by
 *   prim id), and a count of what was left out (text, pictures, placed objects)
 */
export async function readPdf(arrayBuffer) {
  const bytes = new Uint8Array(arrayBuffer);
  if (bytesToText(bytes.subarray(0, 5)) !== '%PDF-') throw new Error('This does not look like a PDF file.');
  const streams = await drawingStreams(bytes);
  const MM_PER_POINT = 25.4 / 72; // PDF measures in points, 72 to the inch
  const prims = [];
  const hints = {};
  const ignored = {};
  let count = 0;
  let sawText = false;

  for (const body of streams) {
    // The drawing state: the current transform and the line and fill colors.
    let drawingState = { T: IDENTITY, stroke: [0, 0, 0], fill: [0, 0, 0] };
    const savedStates = []; // "q" saves the state, "Q" brings it back
    let numbers = []; // numbers read since the last command
    let shapes = []; // shapes drawn since the last paint command
    let currentShape = null;

    // A point in the PDF's own units -> millimeters on the page.
    const toMillimeters = (x, y) => {
      const point = applyTransform(drawingState.T, [x, y]);
      return [point[0] * MM_PER_POINT, point[1] * MM_PER_POINT];
    };
    const lineTo = (shape, end) => {
      if (distance(shape.at, end) > 0) shape.prims.push({ kind: 'line', a: shape.at, b: end });
      shape.at = end;
    };
    const startShape = (point) => {
      currentShape = { start: point, at: null, prims: [] };
      currentShape.at = currentShape.start;
      shapes.push(currentShape);
    };
    // A paint command: keep the shapes drawn since the last one, noting what their colors mean.
    const paint = (stroked, filled, close) => {
      const hint = hintFromPaint(stroked ? drawingState.stroke : null, filled ? drawingState.fill : null);
      if (hint !== 'skip-background') {
        for (const shape of shapes) {
          if ((close || filled) && shape.prims.length) lineTo(shape, shape.start);
          for (const prim of shape.prims) {
            const id = `f${count++}`;
            prims.push({ ...prim, id, layer: 'PDF', src: 'PATH' });
            if (hint) hints[id] = hint;
          }
        }
      }
      shapes = [];
      currentShape = null;
    };

    for (const word of instructionWords(body)) {
      if (/^[-+.\d]/.test(word)) {
        numbers.push(parseFloat(word));
        continue;
      }
      const n = numbers;
      numbers = [];
      switch (word) {
        case 'q': // save the drawing state
          savedStates.push({ ...drawingState });
          break;
        case 'Q': // bring back the saved drawing state
          if (savedStates.length) drawingState = savedStates.pop();
          break;
        case 'cm': // change the transform
          if (n.length === 6) drawingState = { ...drawingState, T: combineTransforms(drawingState.T, n) };
          break;
        case 'm': // move the pen: start a new shape
          startShape(toMillimeters(n[0], n[1]));
          break;
        case 'l': // straight line
          if (currentShape) lineTo(currentShape, toMillimeters(n[0], n[1]));
          break;
        case 'c': // curve with two control points
        case 'v': // curve whose first control point is the pen position
        case 'y': // curve whose second control point is the end
          if (currentShape) {
            const end = toMillimeters(n[n.length - 2], n[n.length - 1]);
            const control1 = word === 'v' ? currentShape.at : toMillimeters(n[0], n[1]);
            const control2 =
              word === 'c' ? toMillimeters(n[2], n[3]) : word === 'v' ? toMillimeters(n[0], n[1]) : end;
            currentShape.prims.push({ kind: 'bez', segs: [[currentShape.at, control1, control2, end]] });
            currentShape.at = end;
          }
          break;
        case 'h': // close the shape
          if (currentShape) lineTo(currentShape, currentShape.start);
          break;
        case 're': {
          // rectangle: x, y, width, height
          const [x, y, width, height] = n;
          startShape(toMillimeters(x, y));
          lineTo(currentShape, toMillimeters(x + width, y));
          lineTo(currentShape, toMillimeters(x + width, y + height));
          lineTo(currentShape, toMillimeters(x, y + height));
          lineTo(currentShape, currentShape.start);
          break;
        }
        // Paint commands. Uppercase S strokes; lowercase s also closes first. f fills.
        // B and b do both.
        case 'S':
          paint(true, false, false);
          break;
        case 's':
          paint(true, false, true);
          break;
        case 'f':
        case 'F':
        case 'f*':
          paint(false, true, true);
          break;
        case 'B':
        case 'B*':
          paint(true, true, false);
          break;
        case 'b':
        case 'b*':
          paint(true, true, true);
          break;
        case 'n': // a clipping path or nothing: not drawn
          shapes = [];
          currentShape = null;
          break;
        // Colors. Uppercase sets the line color, lowercase the fill color.
        case 'RG':
        case 'K':
        case 'G':
          drawingState = { ...drawingState, stroke: colorFromNumbers(n) };
          break;
        case 'rg':
        case 'k':
        case 'g':
          drawingState = { ...drawingState, fill: colorFromNumbers(n) };
          break;
        case 'SC':
        case 'SCN':
          if (n.length) drawingState = { ...drawingState, stroke: colorFromNumbers(n) };
          break;
        case 'sc':
        case 'scn':
          if (n.length) drawingState = { ...drawingState, fill: colorFromNumbers(n) };
          break;
        case 'BT': // begin text
          sawText = true;
          break;
        case 'EI': // an inline picture
          ignored.image = (ignored.image || 0) + 1;
          break;
        case 'Do': // a placed object (picture or form)
          ignored['placed object'] = (ignored['placed object'] || 0) + 1;
          break;
        default:
          break;
      }
    }
  }
  if (sawText) ignored.text = 1;
  return { prims, hints, ignored };
}
