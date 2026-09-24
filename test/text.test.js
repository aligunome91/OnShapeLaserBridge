import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import opentype from 'opentype.js';
import { outlineTextPrims, singleLineTextPrims, textFile } from '../src/read/text.js';
import { opsFromColors, processPart } from '../src/shapes/process-part.js';

const font = (path) => {
  const bytes = readFileSync(new URL(`../node_modules/@fontsource/${path}`, import.meta.url));
  return opentype.parse(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
};
const roboto = font('roboto/files/roboto-latin-700-normal.woff');

// Works out a text part the way the page does: letters first, then the line type they came with.
function textPart(prims, op) {
  const file = textFile(prims, op);
  const first = processPart(file, {});
  return processPart(file, { ops: opsFromColors(file, first) });
}

test('text: capital letters are exactly the height asked for', () => {
  const part = processPart(textFile(outlineTextPrims(roboto, 'H', 12.7), null), {});
  assert.ok(Math.abs(part.bbox[3] - part.bbox[1] - 12.7) < 1e-9);
});

test('text: engraved letters are filled with their holes left clear, and every shape is closed', () => {
  const part = textPart(outlineTextPrims(roboto, 'Bob', 10), 'engrave');
  assert.deepEqual(
    part.paths.map((path) => path.op).sort(),
    ['engrave', 'engrave', 'engrave', 'hole', 'hole', 'hole', 'hole'], // B has two holes, o and b one each
  );
  assert.ok(part.paths.every((path) => path.closed));
  assert.equal(part.gaps.length, 0);
});

test('text: lines are centered on each other', () => {
  const part = processPart(textFile(outlineTextPrims(roboto, 'WIDE\nI', 10), null), {});
  const centerX = (path) => (path.bbox[0] + path.bbox[2]) / 2;
  const iLetter = part.paths.reduce((low, path) => (path.bbox[1] < low.bbox[1] ? path : low)); // lowest shape
  assert.ok(Math.abs(centerX(iLetter) - (part.bbox[0] + part.bbox[2]) / 2) < 0.5);
});

test('text: the single-line font is vector engraved, including closed letters like O', () => {
  const part = textPart(singleLineTextPrims('OK 8', 10), 'score');
  assert.ok(
    part.paths.some((path) => path.closed),
    'O and 8 are closed strokes',
  );
  assert.ok(part.paths.every((path) => path.op === 'score'));
  assert.ok(Math.abs(part.bbox[3] - part.bbox[1] - 10) < 1e-9);
});
