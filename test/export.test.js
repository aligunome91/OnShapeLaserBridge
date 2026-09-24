import test from 'node:test';
import assert from 'node:assert/strict';
import { run, load, pdfOps, pdfText } from './helpers.js';
import { readDxf } from '../src/read/read-file.js';
import { readFileSync } from 'node:fs';
import { processPart } from '../src/shapes/process-part.js';
import {
  buildJob as build,
  partTransform,
  placedSize,
  stackedLines,
  DEFAULT_PROFILE,
} from '../src/write/build-job.js';
const buildJob = (part) => ({ objects: build([{ part, pos: [3, 3], rot: 0 }]) });
import { writePdf } from '../src/write/write-pdf.js';
import { writeSvg } from '../src/write/write-svg.js';
import { testCardObjects, CARD, FIT } from '../src/write/test-card.js';

const K = 72 / 25.4;
const page = { widthMm: DEFAULT_PROFILE.bed.w, heightMm: DEFAULT_PROFILE.bed.h };

// Split the content stream into painted objects: { paint, color, width, pts }
function painted(bytes) {
  const out = [];
  let stroke = null,
    fill = null,
    width = null,
    pts = [];
  for (const { op, args } of pdfOps(bytes)) {
    if (op === 'RG') stroke = args;
    else if (op === 'rg') fill = args;
    else if (op === 'w') width = args[0];
    else if (op === 'm' || op === 'l') pts.push(args);
    else if (op === 'c') pts.push(args.slice(4));
    else if (op === 'S' || op === 'f*') {
      out.push({ paint: op, color: op === 'S' ? stroke : fill, width, pts });
      pts = [];
    } else if (op === 'Q')
      continue; // a placed picture: q ... cm /Im0 Do Q
    else assert.equal(op, 'h', `unexpected operator ${op}`);
  }
  return out;
}

test('pdf: page is exactly the bed, and only path operators are used', () => {
  const job = buildJob(run('plate-mm.dxf').part);
  const bytes = writePdf(job.objects, page);
  assert.match(pdfText(bytes), /\/MediaBox \[0 0 1728 864\]/);
  assert.doesNotMatch(pdfText(bytes), /\/Font|\/XObject|\/ExtGState|\/ICCBased|BT\b/);
  const objs = painted(bytes);
  assert.equal(objs.length, 3);
  for (const o of objs) {
    assert.equal(o.paint, 'S');
    assert.deepEqual(o.color, [1, 0, 0]);
    assert.equal(o.width, 0.072); // 0.001 in
  }
});

test('pdf: dimensions are true, holes are cut before the outline, part sits at the margin from top-left', () => {
  const objs = painted(writePdf(buildJob(run('plate-inch.dxf').part).objects, page));
  const ext = (o) => {
    const xs = o.pts.map((p) => p[0]),
      ys = o.pts.map((p) => p[1]);
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  };
  const outer = ext(objs[2]);
  assert.ok(Math.abs((outer[2] - outer[0]) / K - 100) < 0.01);
  assert.ok(Math.abs((outer[3] - outer[1]) / K - 60) < 0.01);
  assert.ok(Math.abs(outer[0] / K - 3) < 0.01, 'left margin');
  assert.ok(Math.abs((864 - outer[3]) / K - 3) < 0.01, 'top margin');
  for (const hole of [ext(objs[0]), ext(objs[1])]) assert.ok(Math.abs((hole[2] - hole[0]) / K - 10) < 0.01);
  assert.ok(ext(objs[0])[0] < ext(objs[1])[0], 'nearest hole to the top-left goes first');
});

