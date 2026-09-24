// Reads an SVG drawing (for example from Inkscape or Illustrator) and turns it into prims in
// millimeters, Y pointing up like a DXF. It also notes what each shape's colors say the laser
// should do, following the shop's convention: red line = cut, blue line = score (vector
// engrave), dark fill = raster engrave. read-file.js calls this.
//
// It has its own small XML reader instead of the browser's, so it runs the same way in the
// tests (which run outside a browser) as on the page.

import { TAU, IDENTITY, combineTransforms, transformPrim, distance } from '../shapes/geometry.js';

// ---------- a tiny XML reader (elements, attributes, and text only)

// Returns a tree of { name, attrs, children, text } nodes.
function parseXml(text) {
  const root = { name: '#root', attrs: {}, children: [], text: '' };
  const openElements = [root];
  // One pattern that matches, in order: a comment, a CDATA block (group 1), a <?...?> or <!...>
  // declaration, a closing tag (group 2), an opening tag (name in group 3, attributes in
  // group 4, "/" in group 5 if it closes itself), or plain text (group 6).
  const pattern =
    /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<\?[\s\S]*?\?>|<![^>]*>|<\/([^\s>]+)\s*>|<([^\s/>]+)((?:"[^"]*"|'[^']*'|[^>"'])*?)(\/?)>|([^<]+)/g;
  let match;
  while ((match = pattern.exec(text))) {
    const parent = openElements[openElements.length - 1];
    if (match[1] !== undefined) parent.text += match[1];
    else if (match[2] !== undefined) {
      if (openElements.length > 1) openElements.pop();
    } else if (match[3] !== undefined) {
      // Drop any "prefix:" such as svg:path, so names are plain.
      const node = { name: match[3].replace(/^.*:/, ''), attrs: {}, children: [], text: '' };
      const attributePattern = /([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
      let attribute;
      while ((attribute = attributePattern.exec(match[4]))) {
        node.attrs[attribute[1]] = attribute[2] !== undefined ? attribute[2] : attribute[3];
      }
      parent.children.push(node);
      if (!match[5]) openElements.push(node);
    } else if (match[6] !== undefined) parent.text += match[6];
  }
  return root;
}

// ---------- lengths, colors, transforms

// Millimeters in one of each SVG unit. A plain number is in "px", which SVG defines as 1/96 inch.
const MM_PER_UNIT = { mm: 1, cm: 10, in: 25.4, pt: 25.4 / 72, pc: 25.4 / 6, px: 25.4 / 96, '': 25.4 / 96 };

// "100mm", "4in", "300" -> millimeters, or null if it cannot be read.
function lengthInMm(text) {
  const match = /^\s*([-+]?[\d.]+(?:e[-+]?\d+)?)\s*(mm|cm|in|pt|pc|px)?\s*$/i.exec(text || '');
  return match ? parseFloat(match[1]) * MM_PER_UNIT[(match[2] || '').toLowerCase()] : null;
}

const NAMED_COLORS = {
  black: [0, 0, 0],
  white: [255, 255, 255],
  red: [255, 0, 0],
  blue: [0, 0, 255],
  lime: [0, 255, 0],
  green: [0, 128, 0],
  gray: [128, 128, 128],
  grey: [128, 128, 128],
  yellow: [255, 255, 0],
};

/**
 * Reads an SVG color.
 * @param {string} [text] such as "#f00", "#ff0000", "rgb(255, 0, 0)", "red", or "none"
 * @returns {number[] | null | undefined} [red, green, blue] from 0 to 255; null for "none";
 *   undefined when no color was given at all
 */
export function parseColor(text) {
  if (!text) return undefined;
  text = text.trim().toLowerCase();
  if (text === 'none' || text === 'transparent') return null;
  let match = /^#([0-9a-f]{3})$/.exec(text); // short form: #f80 means #ff8800
  if (match) return [...match[1]].map((digit) => parseInt(digit + digit, 16));
  match = /^#([0-9a-f]{6})/.exec(text);
  if (match) return [0, 2, 4].map((i) => parseInt(match[1].slice(i, i + 2), 16));
  match = /^rgba?\(([^)]+)\)/.exec(text);
  if (match) {
    return match[1]
      .split(/[\s,/]+/)
      .slice(0, 3)
      .map((value) => (value.endsWith('%') ? Math.round(parseFloat(value) * 2.55) : parseFloat(value)));
  }
  // An unknown paint (a gradient, an unusual color name) still means "painted", so treat it as black.
  return NAMED_COLORS[text] || [0, 0, 0];
}

/**
 * What a shape's line and fill colors mean in the shop's convention.
 * @param {number[] | null} stroke the line color, or null for no line
 * @param {number[] | null} fill the fill color, or null for no fill
 * @returns {string | null} an op such as "cut", "score", "engrave:50+cut", the special value
 *   "skip-background" for a plain white shape (a page background), or null for no opinion
 */
export function hintFromPaint(stroke, fill) {
  const isRed = (color) => color && color[0] > 180 && color[1] < 90 && color[2] < 90;
  const isBlue = (color) => color && color[2] > 180 && color[0] < 90 && color[1] < 90;
  const isWhite = (color) => color && color[0] > 245 && color[1] > 245 && color[2] > 245;
  const line = isRed(stroke) ? 'cut' : isBlue(stroke) ? 'score' : null;
  const filled = fill && !isWhite(fill) && !isRed(fill) && !isBlue(fill);
  if (filled) {
    // Gray fills keep their darkness: a 50% gray comes in as "engrave:50". The brightness
    // formula weighs green most, as the eye does.
    const darkness = Math.round((1 - (0.299 * fill[0] + 0.587 * fill[1] + 0.114 * fill[2]) / 255) * 100);
    const shadeText = darkness < 97 ? `:${Math.max(5, darkness)}` : '';
    const edgeText = line ? `+${line}` : '';
    return `engrave${shadeText}${edgeText}`;
  }
  if (line) return line;
  if (!stroke && isWhite(fill)) return 'skip-background';
  return null;
}

// Reads a transform attribute such as "translate(10, 5) rotate(30)" into one transform.
function parseTransform(text) {
  let result = IDENTITY;
  const pattern = /(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)/g;
  let match;
  while ((match = pattern.exec(text || ''))) {
    const values = match[2]
      .split(/[\s,]+/)
      .filter(Boolean)
      .map(parseFloat);
    const name = match[1];
    let step = IDENTITY;
    if (name === 'matrix' && values.length === 6) step = values;
    else if (name === 'translate') step = [1, 0, 0, 1, values[0] || 0, values[1] || 0];
    else if (name === 'scale') step = [values[0], 0, 0, values.length > 1 ? values[1] : values[0], 0, 0];
    else if (name === 'rotate') {
      const angle = (values[0] * Math.PI) / 180;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      step = [cos, sin, -sin, cos, 0, 0];
      // rotate(angle, x, y) turns about x, y: move there to 0, 0, turn, and move back.
      if (values.length === 3) {
        step = combineTransforms(
          [1, 0, 0, 1, values[1], values[2]],
          combineTransforms(step, [1, 0, 0, 1, -values[1], -values[2]]),
        );
      }
    } else if (name === 'skewX') step = [1, 0, Math.tan((values[0] * Math.PI) / 180), 1, 0, 0];
    else if (name === 'skewY') step = [1, Math.tan((values[0] * Math.PI) / 180), 0, 1, 0, 0];
    result = combineTransforms(result, step);
  }
  return result;
}

// ---------- path data (the "d" attribute of a <path>)

// SVG describes an arc by its two ends, the ellipse's radii and tilt, and two yes/no flags
// (take the long way round? go clockwise?). This works out the ellipse's center and angles,
// following the SVG specification's own method (implementation notes, section F.6.5).
function arcPrim(start, radiusX, radiusY, tiltDegrees, largeArc, sweepFlag, end) {
  radiusX = Math.abs(radiusX);
  radiusY = Math.abs(radiusY);
  if (radiusX === 0 || radiusY === 0 || distance(start, end) === 0) {
    return distance(start, end) > 0 ? { kind: 'line', a: start, b: end } : null;
  }
  const tilt = (tiltDegrees * Math.PI) / 180;
  const cos = Math.cos(tilt);
  const sin = Math.sin(tilt);
  const halfDx = (start[0] - end[0]) / 2;
  const halfDy = (start[1] - end[1]) / 2;
  const x1 = cos * halfDx + sin * halfDy;
  const y1 = -sin * halfDx + cos * halfDy;
  // Radii too small to reach both ends are scaled up just enough.
  const lambda = (x1 * x1) / (radiusX * radiusX) + (y1 * y1) / (radiusY * radiusY);
  if (lambda > 1) {
    radiusX *= Math.sqrt(lambda);
    radiusY *= Math.sqrt(lambda);
  }
  const numerator =
    radiusX * radiusX * radiusY * radiusY - radiusX * radiusX * y1 * y1 - radiusY * radiusY * x1 * x1;
  const k =
    (largeArc !== sweepFlag ? 1 : -1) *
    Math.sqrt(Math.max(0, numerator / (radiusX * radiusX * y1 * y1 + radiusY * radiusY * x1 * x1)));
  const centerX1 = (k * radiusX * y1) / radiusY;
  const centerY1 = (-k * radiusY * x1) / radiusX;
  const center = [
    cos * centerX1 - sin * centerY1 + (start[0] + end[0]) / 2,
    sin * centerX1 + cos * centerY1 + (start[1] + end[1]) / 2,
  ];
  const angleOf = (x, y) => Math.atan2(y, x);
  const startAngle = angleOf((x1 - centerX1) / radiusX, (y1 - centerY1) / radiusY);
  let angleChange = angleOf((-x1 - centerX1) / radiusX, (-y1 - centerY1) / radiusY) - startAngle;
  if (sweepFlag && angleChange < 0) angleChange += TAU;
  if (!sweepFlag && angleChange > 0) angleChange -= TAU;
  const majorAxis = [cos * radiusX, sin * radiusX];
  const minorAxis = [-sin * radiusY, cos * radiusY];
  // Ellipse prims always go forward. Going the other way round is the same ellipse with its
  // second axis pointing the opposite way.
  return angleChange >= 0
    ? { kind: 'ell', c: center, M: majorAxis, m: minorAxis, t0: startAngle, sweep: angleChange }
    : {
        kind: 'ell',
        c: center,
        M: majorAxis,
        m: [-minorAxis[0], -minorAxis[1]],
        t0: -startAngle,
        sweep: -angleChange,
      };
}

// How many numbers each path command takes.
const NUMBERS_NEEDED = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7 };

/**
 * The prims for one path's "d" data.
 *
 * Path data is a string of one-letter commands and numbers: M moves the pen, L draws a line,
 * H and V draw horizontal and vertical lines, C and S draw cubic curves, Q and T draw simpler
 * curves, A draws an arc, Z closes the shape. A lowercase letter means "relative": the numbers
 * are measured from where the pen is now instead of from the corner of the drawing.
 *
 * @param {string} data the "d" attribute
 * @param {boolean} closeForFill true if the shape is filled: a filled shape is closed even
 *   when the data does not say Z, so add the closing line
 * @returns {object[]} prims, still in SVG units
 */
export function pathPrims(data, closeForFill) {
  // Split into letters and numbers.
  const tokens = [];
  const pattern = /([MmLlHhVvCcSsQqTtAaZz])|([-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?)/g;
  let match;
  while ((match = pattern.exec(data || ''))) tokens.push(match[1] || parseFloat(match[2]));

  const prims = [];
  let i = 0;
  let command = null;
  let pen = [0, 0]; // where the pen is now
  let shapeStart = [0, 0]; // where the current shape began (Z returns here)
  let lastCubicControl = null; // for S, which mirrors the previous curve's control point
  let lastQuadControl = null; // for T, the same for simple curves
  let shapeOpen = false;
  const nextNumber = () => tokens[i++];
  // Arc flags may be written with no space between them ("1 0" as "10"). The tokenizer reads
  // numbers whole, which covers the files that ordinary drawing programs write.
  const nextFlag = () => (nextNumber() ? 1 : 0);
  const lineTo = (point) => {
    if (distance(pen, point) > 0) prims.push({ kind: 'line', a: pen, b: point });
    pen = point;
  };
  const closeShape = () => {
    if (shapeOpen) lineTo(shapeStart);
    shapeOpen = false;
  };

  while (i < tokens.length) {
    if (typeof tokens[i] === 'string') command = tokens[i++];
    // Numbers after a move without a new letter are lines.
    else if (command === 'M') command = 'L';
    else if (command === 'm') command = 'l';
    if (command === null) break;
    const relative = command === command.toLowerCase() && command !== 'z';
    const nextPoint = () => {
      const x = nextNumber();
      const y = nextNumber();
      return relative ? [pen[0] + x, pen[1] + y] : [x, y];
    };
    const upper = command.toUpperCase();
    if (upper === 'Z') {
      lineTo(shapeStart);
      shapeOpen = false;
      lastCubicControl = lastQuadControl = null;
      continue;
    }
    // A damaged file can end a command early or leave out numbers. Stop reading this path there,
    // rather than drawing to a point that isn't a number.
    const needed = tokens.slice(i, i + NUMBERS_NEEDED[upper]);
    const complete =
      NUMBERS_NEEDED[upper] && needed.length === NUMBERS_NEEDED[upper] && needed.every(Number.isFinite);
    if (!complete) break;
    if (upper === 'M') {
      if (closeForFill) closeShape();
      pen = nextPoint();
      shapeStart = pen;
      shapeOpen = true;
      lastCubicControl = lastQuadControl = null;
      continue;
    }
    shapeOpen = true;
    if (upper === 'L') {
      lineTo(nextPoint());
      lastCubicControl = lastQuadControl = null;
    } else if (upper === 'H') {
      const x = nextNumber();
      lineTo([relative ? pen[0] + x : x, pen[1]]);
      lastCubicControl = lastQuadControl = null;
    } else if (upper === 'V') {
      const y = nextNumber();
      lineTo([pen[0], relative ? pen[1] + y : y]);
      lastCubicControl = lastQuadControl = null;
    } else if (upper === 'C' || upper === 'S') {
      // S leaves out the first control point: it is the previous curve's second one, mirrored.
      const control1 =
        upper === 'C'
          ? nextPoint()
          : lastCubicControl
            ? [2 * pen[0] - lastCubicControl[0], 2 * pen[1] - lastCubicControl[1]]
            : pen;
      const control2 = nextPoint();
      const end = nextPoint();
      prims.push({ kind: 'bez', segs: [[pen, control1, control2, end]] });
      lastCubicControl = control2;
      lastQuadControl = null;
      pen = end;
    } else if (upper === 'Q' || upper === 'T') {
      const control =
        upper === 'Q'
          ? nextPoint()
          : lastQuadControl
            ? [2 * pen[0] - lastQuadControl[0], 2 * pen[1] - lastQuadControl[1]]
            : pen;
      const end = nextPoint();
      // A simple (quadratic) curve written as the equivalent cubic curve.
      prims.push({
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
      lastQuadControl = control;
      lastCubicControl = null;
      pen = end;
    } else if (upper === 'A') {
      const radiusX = nextNumber();
      const radiusY = nextNumber();
      const tilt = nextNumber();
      const largeArc = nextFlag();
      const sweepFlag = nextFlag();
      const end = nextPoint();
      const prim = arcPrim(pen, radiusX, radiusY, tilt, largeArc, sweepFlag, end);
      if (prim) prims.push(prim);
      pen = end;
      lastCubicControl = lastQuadControl = null;
    } else break;
  }
  if (closeForFill) closeShape();
  return prims;
}

// A <rect> as path data, with rounded corners if rx or ry is set.
function rectanglePath(x, y, width, height, rx, ry) {
  if (!(rx > 0) && !(ry > 0)) return `M${x} ${y}H${x + width}V${y + height}H${x}Z`;
  rx = Math.min(rx > 0 ? rx : ry, width / 2);
  ry = Math.min(ry > 0 ? ry : rx, height / 2);
  return (
    `M${x + rx} ${y}H${x + width - rx}A${rx} ${ry} 0 0 1 ${x + width} ${y + ry}` +
    `V${y + height - ry}A${rx} ${ry} 0 0 1 ${x + width - rx} ${y + height}` +
    `H${x + rx}A${rx} ${ry} 0 0 1 ${x} ${y + height - ry}` +
    `V${y + ry}A${rx} ${ry} 0 0 1 ${x + rx} ${y}Z`
  );
}

// ---------- the reader

// Elements that are never drawn directly (definitions, styles, metadata).
const NOT_DRAWN = new Set([
  'defs',
  'clipPath',
  'mask',
  'pattern',
  'symbol',
  'marker',
  'metadata',
  'title',
  'desc',
  'style',
  'linearGradient',
  'radialGradient',
  'filter',
  'namedview',
  'script',
]);

// "fill: red; stroke: blue" -> { fill: 'red', stroke: 'blue' }
const readDeclarations = (text) =>
  Object.fromEntries(
    (text || '')
      .split(';')
      .map((pair) => pair.split(':').map((part) => part.trim()))
      .filter((pair) => pair.length === 2 && pair[0]),
  );

/**
 * Reads an SVG file's text.
 * @param {string} text the whole file
 * @returns {{ prims: object[], hints: Object<string, string>, ignored: Object<string, number> }}
 *   prims in millimeters with Y up (ids "s0", "s1", ...), the op each prim's colors suggest
 *   (by prim id), and a count of each element type that was left out
 */
export function readSvg(text) {
  const doc = parseXml(text);
  const svg = doc.children.find((node) => node.name === 'svg');
  if (!svg) throw new Error('This does not look like an SVG file.');

  // Collect class rules from <style> blocks (Illustrator writes colors this way) and every
  // element with an id (for <use>, which copies another element).
  const classRules = {};
  const elementsById = new Map();
  const collect = (node) => {
    if (node.attrs.id) elementsById.set(node.attrs.id, node);
    if (node.name === 'style') {
      const rulePattern = /([^{}]+)\{([^}]*)\}/g;
      let rule;
      while ((rule = rulePattern.exec(node.text))) {
        for (const selector of rule[1].split(',')) {
          const className = /^\s*\.([\w-]+)\s*$/.exec(selector);
          if (className) {
            classRules[className[1]] = { ...(classRules[className[1]] || {}), ...readDeclarations(rule[2]) };
          }
        }
      }
    }
    node.children.forEach(collect);
  };
  collect(svg);

  // Work out the scale from drawing units to millimeters. The viewBox says which drawing units
  // the page covers; width and height say how big the page really is.
  const viewBox = (svg.attrs.viewBox || '')
    .split(/[\s,]+/)
    .filter(Boolean)
    .map(parseFloat);
  const widthMm = lengthInMm(svg.attrs.width);
  const heightMm = lengthInMm(svg.attrs.height);
  let scaleX = MM_PER_UNIT.px;
  let scaleY = MM_PER_UNIT.px;
  let originX = 0;
  let originY = 0;
  if (viewBox.length === 4 && viewBox[2] > 0 && viewBox[3] > 0) {
    originX = viewBox[0];
    originY = viewBox[1];
    if (widthMm && heightMm) {
      scaleX = widthMm / viewBox[2];
      scaleY = heightMm / viewBox[3];
    } else if (widthMm) scaleX = scaleY = widthMm / viewBox[2];
    else if (heightMm) scaleX = scaleY = heightMm / viewBox[3];
  }
  // Also flips Y: SVG measures down from the top, but parts are Y-up like a DXF.
  const toMillimeters = [scaleX, 0, 0, -scaleY, -originX * scaleX, originY * scaleY];

  const prims = [];
  const hints = {};
  const ignored = {};
  let count = 0;
  const leaveOut = (name) => {
    ignored[name] = (ignored[name] || 0) + 1;
  };

  // Visits one element and everything inside it. `transform` is the combined transform of the
  // groups around it; `inherited` is the stroke, fill, and visibility passed down from them.
  const visit = (node, transform, inherited, depth) => {
    if (NOT_DRAWN.has(node.name)) return;

    // This element's own style: class rules first, then attributes, then the style attribute
    // (later ones win, as in a browser).
    const ownStyle = {
      ...(node.attrs.class
        ? node.attrs.class
            .split(/\s+/)
            .reduce((combined, className) => ({ ...combined, ...(classRules[className] || {}) }), {})
        : {}),
    };
    for (const key of ['stroke', 'fill', 'display', 'visibility']) {
      if (node.attrs[key] !== undefined) ownStyle[key] = node.attrs[key];
    }
    Object.assign(ownStyle, readDeclarations(node.attrs.style));
    const style = { ...inherited };
    for (const key of ['stroke', 'fill', 'visibility']) {
      if (ownStyle[key] !== undefined && ownStyle[key] !== 'inherit') style[key] = ownStyle[key];
    }
    if (ownStyle.display === 'none') return;
    const combined = node.attrs.transform
      ? combineTransforms(transform, parseTransform(node.attrs.transform))
      : transform;

    // Groups: visit what is inside.
    if (node.name === 'g' || node.name === 'svg' || node.name === 'a' || node.name === 'switch') {
      node.children.forEach((child) => visit(child, combined, style, depth));
      return;
    }
    // <use> draws a copy of another element, shifted by x, y.
    if (node.name === 'use') {
      const target = elementsById.get((node.attrs.href || node.attrs['xlink:href'] || '').replace(/^#/, ''));
      if (!target || depth > 8) {
        leaveOut('use');
        return;
      }
      const shift = [1, 0, 0, 1, parseFloat(node.attrs.x) || 0, parseFloat(node.attrs.y) || 0];
      visit(target, combineTransforms(combined, shift), style, depth + 1);
      return;
    }
    if (style.visibility === 'hidden') return;

    // SVG's defaults: no line, black fill.
    const stroke = parseColor(style.stroke === undefined ? 'none' : style.stroke);
    const fill = parseColor(style.fill === undefined ? 'black' : style.fill);
    const attribute = (name) => parseFloat(node.attrs[name]) || 0;
    let list = null;
    if (node.name === 'path') list = pathPrims(node.attrs.d, Boolean(fill));
    else if (node.name === 'rect') {
      list =
        attribute('width') > 0 && attribute('height') > 0
          ? pathPrims(
              rectanglePath(
                attribute('x'),
                attribute('y'),
                attribute('width'),
                attribute('height'),
                attribute('rx'),
                attribute('ry'),
              ),
              true,
            )
          : [];
    } else if (node.name === 'circle') {
      list =
        attribute('r') > 0
          ? [{ kind: 'arc', c: [attribute('cx'), attribute('cy')], r: attribute('r'), a0: 0, sweep: TAU }]
          : [];
    } else if (node.name === 'ellipse') {
      list =
        attribute('rx') > 0 && attribute('ry') > 0
          ? [
              {
                kind: 'ell',
                c: [attribute('cx'), attribute('cy')],
                M: [attribute('rx'), 0],
                m: [0, attribute('ry')],
                t0: 0,
                sweep: TAU,
              },
            ]
          : [];
    } else if (node.name === 'line') {
      list = pathPrims(`M${attribute('x1')} ${attribute('y1')}L${attribute('x2')} ${attribute('y2')}`, false);
    } else if (node.name === 'polyline' || node.name === 'polygon') {
      list = pathPrims(`M${node.attrs.points || ''}${node.name === 'polygon' ? 'Z' : ''}`, Boolean(fill));
    } else {
      leaveOut(node.name);
      return;
    }

    const hint = hintFromPaint(stroke, fill);
    if (hint === 'skip-background' || (!stroke && !fill)) return; // a white backdrop, or invisible
    const fullTransform = combineTransforms(toMillimeters, combined);
    for (const prim of list) {
      const placed = transformPrim(
        { ...prim, id: `s${count++}`, layer: 'SVG', src: node.name.toUpperCase() },
        fullTransform,
      );
      prims.push(placed);
      if (hint) hints[placed.id] = hint;
    }
  };
  visit(svg, IDENTITY, {}, 0);
  return { prims, hints, ignored };
}
