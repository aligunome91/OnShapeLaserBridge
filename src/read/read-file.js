// The front door for drawing files: works out whether a file is a DXF, SVG, or PDF, reads it
// with the right reader, and returns it in one common shape that the rest of LaserBridge uses.
// (Pictures such as PNG and JPEG are read separately, by src/app/pictures.js.)
//
// A file is read only once. Its units and layers can then be changed without reading it again;
// src/shapes/process-part.js turns the result into a finished part each time something changes.

import { parseDxf } from './dxf.js';
import { readSvg } from './svg.js';
import { readPdf } from './pdf.js';
import { decideUnits, layerDefaultOn } from './units.js';

/**
 * Reads a DXF file's text.
 * @param {string} text the whole file
 * @param {object} [options]
 * @param {string} [options.defaultUnit] the unit to assume when the file gives no clue
 * @returns {{ rawPrims: object[], ignored: object, layers: object, units: object }} the prims
 *   in the file's own units; a count of each entity type left out; each layer as
 *   { count, on }; and the unit decided on as { unit, source }
 */
export function readDxf(text, { defaultUnit = 'in' } = {}) {
  const { header, prims, ignored } = parseDxf(text);
  const layers = {};
  for (const prim of prims) {
    if (!layers[prim.layer]) layers[prim.layer] = { count: 0, on: layerDefaultOn(prim.layer) };
    layers[prim.layer].count++;
  }
  // If the usual rules would hide every layer, show them all rather than an empty part.
  if (prims.length && !Object.values(layers).some((layer) => layer.on)) {
    for (const layer of Object.values(layers)) layer.on = true;
  }
  return { rawPrims: prims, ignored, layers, units: decideUnits(header, defaultUnit) };
}

/**
 * Reads any supported drawing file.
 *
 * A DXF keeps its own units and layers. An SVG or PDF arrives in millimeters on a single layer,
 * with `hints`: what each shape's colors say the laser should do (red = cut, blue = score, dark
 * fill = engrave).
 *
 * @param {string} name the file name (its ending helps decide the type)
 * @param {ArrayBuffer} data the file's contents
 * @param {object} [options]
 * @param {string} [options.defaultUnit] the unit to assume for a DXF that gives no clue
 * @returns {Promise<object>} the file, with `kind` set to 'dxf', 'svg', or 'pdf'
 */
export async function readVectorFile(name, data, { defaultUnit = 'in' } = {}) {
  const bytes = new Uint8Array(data);
  // Look at the start of the file as well as the name: the contents are more reliable.
  const start = new TextDecoder('latin1').decode(bytes.subarray(0, 2048));
  const ending = (/\.([a-z0-9]+)$/i.exec(name) || [undefined, ''])[1].toLowerCase();
  let kind;
  if (start.startsWith('%PDF-') || ending === 'pdf') kind = 'pdf';
  else if (ending === 'svg' || /<svg[\s>]/i.test(start)) kind = 'svg';
  else kind = 'dxf';

  if (kind === 'dxf') return { ...readDxf(new TextDecoder('utf-8').decode(bytes), { defaultUnit }), kind };

  const { prims, hints, ignored } =
    kind === 'pdf' ? await readPdf(data) : readSvg(new TextDecoder('utf-8').decode(bytes));
  const layerName = kind.toUpperCase();
  return {
    rawPrims: prims,
    ignored,
    hints,
    kind,
    fixedUnits: true, // the size is set by the file, so the page offers no unit switch
    layers: { [layerName]: { count: prims.length, on: true } },
    units: { unit: 'mm', source: 'file' },
  };
}