test('orientation: the L part is not mirrored or rotated in PDF or SVG', () => {
  // In Onshape (Y up) the hole is at the bottom right of the L.
  const job = buildJob(run('asym-top.dxf').part);
  const objs = painted(writePdf(job.objects, page));
  const hole = objs[0].pts[0],
    xs = objs[1].pts.map((p) => p[0]),
    ys = objs[1].pts.map((p) => p[1]);
  assert.ok(hole[0] > (Math.min(...xs) + Math.max(...xs)) / 2, 'hole is on the right');
  assert.ok(hole[1] < (Math.min(...ys) + Math.max(...ys)) / 2, 'hole is at the bottom (PDF Y points up)');

  const svg = writeSvg(job.objects, page);
  const first = svg.match(/<path d="M([\d.]+),([\d.]+)/);
  assert.ok(parseFloat(first[1]) > 3 + 40, 'hole is on the right');
  assert.ok(parseFloat(first[2]) > 3 + 25, 'hole is at the bottom (SVG Y points down)');
});

test('svg: true-scale mm page, hairline strokes, exact colors', () => {
  const svg = writeSvg(buildJob(run('curvy.dxf').part).objects, page);
  assert.match(svg, /width="609.6mm" height="304.8mm" viewBox="0 0 609.6 304.8"/);
  assert.equal((svg.match(/<path /g) || []).length, 2);
  assert.equal((svg.match(/fill="none" stroke="#ff0000" stroke-width="0.0254"/g) || []).length, 2);
  assert.match(svg, / C/); // curves stay curves
});

test('test card: rasters first, then scores, then cuts with the card outline last; sizes are exact', () => {
  const objects = testCardObjects();
  assert.equal(objects[0].kind, 'image');
  const objs = painted(writePdf(objects, page));
  const kinds = objs.map((o) => o.paint).join('');
  assert.match(kinds, /^(f\*)+S+$/);
  const grays = objs.filter((o) => o.paint === 'f*').map((o) => o.color);
  assert.ok(
    grays.every((c) => c[0] === c[1] && c[1] === c[2]),
    'fills are neutral gray',
  );
  assert.deepEqual(
    [...new Set(grays.map((c) => Math.round((1 - c[0]) * 100)))].sort((a, b) => a - b),
    [10, 20, 30, 40, 50, 60, 70, 80, 90, 100],
  );

  const colors = objs.filter((o) => o.paint === 'S').map((o) => o.color.join());
  assert.ok(colors.lastIndexOf('0,0,1') < colors.indexOf('1,0,0'), 'all blue before any red');
  const widths = new Set(objs.filter((o) => o.color.join() === '0,0,1').map((o) => o.width));
  assert.ok(widths.has(0) && widths.has(0.072) && widths.has(0.252));

  const span = (o, k) => (Math.max(...o.pts.map((p) => p[k])) - Math.min(...o.pts.map((p) => p[k]))) / K;
  const reds = objs.filter((o) => o.color.join() === '1,0,0');
  const inch = reds.find((o) => Math.abs(span(o, 0) - 25.4) < 1e-3 && Math.abs(span(o, 1) - 25.4) < 1e-3);
  assert.ok(inch, 'a true 1 in square');
  // nested squares: A is written inner-first, B outer-first
  assert.deepEqual(
    reds
      .filter(
        (o) => [7, 14].includes(Math.round(span(o, 0))) && Math.round(span(o, 1)) === Math.round(span(o, 0)),
      )
      .map((o) => Math.round(span(o, 0))),
    [7, 14, 14, 7],
  );
  const card = reds[reds.length - 1];
  assert.ok(
    Math.abs(span(card, 0) - CARD.w) < 1e-3 && Math.abs(span(card, 1) - CARD.h) < 1e-3,
    'card outline is last and 6 x 4 in',
  );
  // slot widths step down by 0.004 in from the key width
  const xs = card.pts.map((p) => p[0] / K),
    slots = [];
  for (let i = 1; i + 3 < xs.length; i += 4) slots.push(xs[i + 2] - xs[i]);
  slots
    .slice(0, FIT.count)
    .forEach((w, i) => assert.ok(Math.abs(w - (FIT.key - i * FIT.step)) < 1e-3, `slot ${i}: ${w}`));
  // the inch ruler baseline is exactly 5 in
  assert.ok(
    objs.some((o) => o.pts.length === 2 && o.pts[0][1] === o.pts[1][1] && Math.abs(span(o, 0) - 127) < 1e-3),
  );
});

test('speed: 5,000 entities import and join well inside the budget', () => {
  const file = load('grid.dxf');
  const big = { ...file, rawPrims: [] };
  for (let k = 0; big.rawPrims.length < 5000; k++) {
    const dx = (k % 5) * 7,
      dy = Math.floor(k / 5) * 5; // inches
    for (const p of file.rawPrims) {
      const q = structuredClone(p);
      q.id = `${p.id}_${k}`;
      if (q.kind === 'line') {
        q.a = [q.a[0] + dx, q.a[1] + dy];
        q.b = [q.b[0] + dx, q.b[1] + dy];
      } else q.c = [q.c[0] + dx, q.c[1] + dy];
      big.rawPrims.push(q);
    }
  }
  const t0 = performance.now();
  const part = processPart(big);
  const ms = performance.now() - t0;
  assert.ok(part.paths.every((p) => p.closed));
  assert.ok(ms < 500, `took ${ms.toFixed(0)} ms on this machine (budget is 2 s on a Chromebook)`);
  console.log(`      ${big.rawPrims.length} entities -> ${part.paths.length} paths in ${ms.toFixed(0)} ms`);
});

test('choices: engrave survives re-joining, the inside of an engraved shape is left clear, not cut', () => {
  const file = load('pocket-sketch.dxf'); // plate > pocket > hole
  const first = processPart(file);
  const pocket = first.paths.find((p) => p.depth === 1);
  const ops = Object.fromEntries(pocket.primIds.map((id) => [id, 'engrave']));
  for (const tol of [0.01, 0.05]) {
    const part = processPart(file, { tol, ops });
    assert.deepEqual(part.paths.map((p) => [p.depth, p.op]).sort(), [
      [0, 'cut'],
      [1, 'engrave'],
      [2, 'hole'],
    ]);
    const objs = painted(writePdf(build([{ part, pos: [3, 3], rot: 0 }]), page));
    assert.deepEqual(
      objs.map((o) => o.paint),
      ['f*', 'S'],
    ); // fill first, then the plate outline; the hole edge is not drawn
    assert.deepEqual(objs[0].color, [0, 0, 0]);
    assert.ok(objs[0].pts.length > 8, 'fill carries the pocket and the hole as one even-odd object');
  }
  // If the student says the hole really is a hole, it is cut, and before the outline.
  const hole = first.paths.find((p) => p.depth === 2);
  const part = processPart(file, {
    ops: { ...ops, ...Object.fromEntries(hole.primIds.map((id) => [id, 'cut'])) },
  });
  assert.deepEqual(
    painted(writePdf(build([{ part, pos: [3, 3], rot: 0 }]), page)).map((o) => o.paint),
    ['f*', 'S', 'S'],
  );
});

test('placing: quarter-turns keep the part inside its box at the chosen position', () => {
  const part = run('asym-top.dxf').part; // 80 x 50 mm
  for (let q = 0; q < 4; q++) {
    const rot = q * 90;
    const [w, h] = placedSize(part, rot);
    assert.deepEqual([Math.round(w), Math.round(h)], q % 2 ? [50, 80] : [80, 50]);
    const objs = painted(writePdf(build([{ part, pos: [100, 40], rot }]), page));
    const xs = objs.flatMap((o) => o.pts.map((p) => p[0] / K)),
      ys = objs.flatMap((o) => o.pts.map((p) => (864 - p[1]) / K));
    assert.ok(Math.abs(Math.min(...xs) - 100) < 0.01 && Math.abs(Math.min(...ys) - 40) < 0.01, `rot ${rot}`);
    assert.ok(
      Math.abs(Math.max(...xs) - 100 - w) < 0.01 && Math.abs(Math.max(...ys) - 40 - h) < 0.01,
      `rot ${rot}`,
    );
  }
  // A quarter-turn is a rotation, not a mirror: determinant of the linear part stays -1 (the single Y flip).
  for (const rot of [0, 90, 180, 270, 33]) {
    const T = partTransform(part, [0, 0], rot);
    assert.equal(Math.round(T[0] * T[3] - T[1] * T[2]), -1);
  }
});

test('two parts: all holes are cut before any outline', () => {
  const a = run('plate-mm.dxf').part,
    b = run('asym-top.dxf').part;
  const objs = build([
    { part: a, pos: [3, 3], rot: 0 },
    { part: b, pos: [120, 3], rot: 0 },
  ]);
  assert.equal(objs.length, 5);
  const sizes = painted(writePdf(objs, page)).map((o) =>
    Math.round((Math.max(...o.pts.map((p) => p[0])) - Math.min(...o.pts.map((p) => p[0]))) / K),
  );
  assert.deepEqual(sizes.slice(0, 3).sort(), [10, 10, 6].sort());
  assert.deepEqual(sizes.slice(3).sort(), [100, 80].sort());
});

test('placing: any angle keeps true size and lands the box at the chosen position', () => {
  const part = run('asym-top.dxf').part; // 80 x 50 mm L
  const [w, h] = placedSize(part, 30);
  const c = Math.cos(Math.PI / 6),
    s = 0.5;
  const turned = [
    [0, 0],
    [80, 0],
    [80, 20],
    [20, 20],
    [20, 50],
    [0, 50],
  ].map(([x, y]) => [c * x + s * y, s * x - c * y]); // flip Y, then turn 30 degrees
  const span = (k) => Math.max(...turned.map((q) => q[k])) - Math.min(...turned.map((q) => q[k]));
  assert.ok(Math.abs(w - span(0)) < 0.01 && Math.abs(h - span(1)) < 0.01, `${w} x ${h}`);
  const outline = painted(writePdf(build([{ part, pos: [20, 10], rot: 30 }]), page))[1].pts;
  const xs = outline.map((p) => p[0] / K),
    ys = outline.map((p) => (864 - p[1]) / K);
  assert.ok(Math.abs(Math.min(...xs) - 20) < 0.01 && Math.abs(Math.min(...ys) - 10) < 0.01);
  const side = Math.hypot(outline[1][0] - outline[0][0], outline[1][1] - outline[0][1]) / K;
  assert.ok(
    [80, 50, 30, 20, 60].some((len) => Math.abs(side - len) < 0.01),
    `side ${side} keeps its length`,
  );
});

test('engrave with an edge: fill first, then a blue line around it and its inside edge, or a red cut line', () => {
  const file = load('pocket-sketch.dxf'); // plate > pocket > hole
  const pocket = processPart(file).paths.find((p) => p.depth === 1);
  const as = (op) =>
    painted(
      writePdf(
        build([
          {
            part: processPart(file, { ops: Object.fromEntries(pocket.primIds.map((id) => [id, op])) }),
            pos: [3, 3],
            rot: 0,
          },
        ]),
        page,
      ),
    );
  const col = (o) => o.paint + ':' + o.color.join('');
  assert.deepEqual(as('engrave+score').map(col), ['f*:000', 'S:001', 'S:001', 'S:100']); // fill, pocket edge + hole edge scored, plate cut
  assert.deepEqual(as('engrave+cut').map(col), ['f*:000', 'S:100', 'S:100']); // fill, pocket cut out (before the plate), hole edge left alone
  const cut = as('engrave+cut');
  for (const o of [...as('engrave+score'), ...cut])
    if (o.paint === 'f*') assert.equal(o.pts.length > 4, true);
});

test('stacked lines between parts are found; parts that are apart are clean', () => {
  const a = run('plate-mm.dxf').part,
    b = run('plate-mm.dxf').part;
  assert.equal(
    stackedLines([
      { part: a, pos: [3, 3], rot: 0 },
      { part: b, pos: [108, 3], rot: 0 },
    ]),
    0,
  );
  assert.equal(
    stackedLines([
      { part: a, pos: [3, 3], rot: 0 },
      { part: b, pos: [103, 3], rot: 0 },
    ]),
    1,
  ); // right edge on left edge
  assert.equal(
    stackedLines([
      { part: a, pos: [3, 3], rot: 0 },
      { part: b, pos: [103, 23], rot: 0 },
    ]),
    1,
  ); // partly sharing an edge
  assert.equal(
    stackedLines([
      { part: a, pos: [3, 3], rot: 0 },
      { part: b, pos: [3, 3], rot: 0 },
    ]) > 3,
    true,
  ); // dropped twice
});

test('moving a shape inside a part: it shifts by the given amount, stays closed, keeps its choice', () => {
  const file = load('plate-mm.dxf');
  const first = processPart(file);
  const hole = first.paths.filter((p) => p.depth === 1).sort((a, b) => a.bbox[0] - b.bbox[0])[0];
  const moves = Object.fromEntries(hole.primIds.map((id) => [id, [7, -4]]));
  const ops = Object.fromEntries(hole.primIds.map((id) => [id, 'score']));
  const part = processPart(file, { moves, ops });
  const moved = part.paths.find((p) => p.primIds[0] === hole.primIds[0]);
  assert.equal(moved.closed, true);
  assert.equal(moved.op, 'score');
  assert.ok(
    Math.abs(moved.bbox[0] - hole.bbox[0] - 7) < 0.01 && Math.abs(moved.bbox[1] - hole.bbox[1] + 4) < 0.01,
  );
  assert.equal(part.paths.length, 3);
});

test('extra line types: own color, scores before cuts, cutting ones ordered with the cuts', () => {
  const file = load('pocket-sketch.dxf'); // plate > pocket > hole
  const first = processPart(file);
  const at = (d) => first.paths.find((p) => p.depth === d).primIds;
  const ops = {
    ...Object.fromEntries(at(1).map((id) => [id, 'pen-Green'])),
    ...Object.fromEntries(at(2).map((id) => [id, 'pen-Orange'])),
  };
  const part = processPart(file, { ops });
  const profile = {
    ...DEFAULT_PROFILE,
    lines: {
      'pen-Green': { rgb: [0, 255, 0], cuts: false },
      'pen-Orange': { rgb: [255, 102, 0], cuts: true },
    },
  };
  const objs = painted(writePdf(build([{ part, pos: [3, 3], rot: 0 }], profile), page));
  assert.deepEqual(
    objs.map((o) => o.color.join()),
    ['0,1,0', '1,0.4,0', '1,0,0'],
  ); // green score, then the orange cut (inside), then the red outline
  // a line type that is no longer set up falls back to an ordinary score line
  const plain = painted(writePdf(build([{ part, pos: [3, 3], rot: 0 }]), page));
  assert.deepEqual(
    plain.map((o) => o.color.join()),
    ['0,0,1', '0,0,1', '1,0,0'],
  );
});

// A 40 × 20 mm plate with an engraved ring (an "O") near its right end: entities e0 to e3 are
// the plate's sides, e4 the ring's outside, e5 its hole.
function plateWithRing() {
  const line = (x1, y1, x2, y2) => ['0', 'LINE', '8', '0', '10', x1, '20', y1, '11', x2, '21', y2];
  const circle = (r) => ['0', 'CIRCLE', '8', '0', '10', '30', '20', '10', '40', r];
  const body = [
    ...line(0, 0, 40, 0),
    ...line(40, 0, 40, 20),
    ...line(40, 20, 0, 20),
    ...line(0, 20, 0, 0),
    ...circle(5),
    ...circle(2),
  ];
  const dxf = ['0', 'SECTION', '2', 'ENTITIES', ...body, '0', 'ENDSEC', '0', 'EOF'].join('\n');
  const file = readDxf(dxf, { defaultUnit: 'mm' });
  return processPart(file, { ops: { e4: 'engrave' } });
}

test('mirror: parts flip about their own box, and an engraved ring keeps its hole and cut order', () => {
  const part = plateWithRing();
  const pos = [10, 10];
  const [width, height] = placedSize(part, 0);
  const plain = build([{ part, pos, rot: 0 }]);
  for (const mirror of ['x', 'y']) {
    assert.deepEqual(placedSize(part, 0, mirror), [width, height], 'same size');
    const flipped = build([{ part, pos, rot: 0, mirror }]);
    // Same things in the same order: the ring's fill (with its hole), then the plate's cut.
    assert.deepEqual(
      flipped.map((o) => [o.kind, o.op, o.subs.length]),
      plain.map((o) => [o.kind, o.op, o.subs.length]),
    );
    assert.equal(flipped[0].subs.length, 2, 'the ring is filled with its hole left clear');
    // Each outline's box lands where the mirror sends it.
    const reflect = ([x, y]) => (mirror === 'x' ? [2 * pos[0] + width - x, y] : [x, 2 * pos[1] + height - y]);
    flipped.forEach((object, i) =>
      object.subs.forEach((sub, j) => {
        const box = (s) => {
          const xs = [s.start[0], ...s.segs.map((g) => g.p[0])];
          const ys = [s.start[1], ...s.segs.map((g) => g.p[1])];
          return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
        };
        const [a, b] = [box(sub), box(plain[i].subs[j])];
        const [c1, c2] = [reflect([b[0], b[1]]), reflect([b[2], b[3]])];
        const want = [
          Math.min(c1[0], c2[0]),
          Math.min(c1[1], c2[1]),
          Math.max(c1[0], c2[0]),
          Math.max(c1[1], c2[1]),
        ];
        a.forEach((v, k) => assert.ok(Math.abs(v - want[k]) < 1e-9, `${mirror}: box edge ${k}`));
      }),
    );
  }
  // The ring sits on the right; mirrored left to right it moves to the left.
  const ringX = (objects) => objects[0].subs[0].start[0];
  assert.ok(ringX(plain) > pos[0] + width / 2);
  assert.ok(ringX(build([{ part, pos, rot: 0, mirror: 'x' }])) < pos[0] + width / 2);
});

test('mirror: mirrored and turned parts still find lines stacked on another part', () => {
  const part = plateWithRing();
  // A copy mirrored top to bottom on the same spot: the plate outline lands exactly on the original.
  assert.ok(
    stackedLines([
      { part, pos: [10, 10], rot: 0 },
      { part, pos: [10, 10], rot: 0, mirror: 'y' },
    ]) > 0,
  );
  assert.equal(
    stackedLines([
      { part, pos: [10, 10], rot: 0 },
      { part, pos: [80, 10], rot: 90, mirror: 'x' },
    ]),
    0,
  );
});

test('version: the page and package.json agree', async () => {
  const { VERSION } = await import('../src/app/constants.js');
  const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(VERSION, version, 'change the version in both src/app/constants.js and package.json');
});
