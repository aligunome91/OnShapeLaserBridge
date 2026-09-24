// Reads a DXF drawing (the text kind, called "ASCII DXF") and turns it into prims (see
// src/shapes/geometry.js), still in the file's own units. read-file.js calls this.
//
// How a DXF is laid out: the whole file is pairs of lines. The first line of each pair is a
// number called the "group code" that says what the second line means. For example code 10 is
// an X coordinate, 20 a Y coordinate, 40 a radius, and 0 starts a new item. The file is divided
// into sections: HEADER (settings such as units), BLOCKS (reusable groups of shapes), and
// ENTITIES (the actual drawing). An INSERT entity places a copy of a block.

import { TAU, IDENTITY, combineTransforms, transformPrim, distance } from '../shapes/geometry.js';
import { splineToSegs } from './spline.js';

const RADIANS_PER_DEGREE = Math.PI / 180;

// One item from the file (an entity, a block, or a polyline vertex) with its code/value pairs.
class DxfEntity {
  constructor(type) {
    this.type = type;
    this.groups = []; // [code, value] pairs, in file order
    this.children = []; // the shapes inside a block, or the vertices of an old-style POLYLINE
  }

  // The first value with this code, as text.
  text(code, fallback = '') {
    for (const group of this.groups) if (group[0] === code) return group[1];
    return fallback;
  }

  // The first value with this code, as a number.
  number(code, fallback = 0) {
    for (const group of this.groups) {
      if (group[0] === code) {
        const value = parseFloat(group[1]);
        return Number.isFinite(value) ? value : fallback;
      }
    }
    return fallback;
  }

  // Every value with this code, as numbers (for lists such as spline control points).
  allNumbers(code) {
    const values = [];
    for (const group of this.groups) if (group[0] === code) values.push(parseFloat(group[1]));
    return values;
  }
}

// Splits the file into [code, value] pairs.
function readGroups(text) {
  if (text.startsWith('AutoCAD Binary DXF')) {
    throw new Error('This is a binary DXF. Export an ASCII (text) DXF instead.');
  }
  const lines = text.split(/\r\n|\r|\n/);
  const groups = [];
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = parseInt(lines[i], 10);
    if (Number.isNaN(code)) continue;
    groups.push([code, lines[i + 1].trim()]);
  }
  if (!groups.some((group) => group[0] === 0 && group[1] === 'SECTION')) {
    throw new Error('This does not look like a DXF file.');
  }
  return groups;
}

// Sorts the pairs into the header settings, the blocks (by name), and the list of entities.
function readStructure(groups) {
  const header = {};
  const blocks = new Map();
  const entities = [];
  let section = null; // which section we are in
  let headerVariable = null; // the header setting being read
  let current = null; // the item that the next pairs belong to
  let block = null; // the block being read, if any
  let polyline = null; // an old-style POLYLINE collecting its VERTEX items

  for (let i = 0; i < groups.length; i++) {
    const [code, value] = groups[i];
    if (code === 0) {
      // Code 0 always starts something new.
      current = null;
      if (value === 'SECTION') {
        section = groups[i + 1] ? groups[i + 1][1] : null; // the next pair names the section
        i++;
        continue;
      }
      if (value === 'ENDSEC') {
        section = null;
        polyline = null;
        block = null;
        continue;
      }
      if (value === 'EOF') break;
      if (section === 'BLOCKS' || section === 'ENTITIES') {
        if (value === 'BLOCK') {
          block = new DxfEntity('BLOCK');
          current = block;
          continue;
        }
        if (value === 'ENDBLK') {
          if (block) blocks.set(block.text(2), block);
          block = null;
          continue;
        }
        const entity = new DxfEntity(value);
        current = entity;
        if (value === 'VERTEX' && polyline) {
          polyline.children.push(entity);
          continue;
        }
        if (value === 'SEQEND') {
          polyline = null;
          current = null;
          continue;
        }
        polyline = value === 'POLYLINE' ? entity : null;
        (block ? block.children : entities).push(entity);
      }
      continue;
    }
    if (section === 'HEADER') {
      // Header settings are a code 9 name followed by its values.
      if (code === 9) {
        headerVariable = value;
        header[headerVariable] = {};
      } else if (headerVariable) header[headerVariable][code] = value;
    } else if (current) {
      current.groups.push([code, value]);
    }
  }
  return { header, blocks, entities };
}

