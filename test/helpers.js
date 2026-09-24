import { readFileSync } from 'node:fs';
import { readDxf } from '../src/read/read-file.js';
import { processPart } from '../src/shapes/process-part.js';

export const load = (name, opts) =>
  readDxf(readFileSync(new URL(`../test-files/${name}`, import.meta.url), 'utf8'), opts);
export const run = (name, opts) => {
  const file = load(name);
  return { file, part: processPart(file, opts) };
};
export const size = (part) => [part.bbox[2] - part.bbox[0], part.bbox[3] - part.bbox[1]];

// Tokenise a PDF content stream into [operands..., operator] records.
export function pdfOps(bytes) {
  const text = Buffer.from(bytes).toString('latin1');
  const body = text.slice(text.indexOf('stream\n') + 7, text.indexOf('endstream'));
  return body
    .trim()
    .split('\n')
    .map((line) => {
      const t = line.split(' ');
      return { op: t[t.length - 1], args: t.slice(0, -1).map(Number) };
    });
}
export const pdfText = (bytes) => Buffer.from(bytes).toString('latin1');
