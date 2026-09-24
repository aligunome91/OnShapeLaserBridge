// "Add text": a part made from typed words instead of a file. Its settings (the words, the font,
// how tall the capital letters are) stay with the part, so the text can be changed later: pick
// the part and the settings appear in the side panel.
//
// A text part is an ordinary part in every other way: its letters can be set to any line type,
// turned, mirrored, copied, and aligned.

import { outlineTextPrims, singleLineTextPrims, textFile } from '../read/text.js';
import { opsFromColors } from '../shapes/process-part.js';
import { MM_PER_INCH } from './constants.js';
import {
  BUILT_IN_FONTS,
  SINGLE_LINE_FONT,
  builtInFont,
  canReadComputerFonts,
  computerFontOutlines,
  computerFontTried,
  fontsOnThisComputer,
  readComputerFont,
} from './fonts.js';
import { markChanged, markChangedAndRender } from './history.js';
import { changeAboutCenter } from './arrange.js';
import { byId, createElement } from './page-helpers.js';
import { entrySize, newEntry, nextFreeSpot, processEntry } from './parts.js';
import { DEFAULT_LOOK } from './pictures.js';
import { renderAll } from './render.js';
import { selectedEntries } from './selection.js';
import { state } from './state.js';
import { fitParts } from './zoom.js';

// Fonts on the student's computer are listed as "computer:Arial" and so on.
const COMPUTER_PREFIX = 'computer:';

// Pictures of text (fonts on this computer) are drawn at 400 dots per inch, but never more than
// 3000 dots across, like other pictures.
const PICTURE_DOTS_PER_MM = 400 / MM_PER_INCH;
const MAX_PICTURE_SIDE = 3000;

/** A new text part's settings: 1/2 inch capitals in the built-in sans font. */
const NEW_TEXT = { words: 'Your name', font: 'sans', capHeightMm: 0.5 * MM_PER_INCH };

/** Adds a text part, picks it, and puts the cursor in its words so typing replaces them. */
export function addText() {
  const entry = newEntry('Text', null, 'mm', { text: { ...NEW_TEXT } });
  makeLetters(entry, 'engrave');
  entry.pos = nextFreeSpot(entrySize(entry));
  state.entries.push(entry);
  state.selectedLines.clear();
  state.selectedParts = new Set([state.entries.length - 1]);
  markChangedAndRender();
  fitParts();
  byId('textWords').focus();
  byId('textWords').select();
}

// Makes the part's letters from its text settings, replacing its file (and picture settings, if the
// font is one on this computer), then works the part out again.
// `op` is the line type the letters start with (see currentLineType).
function makeLetters(entry, op) {
  const { words, font, capHeightMm } = entry.text;
  entry.name = words.split('\n')[0].trim().slice(0, 24) || 'Text';
  if (letterKind(font) === 'picture') {
    const picture = textPicture(font.slice(COMPUTER_PREFIX.length), words, capHeightMm);
    entry.file = picture.file;
    // Black and white (2 shades), so the edges of the letters stay crisp.
    entry.img = { widthMm: picture.widthMm, look: { ...DEFAULT_LOOK, levels: 2 } };
  } else {
    const prims =
      font === SINGLE_LINE_FONT.id
        ? singleLineTextPrims(words, capHeightMm)
        : outlineTextPrims(outlineFont(font), words, capHeightMm);
    entry.file = textFile(prims, op);
    delete entry.img;
  }
  entry.links = [];
  entry.dismissed.clear();
  entry.ops = {};
  entry.moves = {};
  processEntry(entry);
  // Letters that came with a line type (see textFile) get it here, the same way colors in an SVG do.
  if (Object.keys(entry.file.hints || {}).length) {
    entry.ops = opsFromColors(entry.file, entry.part);
    processEntry(entry);
  }
}

// The opentype.js font for a font id: built in, or on this computer with its letter shapes read
// (see readComputerFont). An unknown font gets the built-in sans.
const outlineFont = (fontId) =>
  (fontId.startsWith(COMPUTER_PREFIX)
    ? computerFontOutlines(fontId.slice(COMPUTER_PREFIX.length))
    : builtInFont(fontId)) || builtInFont('sans');

