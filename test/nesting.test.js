import test from 'node:test';
import assert from 'node:assert/strict';
import { readDxf } from '../src/read/read-file.js';
import { processPart } from '../src/shapes/process-part.js';
import { buildJob } from '../src/write/build-job.js';
import { findNesting } from '../src/write/nesting.js';

// A part made of squares, each [left, bottom, size] in mm.
function squares(...list) {
  const body = [];
  const line = (x1, y1, x2, y2) => body.push('0', 'LINE', '8', '0', '10', x1, '20', y1, '11', x2, '21', y2);
  for (const [x, y, size] of list) {
    line(x, y, x + size, y);
    line(x + size, y, x + size, y + size);
    line(x + size, y + size, x, y + size);
    line(x, y + size, x, y);
  }
  const dxf = ['0', 'SECTION', '2', 'ENTITIES', ...body, '0', 'ENDSEC', '0', 'EOF'].join('\n');
  return processPart(readDxf(dxf, { defaultUnit: 'mm' }), {});
}

const plateWithHole = squares([0, 0, 100], [30, 30, 40]); // a 100 mm plate with a 40 mm hole in the middle
const small = squares([0, 0, 10]);

test('nesting: a part in the hole of another is nested, and is cut before the hole', () => {
  const placed = [
    { part: plateWithHole, pos: [10, 10], rot: 0 },
    { part: small, pos: [55, 55], rot: 0 }, // in the middle of the hole
  ];
  const nesting = findNesting(placed);
  assert.deepEqual(nesting[0], { inside: -1, depth: 0 });
  assert.equal(nesting[1].inside, 0);
  assert.equal(nesting[1].depth, 2, 'deeper than the hole (depth 1)');

  // In cut order: the small part, then the hole, then the plate's outline.
  const cutSizes = (objects) =>
    objects.map((o) => {
      const xs = [o.subs[0].start[0], ...o.subs[0].segs.map((s) => s.p[0])];
      return Math.round(Math.max(...xs) - Math.min(...xs));
    });
  const nested = placed.map((item, i) => ({ ...item, nestDepth: nesting[i].depth }));
  assert.deepEqual(cutSizes(buildJob(nested)), [10, 40, 100]);
  // Without nesting, the hole would come first and the small part could drop with it.
  assert.deepEqual(cutSizes(buildJob(placed)), [40, 10, 100]);
});

test('nesting: a part on the solid plate counts one level in; one crossing a line is not nested', () => {
  const onPlate = findNesting([
    { part: plateWithHole, pos: [0, 0], rot: 0 },
    { part: small, pos: [5, 5], rot: 0 },
  ]);
  assert.deepEqual(onPlate[1], { inside: 0, depth: 1 });

  const crossing = findNesting([
    { part: plateWithHole, pos: [0, 0], rot: 0 },
    { part: small, pos: [25, 45], rot: 0 }, // straddles the hole's left edge at x = 30
  ]);
  assert.equal(crossing[1].inside, -1);

  const touching = findNesting([
    { part: plateWithHole, pos: [0, 0], rot: 0 },
    { part: small, pos: [30, 45], rot: 0 }, // its left edge lies on the hole's edge
  ]);
  assert.equal(touching[1].inside, -1, 'touching lines are not safely nested');
});

test('nesting: parts side by side are not nested', () => {
  const side = findNesting([
    { part: small, pos: [0, 0], rot: 0 },
    { part: small, pos: [20, 0], rot: 0 },
  ]);
  assert.deepEqual(side, [
    { inside: -1, depth: 0 },
    { inside: -1, depth: 0 },
  ]);
});
