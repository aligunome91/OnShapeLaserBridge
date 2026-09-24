import test from 'node:test';
import assert from 'node:assert/strict';
import opentype from 'opentype.js';
import { readFontFile } from '../src/read/font-file.js';

// A tiny font file with two letters: a square "A" in the named font, and the empty glyph fonts
// must start with. `size` makes each font's A different, to tell them apart.
function fontFile(name, size) {
  const square = new opentype.Path();
  square.moveTo(100, 0);
  square.lineTo(100, size);
  square.lineTo(100 + size, size);
  square.lineTo(100 + size, 0);
  square.close();
  const glyphs = [
    new opentype.Glyph({ name: '.notdef', advanceWidth: 650, path: new opentype.Path() }),
    new opentype.Glyph({ name: 'A', unicode: 65, advanceWidth: 800, path: square }),
  ];
  return new opentype.Font({
    familyName: name,
    styleName: 'Regular',
    unitsPerEm: 1000,
    ascender: 800,
    descender: -200,
    glyphs,
  }).toArrayBuffer();
}

// Puts font files together into one collection (.ttc), the way many Mac fonts come.
function collection(files) {
  const headerLength = 12 + 4 * files.length;
  const starts = [];
  let size = headerLength;
  for (const file of files) {
    starts.push(size);
    size += Math.ceil(file.byteLength / 4) * 4;
  }
  const out = new Uint8Array(size);
  const view = new DataView(out.buffer);
  out.set([0x74, 0x74, 0x63, 0x66]); // 'ttcf'
  view.setUint32(4, 0x00010000);
  view.setUint32(8, files.length);
  files.forEach((file, i) => {
    view.setUint32(12 + 4 * i, starts[i]);
    out.set(new Uint8Array(file), starts[i]);
    // Where each table starts now counts from the start of the collection.
    const tableCount = view.getUint16(starts[i] + 4);
    for (let t = 0; t < tableCount; t++) {
      const at = starts[i] + 12 + 16 * t + 8;
      view.setUint32(at, view.getUint32(at) + starts[i]);
    }
  });
  return out.buffer;
}

const first = fontFile('First', 500);
const second = fontFile('Second', 700);
const nameOf = (font) => Object.values(font.names.postScriptName)[0];

test('font file: a plain font file is read', () => {
  const font = readFontFile(first);
  assert.ok(font);
  assert.ok(font.getPath('A', 0, 0, 72).commands.length > 3);
});

test('font file: the font asked for is taken out of a collection', () => {
  const both = collection([first, second]);
  const wanted = nameOf(opentype.parse(second));
  const font = readFontFile(both, wanted);
  assert.equal(nameOf(font), wanted);
  assert.deepEqual(
    font.getPath('A', 0, 0, 72).commands,
    opentype.parse(second).getPath('A', 0, 0, 72).commands,
  );
  // With no name (or a name not in it), the first font is used.
  assert.equal(nameOf(readFontFile(both, 'Nope')), nameOf(opentype.parse(first)));
});

test('font file: a file that is not a font gives null instead of an error', () => {
  assert.equal(readFontFile(new TextEncoder().encode('not a font at all').buffer), null);
});