// A polyline corner can have a "bulge": instead of a straight line to the next corner, it curves.
// The bulge is tan(¼ of the arc's angle); positive curves counterclockwise. This works out the
// circle that makes that arc (standard formulas).
function arcFromBulge(from, to, bulge) {
  const chord = distance(from, to);
  if (chord === 0) return null;
  const k = (1 - bulge * bulge) / (4 * bulge);
  const center = [
    (from[0] + to[0]) / 2 - (to[1] - from[1]) * k,
    (from[1] + to[1]) / 2 + (to[0] - from[0]) * k,
  ];
  const radius = Math.abs((chord * (1 + bulge * bulge)) / (4 * bulge));
  const start = bulge > 0 ? from : to; // arcs are always stored counterclockwise
  let a0 = Math.atan2(start[1] - center[1], start[0] - center[0]);
  if (a0 < 0) a0 += TAU;
  return { kind: 'arc', c: center, r: radius, a0, sweep: 4 * Math.atan(Math.abs(bulge)) };
}

// The lines and arcs between a polyline's corners ({ p: point, bulge }).
function polylinePrims(vertices, closed) {
  const prims = [];
  const count = vertices.length;
  for (let i = 0; i < (closed ? count : count - 1); i++) {
    const vertex = vertices[i];
    const next = vertices[(i + 1) % count];
    let prim = null;
    if (Math.abs(vertex.bulge) > 1e-12) prim = arcFromBulge(vertex.p, next.p, vertex.bulge);
    else if (distance(vertex.p, next.p) > 0) prim = { kind: 'line', a: vertex.p, b: next.p };
    if (prim) prims.push(prim);
  }
  return prims;
}

const SUPPORTED_TYPES = new Set([
  'LINE',
  'ARC',
  'CIRCLE',
  'ELLIPSE',
  'LWPOLYLINE',
  'POLYLINE',
  'SPLINE',
  'INSERT',
]);

// The prims for one entity, before any block placement is applied. Returns null if it cannot be used.
function entityPrims(entity) {
  // An entity drawn "from underneath" (extrusion direction 0, 0, -1) has its X values mirrored.
  const flipped = entity.number(230, 1) < 0;
  const fixX = (x) => (flipped ? -x : x);
  switch (entity.type) {
    case 'LINE': {
      const a = [entity.number(10), entity.number(20)];
      const b = [entity.number(11), entity.number(21)];
      return distance(a, b) > 0 ? [{ kind: 'line', a, b }] : [];
    }
    case 'CIRCLE':
      return entity.number(40) > 0
        ? [
            {
              kind: 'arc',
              c: [fixX(entity.number(10)), entity.number(20)],
              r: entity.number(40),
              a0: 0,
              sweep: TAU,
            },
          ]
        : [];
    case 'ARC': {
      if (!(entity.number(40) > 0)) return [];
      let a0 = entity.number(50) * RADIANS_PER_DEGREE;
      const endAngle = entity.number(51) * RADIANS_PER_DEGREE;
      let sweep = (endAngle - a0) % TAU;
      if (sweep <= 1e-12) sweep += TAU;
      if (flipped) a0 = Math.PI - (a0 + sweep); // mirror the arc left-to-right
      a0 = ((a0 % TAU) + TAU) % TAU;
      return [
        { kind: 'arc', c: [fixX(entity.number(10)), entity.number(20)], r: entity.number(40), a0, sweep },
      ];
    }
    case 'ELLIPSE': {
      // Code 11/21 is the long axis (from the center to the edge); code 40 is short ÷ long.
      const majorAxis = [entity.number(11), entity.number(21)];
      const ratio = entity.number(40, 1);
      if (!(Math.hypot(majorAxis[0], majorAxis[1]) > 0) || !(ratio > 0)) return [];
      // The short axis is the long one turned a quarter turn and shortened by the ratio.
      const minorAxis = flipped
        ? [majorAxis[1] * ratio, -majorAxis[0] * ratio]
        : [-majorAxis[1] * ratio, majorAxis[0] * ratio];
      const t0 = entity.number(41, 0);
      let sweep = (entity.number(42, TAU) - t0) % TAU;
      if (sweep <= 1e-9) sweep += TAU;
      return [
        { kind: 'ell', c: [entity.number(10), entity.number(20)], M: majorAxis, m: minorAxis, t0, sweep },
      ];
    }
    case 'LWPOLYLINE': {
      // Corners are listed in order: an X (10), then its Y (20), then an optional bulge (42).
      const vertices = [];
      for (const [code, value] of entity.groups) {
        if (code === 10) vertices.push({ p: [fixX(parseFloat(value)), 0], bulge: 0 });
        else if (code === 20 && vertices.length) vertices[vertices.length - 1].p[1] = parseFloat(value);
        else if (code === 42 && vertices.length) {
          vertices[vertices.length - 1].bulge = (flipped ? -1 : 1) * parseFloat(value);
        }
      }
      const closed = (entity.number(70) & 1) === 1;
      return polylinePrims(vertices, closed);
    }
    case 'POLYLINE': {
      const flags = entity.number(70);
      if (flags & (16 | 64)) return null; // 3D meshes, not drawings
      const vertices = entity.children.map((vertex) => ({
        p: [fixX(vertex.number(10)), vertex.number(20)],
        bulge: (flipped ? -1 : 1) * vertex.number(42),
      }));
      return polylinePrims(vertices, (flags & 1) === 1);
    }
    case 'SPLINE': {
      const xs = entity.allNumbers(10);
      const ys = entity.allNumbers(20);
      const fitXs = entity.allNumbers(11);
      const fitYs = entity.allNumbers(21);
      const result = splineToSegs({
        degree: entity.number(71, 3),
        knots: entity.allNumbers(40),
        ctrl: xs.map((x, i) => [x, ys[i]]),
        weights: entity.allNumbers(41),
        fit: fitXs.map((x, i) => [x, fitYs[i]]),
      });
      return result ? [{ kind: 'bez', segs: result.segs, exact: result.exact }] : null;
    }
    default:
      return null;
  }
}