// Three kinds of letters: outlines (built-in fonts, and fonts on this computer in Chrome), single
// lines, and pictures (fonts on this computer in other browsers).
function letterKind(fontId) {
  if (fontId === SINGLE_LINE_FONT.id) return 'single';
  if (!fontId.startsWith(COMPUTER_PREFIX)) return 'outline';
  return computerFontOutlines(fontId.slice(COMPUTER_PREFIX.length)) ? 'outline' : 'picture';
}

// What each kind starts as: outlines are raster engraved (filled in); single lines are vector
// engraved, including closed ones like O (LaserBridge would otherwise cut closed shapes).
const DEFAULT_LINE_TYPE = { outline: 'engrave', single: 'score', picture: null };

// The line type the text's letters have now, so changing the words keeps it: the line type of the
// first letter shape, or raster engrave if there is none.
function currentLineType(entry) {
  const outer = entry.part && entry.part.paths.find((path) => path.depth === 0);
  return outer ? outer.op : 'engrave';
}

/**
 * Changes a text part's settings and makes its letters again, keeping it centered where it was.
 * @param {object} changes some of { words, font, capHeightMm }
 * @param {boolean} [finished] false while the student is still typing, so each letter isn't its own
 *   undo step
 */
export function updateText(entry, changes, finished = true) {
  const kindBefore = letterKind(entry.text.font);
  const lineType = currentLineType(entry);
  changeAboutCenter(entry, () => {
    Object.assign(entry.text, changes);
    // Keep the line type, unless the letters became a different kind: outlines filled in (raster
    // engraved) can't carry over to single-line letters, for example.
    const kindNow = letterKind(entry.text.font);
    makeLetters(entry, kindNow === kindBefore ? lineType : DEFAULT_LINE_TYPE[kindNow]);
  });
  markChanged(finished);
  renderAll();
}

// Draws text in a font on this computer as a gray picture, cropped to the letters.
function textPicture(family, words, capHeightMm) {
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  const lines = words.split('\n');

  // How tall capitals are compared with the font size, measured on an H.
  context.font = `100px "${family}"`;
  const capHeightShare = context.measureText('H').actualBoundingBoxAscent / 100 || 0.7;
  let dotsPerMm = PICTURE_DOTS_PER_MM;
  let fontSize = (capHeightMm * dotsPerMm) / capHeightShare;
  const measure = () => {
    context.font = `${fontSize}px "${family}"`;
    const widest = Math.max(1, ...lines.map((line) => context.measureText(line).width));
    return [widest + fontSize, (lines.length + 0.6) * fontSize * 1.25];
  };
  let [width, height] = measure();
  // Very long or tall text: draw it at fewer dots per inch instead of making a huge picture.
  const shrink = Math.min(1, MAX_PICTURE_SIDE / Math.max(width, height));
  if (shrink < 1) {
    dotsPerMm *= shrink;
    fontSize *= shrink;
    [width, height] = measure();
  }

  canvas.width = Math.ceil(width);
  canvas.height = Math.ceil(height);
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = '#000';
  context.font = `${fontSize}px "${family}"`;
  context.textAlign = 'center';
  context.textBaseline = 'alphabetic';
  lines.forEach((line, i) => context.fillText(line, canvas.width / 2, fontSize * (1.1 + i * 1.25)));

  // Crop to the ink, so the part's box is the size of the letters.
  const rgba = context.getImageData(0, 0, canvas.width, canvas.height).data;
  let [left, top, right, bottom] = [canvas.width, canvas.height, -1, -1];
  for (let y = 0; y < canvas.height; y++) {
    for (let x = 0; x < canvas.width; x++) {
      if (rgba[(y * canvas.width + x) * 4] < 250) {
        left = Math.min(left, x);
        right = Math.max(right, x);
        top = Math.min(top, y);
        bottom = Math.max(bottom, y);
      }
    }
  }
  if (right < 0) [left, top, right, bottom] = [0, 0, 0, 0]; // no ink (only spaces)
  const wPx = right - left + 1;
  const hPx = bottom - top + 1;
  const gray = new Uint8Array(wPx * hPx);
  for (let y = 0; y < hPx; y++) {
    for (let x = 0; x < wPx; x++) gray[y * wPx + x] = rgba[((top + y) * canvas.width + left + x) * 4];
  }
  return {
    file: { kind: 'image', fixedUnits: true, rawPrims: [], layers: {}, ignored: {}, gray0: gray, wPx, hPx },
    widthMm: wPx / dotsPerMm,
  };
}

