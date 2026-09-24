// Reading a font file from the computer (handed over by Chrome; see app/fonts.js).
//
// Many fonts on a Mac come as a collection (a .ttc file): several fonts, such as regular, bold,
// and italic, sharing one file. The font reader (opentype.js) only reads single fonts, so the one
// wanted is copied out into a file of its own first.

import opentype from 'opentype.js';

/**
 * Reads a font file, or one font from a collection.
 * @param {ArrayBuffer} data the file
 * @param {string} [postscriptName] which font of a collection to use (the first one if none match)
 * @returns {object|null} the font, read by opentype.js, or null if it can't be read or has no
 *   letter shapes LaserBridge can use
 */
export function readFontFile(data, postscriptName) {
  try {
    const fonts = isCollection(data) ? fontsInCollection(data).map(parseOrNull) : [parseOrNull(data)];
    const usable = fonts.filter(Boolean);
    return usable.find((font) => nameOf(font) === postscriptName) || usable[0] || null;
  } catch (error) {
    return null; // a damaged or unusual file: the page falls back to engraving the text as a picture
  }
}

const isCollection = (data) => new TextDecoder('latin1').decode(new Uint8Array(data, 0, 4)) === 'ttcf';

const nameOf = (font) => font.names.postScriptName && Object.values(font.names.postScriptName)[0];

function parseOrNull(data) {
  try {
    const font = opentype.parse(data);
    return font.supported && font.glyphs.length > 1 ? font : null;
  } catch (error) {
    return null;
  }
}

/**
 * Each font in a collection, copied out as a file of its own.
 *
 * A collection starts with 'ttcf', a version, the number of fonts, and where each font's table
 * list starts. A table list is a 12-byte header and 16 bytes per table (name, checksum, where the
 * table starts, and its length). The tables themselves are shared by the fonts, so each font's
 * tables are copied into its new file and the "where it starts" numbers changed to match.
 */
export function fontsInCollection(data) {
  const view = new DataView(data);
  const count = view.getUint32(8);
  const fonts = [];
  for (let i = 0; i < count; i++) {
    const listStart = view.getUint32(12 + 4 * i);
    const tableCount = view.getUint16(listStart + 4);
    const headerLength = 12 + 16 * tableCount;
    const tables = [];
    for (let t = 0; t < tableCount; t++) {
      const entry = listStart + 12 + 16 * t;
      tables.push({ entry, start: view.getUint32(entry + 8), length: view.getUint32(entry + 12) });
    }
    // Tables start on a multiple of 4 bytes.
    const padded = (length) => Math.ceil(length / 4) * 4;
    const size = headerLength + tables.reduce((sum, table) => sum + padded(table.length), 0);
    const out = new Uint8Array(size);
    const outView = new DataView(out.buffer);
    out.set(new Uint8Array(data, listStart, headerLength), 0);
    let next = headerLength;
    tables.forEach((table, t) => {
      out.set(new Uint8Array(data, table.start, table.length), next);
      outView.setUint32(12 + 16 * t + 8, next);
      next += padded(table.length);
    });
    fonts.push(out.buffer);
  }
  return fonts;
}
