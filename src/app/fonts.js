// The fonts "Add text" offers.
//
// Built-in fonts are part of LaserBridge (the build puts the font files inside the page), so they
// work on every computer. They give real letter outlines, which can be engraved or cut.
// All are free fonts under the SIL Open Font License, from Google Fonts via the Fontsource project.
//
// Fonts on this computer are whatever the student's computer has. Chrome (and Edge) can hand over
// their letter shapes once the student allows it, so they work like built-in fonts. Safari and
// Firefox can only draw with them, so there the text is drawn as a picture: raster engrave only.

import opentype from 'opentype.js';
import { readFontFile } from '../read/font-file.js';
import merriweather from '@fontsource/merriweather/files/merriweather-latin-700-normal.woff';
import oswald from '@fontsource/oswald/files/oswald-latin-600-normal.woff';
import pacifico from '@fontsource/pacifico/files/pacifico-latin-400-normal.woff';
import roboto from '@fontsource/roboto/files/roboto-latin-700-normal.woff';
import stardosStencil from '@fontsource/stardos-stencil/files/stardos-stencil-latin-700-normal.woff';

/**
 * The built-in fonts, in the order the menu lists them. `bytes` is the font file; `note` is shown
 * under the menu when the font is picked.
 */
export const BUILT_IN_FONTS = [
  { id: 'sans', name: 'Sans (Roboto)', bytes: roboto },
  { id: 'serif', name: 'Serif (Merriweather)', bytes: merriweather },
  { id: 'tall', name: 'Tall (Oswald)', bytes: oswald },
  {
    id: 'script',
    name: 'Script (Pacifico)',
    bytes: pacifico,
    note: 'Script letters overlap each other: engrave them rather than cut them.',
  },
  {
    id: 'stencil',
    name: 'Stencil (Stardos)',
    bytes: stardosStencil,
    note: 'Stencil letters have bridges, so the middles of O, A, and B stay in when the letters are cut out of a part.',
  },
];

/** The single-line font (write/stroke-font.js): quick to vector engrave, capitals only. */
export const SINGLE_LINE_FONT = {
  id: 'single',
  name: 'Single line, capitals (fastest)',
  note: 'Drawn as single lines, so it is vector engraved.',
};

// Fonts read so far, so each is only read once.
const readFonts = new Map();

/** The opentype.js font for a built-in font id, or undefined if there is no such built-in font. */
export function builtInFont(id) {
  const entry = BUILT_IN_FONTS.find((font) => font.id === id);
  if (!entry) return undefined;
  if (!readFonts.has(id)) {
    const bytes = entry.bytes;
    readFonts.set(
      id,
      opentype.parse(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)),
    );
  }
  return readFonts.get(id);
}

// Fonts that come with Macs, Windows, or ChromeOS. Only the ones actually on this computer are offered.
const COMMON_FONTS = [
  'American Typewriter', 'Arial', 'Arial Black', 'Arial Rounded MT Bold', 'Avenir', 'Avenir Next',
  'Baskerville', 'Bradley Hand', 'Brush Script MT', 'Calibri', 'Cambria', 'Candara', 'Chalkboard',
  'Chalkduster', 'Comic Sans MS', 'Consolas', 'Constantia', 'Copperplate', 'Corbel', 'Courier New',
  'Didot', 'Franklin Gothic Medium', 'Futura', 'Garamond', 'Georgia', 'Gill Sans', 'Helvetica',
  'Helvetica Neue', 'Hoefler Text', 'Impact', 'Lucida Grande', 'Marker Felt', 'Noteworthy', 'Optima',
  'Palatino', 'Papyrus', 'Rockwell', 'Segoe Print', 'Segoe Script', 'Segoe UI', 'Snell Roundhand',
  'Tahoma', 'Times New Roman', 'Trebuchet MS', 'Verdana', 'Zapfino',
]; // prettier-ignore

let computerFonts = null;

/**
 * The common fonts that are on this computer. Browsers won't list installed fonts, so each one is
 * tried: text is measured in that font with two different fallbacks. If the font is missing, the
 * browser uses the fallback, and the two measurements differ.
 */
export function fontsOnThisComputer() {
  if (computerFonts) return computerFonts;
  const context = document.createElement('canvas').getContext('2d');
  const sample = 'mmmmmmmmmmlli WQ@#';
  const widthIn = (family) => {
    context.font = `72px ${family}`;
    return context.measureText(sample).width;
  };
  const fallbacks = ['monospace', 'serif'].map((fallback) => [fallback, widthIn(fallback)]);
  computerFonts = COMMON_FONTS.filter((name) =>
    fallbacks.some(([fallback, width]) => widthIn(`"${name}", ${fallback}`) !== width),
  );
  return computerFonts;
}

/** Whether this browser can hand over the letter shapes of fonts on the computer (Chrome and Edge can). */
export const canReadComputerFonts = () => typeof window.queryLocalFonts === 'function';

// Fonts on this computer read so far: the font read by opentype.js, or null if it couldn't be read.
const computerFontShapes = new Map();

// Chrome's list of the fonts on this computer, once asked for.
let computerFontList = null;

/** Whether readComputerFont has already tried this font (so reading it again is quick). */
export const computerFontTried = (name) => computerFontShapes.has(name);

/** The letter shapes of a font on this computer, if readComputerFont has read them. */
export const computerFontOutlines = (name) => computerFontShapes.get(name) || null;

/**
 * Asks Chrome for a font on this computer and reads its letter shapes. The first time, Chrome asks
 * the student whether LaserBridge may see their fonts.
 * Call it straight from a click or menu change: Chrome only asks while the student is doing something.
 * @returns {Promise<boolean>} true if the letter shapes can be used
 */
export async function readComputerFont(name) {
  if (computerFontShapes.has(name)) return Boolean(computerFontShapes.get(name));
  if (!canReadComputerFonts()) return false;
  let faces;
  try {
    // The list of fonts takes Chrome a few seconds the first time, so it is only asked for once.
    if (!computerFontList) computerFontList = window.queryLocalFonts();
    faces = (await computerFontList).filter((face) => face.family === name);
  } catch (error) {
    computerFontList = null; // ask again next time
    return false; // not allowed (the student said no, or the page is inside a frame that can't ask)
  }
  // The plain style, as drawn by the browser when the font is used for a picture.
  const face = faces.find((each) => /^(regular|roman|book|normal|medium)$/i.test(each.style)) || faces[0];
  let font = null;
  if (face) {
    try {
      font = readFontFile(await (await face.blob()).arrayBuffer(), face.postscriptName);
    } catch (error) {
      font = null;
    }
  }
  computerFontShapes.set(name, font);
  return Boolean(font);
}
