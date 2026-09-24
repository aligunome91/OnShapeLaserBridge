import test from 'node:test';
import assert from 'node:assert/strict';
import { readDxf } from '../src/read/read-file.js';
import { processPart } from '../src/shapes/process-part.js';
import { buildJob, DEFAULT_PROFILE } from '../src/write/build-job.js';
import { findNesting } from '../src/write/nesting.js';

// A part from DXF entities: squares [left, bottom, size] and circles [x, y, radius], in mm.
function part({ squares = [], circles = [] }) {
  const body = [];
  const line = (x1, y1, x2, y2) => body.push('0', 'LINE', '8', '0', '10', x1, '20', y1, '11', x2, '21', y2);
  for (const [x, y, size] of squares) {
    line(x, y, x + size, y);
    line(x + size, y, x + size, y + size);
    line(x + size, y + size, x, y + size);
    line(x, y + size, x, y);
  }
  for (const [x, y, r] of circles) body.push('0', 'CIRCLE', '8', '0', '10', x, '20', y, '40', r);
  const dxf = ['0', 'SECTION', '2', 'ENTITIES', ...body, '0', 'ENDSEC', '0', 'EOF'].join('\n');
  const file = readDxf(dxf, { defaultUnit: 'mm' });
  return { ...processPart(file, {}), file };
}

// Width of each cut outline, in cut order. Curves are traced with short straight lines for
// compensation, so widths are checked to 0.001 mm.
const widths = (objects) =>
  objects.map((o) => {
    const xs = [o.subs[0].start[0], ...o.subs[0].segs.map((s) => s.p[0])];
    return Math.max(...xs) - Math.min(...xs);
  });
const close = (actual, expected) =>
  actual.forEach((value, i) =>
    assert.ok(Math.abs(value - expected[i]) < 0.001, `${value} should be ${expected[i]}`),
  );

const kerf = { ...DEFAULT_PROFILE, kerfMm: 0.2 };

test('kerf: the outside of a piece grows by the kerf, and holes shrink by it', () => {
  const plate = part({
    squares: [
      [0, 0, 100],
      [30, 30, 40],
    ],
    circles: [[15, 15, 5]],
  });
  const placed = [{ part: plate, pos: [10, 10], rot: 0 }];
  close(
    widths(buildJob(placed)).sort((a, b) => a - b),
    [10, 40, 100],
  );
  close(
    widths(buildJob(placed, kerf)).sort((a, b) => a - b),
    [9.8, 39.8, 100.2],
  );
});

test('kerf: a round hole stays round, within 0.01 mm', () => {
  const plate = part({ squares: [[0, 0, 40]], circles: [[20, 20, 5]] });
  const [hole] = buildJob([{ part: plate, pos: [0, 0], rot: 33 }], kerf); // holes are cut first
  const center = [(hole.subs[0].start[0] + hole.subs[0].segs[0].p[0]) / 2, 0];
  const points = [hole.subs[0].start, ...hole.subs[0].segs.map((s) => s.p)];
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  center[0] = (Math.max(...xs) + Math.min(...xs)) / 2;
  center[1] = (Math.max(...ys) + Math.min(...ys)) / 2;
  for (const p of points) assert.ok(Math.abs(Math.hypot(p[0] - center[0], p[1] - center[1]) - 4.9) < 0.01);
});

test('kerf: a part nested in a hole of another is a piece, so it grows', () => {
  const plate = part({
    squares: [
      [0, 0, 100],
      [30, 30, 40],
    ],
  });
  const small = part({ squares: [[0, 0, 10]] });
  const placed = [
    { part: plate, pos: [0, 0], rot: 0 },
    { part: small, pos: [45, 45], rot: 0 },
  ];
  const nesting = findNesting(placed);
  const job = buildJob(
    placed.map((item, i) => ({ ...item, nestDepth: nesting[i].depth })),
    kerf,
  );
  close(widths(job), [10.2, 39.8, 100.2]); // small part first, then the hole, then the plate
});

test('kerf: engraving and vector engraving are left alone', () => {
  const plate = part({ squares: [[0, 0, 50]], circles: [[25, 25, 10]] });
  const file = plate.file;
  const placed = (p) => [{ part: p, pos: [0, 0], rot: 0 }];
  // The circle (entity e4) raster engraved with a vector engraved edge.
  const engraved = processPart(file, { ops: { e4: 'engrave+score' } });
  const notCut = (objects) => objects.filter((o) => o.op !== 'cut');
  assert.deepEqual(notCut(buildJob(placed(engraved), kerf)), notCut(buildJob(placed(engraved))));
});