/** The font's name in words, for the parts list. */
export function fontName(fontId) {
  if (fontId.startsWith(COMPUTER_PREFIX)) return fontId.slice(COMPUTER_PREFIX.length);
  return [...BUILT_IN_FONTS, SINGLE_LINE_FONT].find((font) => font.id === fontId)?.name || fontId;
}

/**
 * The one picked text part, or null. The text settings only show when exactly one text part is
 * picked, which may be along with other parts (a name grouped with its tag).
 */
export function pickedTextPart() {
  const picked = selectedEntries().filter((entry) => entry.text);
  return picked.length === 1 ? picked[0] : null;
}

// The font menu: built-in fonts first, then fonts found on this computer. Filled in the first
// time it is needed, since looking for fonts takes a moment.
function fillFontMenu() {
  const menu = byId('textFont');
  if (menu.options.length) return;
  for (const font of [...BUILT_IN_FONTS, SINGLE_LINE_FONT]) {
    menu.append(createElement('option', { value: font.id }, font.name));
  }
  const found = fontsOnThisComputer();
  if (found.length) {
    const label = canReadComputerFonts() ? 'On this computer' : 'On this computer (raster engrave only)';
    const group = createElement('optgroup', { label });
    for (const name of found) group.append(createElement('option', { value: COMPUTER_PREFIX + name }, name));
    menu.append(group);
  }
}

/** Shows the text settings when one text part is picked. Called from selection-card.js. */
export function showTextSettings() {
  const entry = pickedTextPart();
  byId('textBox').hidden = !entry;
  if (!entry) return;
  fillFontMenu();
  const { words, font, capHeightMm } = entry.text;
  if (document.activeElement !== byId('textWords')) byId('textWords').value = words;
  byId('textFont').value = font;
  if (document.activeElement !== byId('textHeight')) {
    byId('textHeight').value = +(capHeightMm / MM_PER_INCH).toFixed(3);
  }
  const builtIn = [...BUILT_IN_FONTS, SINGLE_LINE_FONT].find((known) => known.id === font);
  byId('textNote').textContent = font.startsWith(COMPUTER_PREFIX)
    ? computerFontNote(font)
    : (builtIn && builtIn.note) || '';
}

// The note under the menu for a font on this computer.
function computerFontNote(fontId) {
  if (letterKind(fontId) === 'outline') {
    return 'Letter shapes from this computer: they can be engraved, vector engraved, or cut. If the letters touch, engrave them rather than cut them.';
  }
  if (canReadComputerFonts()) {
    return 'Chrome could not get this font’s letter shapes (or seeing fonts was not allowed), so it can only be raster engraved. For cutting or vector engraving, pick a font from the top of the list.';
  }
  return 'In this browser, fonts on this computer can only be raster engraved. Chrome can cut and vector engrave them. Or pick a font from the top of the list.';
}

/** Connects "Add text" and the text settings. Called once when the page starts. */
export function setupTextControls() {
  byId('addText').onclick = addText;
  const change = (changes, finished) => {
    const entry = pickedTextPart();
    if (entry) updateText(entry, changes, finished);
  };
  // Letters update while typing; leaving the box saves one undo step.
  byId('textWords').oninput = () => change({ words: byId('textWords').value }, false);
  byId('textWords').onchange = () => markChanged();
  byId('textFont').onchange = async () => {
    const font = byId('textFont').value;
    // In Chrome, get the letter shapes of a font on this computer first (Chrome may ask to allow it).
    if (font.startsWith(COMPUTER_PREFIX)) {
      const name = font.slice(COMPUTER_PREFIX.length);
      if (canReadComputerFonts() && !computerFontTried(name)) {
        byId('textNote').textContent = 'Getting the letter shapes from this computer…';
      }
      await readComputerFont(name);
    }
    change({ font });
  };
  byId('textHeight').onchange = () => {
    const inches = parseFloat(byId('textHeight').value);
    if (inches > 0) change({ capHeightMm: inches * MM_PER_INCH });
    else showTextSettings(); // not a size: show the current one again
  };
}