/**
 * Reads a DXF file's text.
 *
 * Each prim gets an id that stays the same every time the same file is read: "e12" for the
 * 13th entity, "e12.3" for the 4th piece of it (a polyline has one prim per side), and longer
 * ids like "e4.0.2" for shapes inside placed blocks. The student's choices are saved by these ids.
 *
 * @param {string} text the whole file
 * @returns {{ header: object, prims: object[], ignored: Object<string, number> }} the header
 *   settings, the prims (each with id, layer, and src), and a count of each entity type that
 *   was left out
 */
export function parseDxf(text) {
  const { header, blocks, entities } = readStructure(readGroups(text));
  const prims = [];
  const ignored = {};
  const leaveOut = (type) => {
    ignored[type] = (ignored[type] || 0) + 1;
  };

  // Adds one entity's prims. `placement` is the transform from any blocks it sits inside;
  // `depth` counts how many blocks deep we are, so a block that contains itself cannot loop forever.
  const addEntity = (entity, id, placement, parentLayer, depth) => {
    if (!SUPPORTED_TYPES.has(entity.type)) {
      leaveOut(entity.type);
      return;
    }
    // Shapes on layer "0" inside a block take the layer of the INSERT that placed them.
    let layer = entity.text(8, '0');
    if (layer === '0' && parentLayer) layer = parentLayer;

    if (entity.type === 'INSERT') {
      const block = blocks.get(entity.text(2));
      if (!block || depth > 8) {
        leaveOut('INSERT');
        return;
      }
      const angle = entity.number(50) * RADIANS_PER_DEGREE;
      const scaleX = entity.number(41, 1);
      const scaleY = entity.number(42, 1);
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      // Move the block's base point to 0, 0, then scale, turn, and move it to the insert point.
      const place = [
        cos * scaleX,
        sin * scaleX,
        -sin * scaleY,
        cos * scaleY,
        entity.number(10),
        entity.number(20),
      ];
      const fromBasePoint = [1, 0, 0, 1, -block.number(10), -block.number(20)];
      const insidePlacement = combineTransforms(placement, combineTransforms(place, fromBasePoint));
      block.children.forEach((child, k) => addEntity(child, `${id}.${k}`, insidePlacement, layer, depth + 1));
      return;
    }

    const list = entityPrims(entity);
    if (!list) {
      leaveOut(entity.type);
      return;
    }
    list.forEach((prim, k) => {
      prim.id = list.length > 1 ? `${id}.${k}` : id;
      prim.layer = layer;
      prim.src = entity.type;
      prims.push(placement === IDENTITY ? prim : transformPrim(prim, placement));
    });
  };

  entities.forEach((entity, i) => addEntity(entity, `e${i}`, IDENTITY, null, 0));
  return { header, prims, ignored };
}
