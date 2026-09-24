import test from 'node:test';
import assert from 'node:assert/strict';
import { TAU, primSegs, pointOnSeg, distance } from '../src/shapes/geometry.js';
import { splineToSegs, evalSpline } from '../src/read/spline.js';
import { removeDuplicates } from '../src/shapes/remove-duplicates.js';
import { joinIntoPaths } from '../src/shapes/join-lines.js';
import { parseDxf } from '../src/read/dxf.js';

let n = 0;
const line = (a, b) => ({ kind: 'line', a, b, id: `t${n++}`, layer: '0' });
const rectLines = (x, y, w, h) => [
  line([x, y], [x + w, y]),
  line([x + w, y], [x + w, y + h]),
  line([x + w, y + h], [x, y + h]),
  line([x, y + h], [x, y]),
];

test('arc to Bezier error stays under 0.005 mm even at 300 mm radius', () => {
  for (const r of [1, 25, 300]) {
    const segs = primSegs({ kind: 'arc', c: [10, 20], r, a0: 0.3, sweep: 4.1 });
    let worst = 0;
    for (const s of segs)
      for (let t = 0; t <= 1; t += 0.05)
        worst = Math.max(worst, Math.abs(distance(pointOnSeg(s, t), [10, 20]) - r));
    assert.ok(worst < 0.005, `r=${r} error ${worst}`);
  }
});

test('cubic and quadratic splines convert to Beziers exactly', () => {
  const cases = [
    {
      degree: 3,
      knots: [0, 0, 0, 0, 1, 2, 2.5, 4, 4, 4, 4],
      ctrl: [
        [0, 0],
        [5, 9],
        [11, -3],
        [18, 4],
        [22, 12],
        [30, 0],
        [35, 5],
      ],
    },
    {
      degree: 2,
      knots: [0, 0, 0, 1, 1, 1],
      ctrl: [
        [0, 0],
        [5, 9],
        [11, -3],
      ],
    },
  ];
  for (const c of cases) {
    const { segs, exact } = splineToSegs({ ...c, weights: [], fit: [] });
    assert.equal(exact, true);
    const spans = [...new Set(c.knots)].length - 1;
    assert.equal(segs.length, spans);
    const us = [...new Set(c.knots)];
    segs.forEach((s, i) => {
      for (const t of [0, 0.31, 0.5, 0.77, 1]) {
        const u = us[i] + (us[i + 1] - us[i]) * t;
        assert.ok(
          distance(
            pointOnSeg(s, t),
            evalSpline(c.ctrl, c.knots, c.degree, Math.min(u, us[us.length - 1] - 1e-12)),
          ) < 1e-7,
        );
      }
    });
  }
});

test('duplicates: identical, reversed, contained and partly overlapping lines collapse to one', () => {
  const prims = [
    line([0, 0], [10, 0]),
    line([10, 0], [0, 0]),
    line([2, 0], [5, 0]),
    line([8, 0], [15, 0]),
    line([0, 5], [10, 5]),
  ];
  const r = removeDuplicates(prims, 0.01);
  assert.equal(r.removed, 3);
  assert.equal(r.prims.length, 2);
  const merged = r.prims.find((p) => p.a[1] === 0);
  assert.equal(Math.min(merged.a[0], merged.b[0]), 0);
  assert.equal(Math.max(merged.a[0], merged.b[0]), 15);
});

test('duplicates: lines that only touch end to end are left alone', () => {
  assert.equal(removeDuplicates([line([0, 0], [10, 0]), line([10, 0], [20, 0])], 0.01).removed, 0);
});

test('duplicates: an arc lying on a circle is removed, overlapping arcs merge', () => {
  const circle = { kind: 'arc', c: [0, 0], r: 5, a0: 0, sweep: TAU, id: 'c', layer: '0' };
  const arc = (a0, sweep, id) => ({ kind: 'arc', c: [0, 0], r: 5, a0, sweep, id, layer: '0' });
  assert.equal(removeDuplicates([circle, arc(1, 1, 'a')], 0.01).prims.length, 1);
  const m = removeDuplicates([arc(6, 1, 'a'), arc(0.5, 1, 'b')], 0.01); // 6..7 wraps past TAU and overlaps 0.5..1.5
  assert.equal(m.prims.length, 1);
  assert.ok(Math.abs(m.prims[0].sweep - (1.5 + TAU - 6)) < 1e-9);
});

test('join: a 0.2 mm gap is flagged, and closing it closes the path', () => {
  const r = rectLines(0, 0, 40, 20);
  r[3] = line([0, 20], [0, 0.2]);
  const open = joinIntoPaths(r, 0.01);
  assert.equal(open.paths.length, 1);
  assert.equal(open.paths[0].closed, false);
  assert.equal(open.gaps.length, 1);
  assert.ok(Math.abs(open.gaps[0].dist - 0.2) < 1e-9);
  const fixed = joinIntoPaths(r, 0.01, [open.gaps[0].ends]);
  assert.equal(fixed.paths[0].closed, true);
  assert.equal(fixed.gaps.length, 0);
  assert.equal(fixed.paths[0].sub.bridges, 1);
});

