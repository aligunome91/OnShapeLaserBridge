import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';
import { run, size } from './helpers.js';
import { readVectorFile } from '../src/read/read-file.js';
import { processPart, opsFromColors } from '../src/shapes/process-part.js';
import { buildJob } from '../src/write/build-job.js';
import { writePdf } from '../src/write/write-pdf.js';
import { writeSvg } from '../src/write/write-svg.js';

const page = { widthMm: 609.6, heightMm: 304.8 };
const near = (a, b, tol = 0.01) => assert.ok(Math.abs(a - b) <= tol, `${a} is not within ${tol} of ${b}`);
const enc = (s) => new TextEncoder().encode(s).buffer;
async function load(name, data) {
  const file = await readVectorFile(name, data);
  const first = processPart(file);
  return { file, part: processPart(file, { ops: opsFromColors(file, first) }) };
}
const ops = (part) => part.paths.map((p) => `${p.depth}:${p.op}`).sort();

test('svg: shapes, units, transforms, and colors', async () => {
  const svg = `<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" width="4in" height="2in" viewBox="0 0 400 200">
    <style>.cls-1{fill:none;stroke:#ff0000;} .cls-2 { fill:none; stroke:blue }</style>
    <rect class="cls-1" x="0" y="0" width="400" height="200" rx="20"/>
    <g transform="translate(100 100) rotate(45)"><circle class="cls-1" cx="0" cy="0" r="25"/></g>
    <path d="M250,50 h80 v80 h-80 z M270,70 v40 h40 v-40 z" style="fill:#000;stroke:none"/>
    <polyline class="cls-2" points="20,180 60,150 100,180"/>
    <text x="5" y="5">hello</text>
  </svg>`;
  const { file, part } = await load('art.svg', enc(svg));
  near(size(part)[0], 101.6);
  near(size(part)[1], 50.8); // 4 x 2 in
  assert.deepEqual(ops(part), ['0:cut', '1:cut', '1:engrave', '1:score', '2:hole']);
  assert.equal(part.paths.filter((p) => !p.closed).length, 1);
  near(size({ bbox: part.paths.find((p) => p.op === 'engrave').bbox })[0], 80 * 0.254);
  assert.equal(file.ignored.text, 1);
  // Y is flipped on the way in, so the polyline (near the bottom in SVG) is near the bottom of the part
  const line = part.paths.find((p) => p.op === 'score');
  assert.ok(line.bbox[3] < (part.bbox[1] + part.bbox[3]) / 2);
});

test('svg: path arcs, relative commands, smooth curves, and <use>', async () => {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="100mm" height="100mm" viewBox="0 0 100 100">
    <path id="pill" fill="none" stroke="red" d="M20 10 h20 a10 10 0 0 1 0 20 h-20 a10,10 0 0 1 0,-20 z"/>
    <use xlink:href="#pill" y="40"/>
    <path fill="none" stroke="red" d="M10 90 C 20 70, 30 70, 40 90 S 60 110, 70 90 Q 80 70 90 90 T 95 95"/>
  </svg>`;
  const { part } = await load('pill.svg', enc(svg));
  const closed = part.paths.filter((p) => p.closed);
  assert.equal(closed.length, 2);
  for (const p of closed) {
    near(p.bbox[2] - p.bbox[0], 40);
    near(p.bbox[3] - p.bbox[1], 20);
  }
  near(Math.abs(closed[0].bbox[1] - closed[1].bbox[1]), 40);
  assert.equal(part.paths.filter((p) => !p.closed).length, 1);
});

test('svg and pdf round trip: what LaserBridge writes, it reads back the same', async () => {
  const src = run('pocket-sketch.dxf');
  const pocket = src.part.paths.find((p) => p.depth === 1);
  const part = processPart(src.file, {
    ops: Object.fromEntries(pocket.primIds.map((id) => [id, 'engrave+score'])),
  });
  const objects = buildJob([{ part, pos: [10, 10], rot: 0 }]);

  const raw = writePdf(objects, page);
  // the same PDF with its content stream compressed, the way most programs write them
  const text = Buffer.from(raw).toString('latin1');
  const body = text.slice(text.indexOf('stream\n') + 7, text.indexOf('endstream'));
  const packed = deflateSync(Buffer.from(body, 'latin1'));
  const zipped = Buffer.concat([
    Buffer.from(text.slice(0, text.indexOf('<< /Length')), 'latin1'),
    Buffer.from(`<< /Length ${packed.length} /Filter /FlateDecode >>\nstream\n`, 'latin1'),
    packed,
    Buffer.from('\nendstream\nendobj\n%%EOF', 'latin1'),
  ]);

  for (const [name, data] of [
    ['job.svg', enc(writeSvg(objects, page))],
    ['job.pdf', raw.buffer],
    ['zipped.pdf', zipped.buffer.slice(zipped.byteOffset, zipped.byteOffset + zipped.length)],
  ]) {
    const back = (await load(name, data)).part;
    near(size(back)[0], 80, 0.02);
    near(size(back)[1], 80, 0.02);
    assert.deepEqual(ops(back), ['0:cut', '1:engrave+score', '2:hole'], name);
  }
});

test('images: placed upright at the right spot and size in both PDF and SVG, before any lines', async () => {
  const gray = new Uint8Array(4 * 2).fill(128);
  const imagePart = {
    image: { wPx: 4, hPx: 2, gray, url: 'data:image/png;base64,AAAA' },
    paths: [],
    prims: [],
    bbox: [0, 0, 50, 25],
  };
  const plate = run('plate-mm.dxf').part;
  const objects = buildJob([
    { part: plate, pos: [100, 10], rot: 0 },
    { part: imagePart, pos: [10, 20], rot: 0 },
  ]);
  assert.equal(objects[0].kind, 'image');
  const text = Buffer.from(writePdf(objects, page)).toString('latin1');
  assert.match(text, /\/XObject << \/Im0 6 0 R >>/);
  assert.match(
    text,
    /\/Subtype \/Image \/Width 4 \/Height 2 \/ColorSpace \/DeviceGray \/BitsPerComponent 8 \/Length 8 >>/,
  );
  const cm = /q ([-\d. ]+) cm \/Im0 Do Q/.exec(text)[1].split(' ').map(Number);
  const K = 72 / 25.4;
  near(cm[0], 50 * K, 0.001);
  near(cm[3], 25 * K, 0.001);
  near(cm[1], 0);
  near(cm[2], 0);
  near(cm[4], 10 * K, 0.001);
  near(cm[5], 864 - (20 + 25) * K, 0.001); // bottom-left corner of the image
  const svg = writeSvg(objects, page);
  assert.match(svg, /<image transform="matrix\(50 0 0 25 10 20\)" width="1" height="1"/);
  assert.ok(svg.indexOf('<image') < svg.indexOf('<path'));
  // turned a quarter: the box becomes 25 x 50 and the picture turns with it
  const turned = writeSvg(buildJob([{ part: imagePart, pos: [10, 20], rot: 90 }]), page);
  assert.match(turned, /<image transform="matrix\(0 50 -25 0 35 20\)"/);
});