test('join: a 5 mm gap is not flagged, a short tick is not a gap against itself', () => {
  const r = rectLines(0, 0, 40, 20);
  r[3] = line([0, 20], [0, 5]);
  assert.equal(joinIntoPaths(r, 0.01).gaps.length, 0);
  assert.equal(joinIntoPaths([line([0, 0], [1.5, 0])], 0.01).gaps.length, 0);
});

test('join: widening the tolerance bridges a gap without moving geometry', () => {
  const r = rectLines(0, 0, 40, 20);
  r[3] = line([0, 20], [0, 0.2]);
  const res = joinIntoPaths(r, 0.5);
  assert.equal(res.paths[0].closed, true);
  assert.equal(res.paths[0].sub.bridges, 1);
  const pts = [res.paths[0].sub.start, ...res.paths[0].sub.segs.map((s) => s.p)];
  assert.ok(
    pts.some((p) => p[0] === 0 && p[1] === 0.2),
    'original endpoint is still there',
  );
});

test('join: a score line touching a corner leaves the rectangle closed', () => {
  const r = [...rectLines(0, 0, 40, 20), line([40, 20], [55, 30])];
  const res = joinIntoPaths(r, 0.01);
  assert.equal(res.junctions.length, 0);
  assert.deepEqual(res.paths.map((p) => p.closed).sort(), [false, true]);
  assert.equal(res.paths.find((p) => p.closed).items.length, 4);
});

test('join: an entity shorter than the tolerance is kept, not collapsed', () => {
  const prims = [line([0, 0], [10, 0]), line([10, 0], [10.3, 0]), line([10.3, 0], [20, 0])];
  const res = joinIntoPaths(prims, 0.5);
  assert.equal(res.paths.length, 1);
  assert.equal(res.paths[0].items.length, 3);
});

test('dxf: LWPOLYLINE bulges, mirrored-extrusion arcs, and INSERT blocks', () => {
  const dxf = (body) => ['0', 'SECTION', '2', 'ENTITIES', ...body, '0', 'ENDSEC', '0', 'EOF'].join('\n');
  // Semicircle from (0,0) to (10,0) with bulge 1 (counter-clockwise, so it dips below the axis)
  const poly = parseDxf(
    dxf([
      '0',
      'LWPOLYLINE',
      '8',
      'VISIBLE',
      '90',
      '2',
      '70',
      '0',
      '10',
      '0',
      '20',
      '0',
      '42',
      '1',
      '10',
      '10',
      '20',
      '0',
    ]),
  ).prims;
  assert.equal(poly.length, 1);
  assert.ok(distance(poly[0].c, [5, 0]) < 1e-9 && Math.abs(poly[0].r - 5) < 1e-9);
  const mid = pointOnSeg(primSegs(poly[0])[0], 1);
  assert.ok(mid[1] < 0);

  // Arc 0..90 degrees at (3,0) r 1 with extrusion -Z: center lands at x = -3, arc in the upper-left quadrant
  const arc = parseDxf(
    dxf(['0', 'ARC', '8', 'VISIBLE', '10', '3', '20', '0', '40', '1', '50', '0', '51', '90', '230', '-1']),
  ).prims[0];
  assert.ok(distance(arc.c, [-3, 0]) < 1e-9);
  const s = primSegs(arc)[0];
  assert.ok(distance(s[0], [-3, 1]) < 1e-9 && distance(s[3], [-4, 0]) < 1e-9);

  const blocks = [
    '0',
    'SECTION',
    '2',
    'BLOCKS',
    '0',
    'BLOCK',
    '2',
    'B1',
    '10',
    '0',
    '20',
    '0',
    '0',
    'LINE',
    '8',
    '0',
    '10',
    '0',
    '20',
    '0',
    '11',
    '1',
    '21',
    '0',
    '0',
    'ENDBLK',
    '0',
    'ENDSEC',
  ];
  const ins = parseDxf(
    [
      ...blocks,
      '0',
      'SECTION',
      '2',
      'ENTITIES',
      '0',
      'INSERT',
      '8',
      'VISIBLE',
      '2',
      'B1',
      '10',
      '5',
      '20',
      '5',
      '41',
      '2',
      '42',
      '2',
      '50',
      '90',
      '0',
      'ENDSEC',
      '0',
      'EOF',
    ].join('\n'),
  ).prims;
  assert.equal(ins.length, 1);
  assert.equal(ins[0].layer, 'VISIBLE');
  assert.ok(distance(ins[0].a, [5, 5]) < 1e-9 && distance(ins[0].b, [5, 7]) < 1e-9);
});

test('join: gaps are only flagged under half a millimeter', () => {
  const make = (gap) => {
    const r = rectLines(0, 0, 40, 20);
    r[3] = line([0, 20], [0, gap]);
    return joinIntoPaths(r, 0.01);
  };
  assert.equal(make(0.4).gaps.length, 1);
  assert.equal(make(0.8).gaps.length, 0);
});
