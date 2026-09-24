import test from 'node:test';
import assert from 'node:assert/strict';
import { run, load, size } from './helpers.js';
import { processPart } from '../src/shapes/process-part.js';

const near = (a, b, tol = 0.01) => assert.ok(Math.abs(a - b) <= tol, `${a} is not within ${tol} of ${b}`);
const summary = (part) => ({
  closed: part.paths.filter((p) => p.closed).length,
  open: part.paths.filter((p) => !p.closed).length,
  gaps: part.gaps.length,
});

test('plate: three closed cut paths, 100 x 60 mm, in either unit', () => {
  for (const name of ['plate-mm.dxf', 'plate-inch.dxf']) {
    const { file, part } = run(name);
    assert.deepEqual(summary(part), { closed: 3, open: 0, gaps: 0 }, name);
    near(size(part)[0], 100);
    near(size(part)[1], 60);
    assert.equal(file.units.source, 'hint');
    assert.ok(part.paths.every((p) => p.op === 'cut'));
    assert.deepEqual(part.paths.map((p) => p.depth).sort(), [0, 1, 1]);
  }
  assert.equal(load('plate-mm.dxf').units.unit, 'mm');
  assert.equal(load('plate-inch.dxf').units.unit, 'in');
});

test('curvy: lines, arc, spline and ellipse join into two closed paths', () => {
  const { part } = run('curvy.dxf');
  assert.deepEqual(summary(part), { closed: 2, open: 0, gaps: 0 });
  near(size(part)[0], 100);
});

test('pocket files share one coordinate system', () => {
  const top = run('pocket-top.dxf').part,
    floor = run('pocket-floor.dxf').part,
    sketch = run('pocket-sketch.dxf').part;
  assert.deepEqual(summary(top), { closed: 2, open: 0, gaps: 0 });
  assert.deepEqual(summary(floor), { closed: 2, open: 0, gaps: 0 });
  assert.deepEqual(summary(sketch), { closed: 3, open: 0, gaps: 0 });
  const pocketTop = top.paths.find((p) => p.depth === 1).bbox,
    pocketFloor = floor.paths.find((p) => p.depth === 0).bbox;
  pocketTop.forEach((v, i) => near(v, pocketFloor[i], 1e-6));
  assert.deepEqual(sketch.paths.map((p) => p.depth).sort(), [0, 1, 2]);
});

// The islands inside O and B are separate faces in Onshape, so a single top-face export
// contains the letter outlines only. 22 lines + 15 quadratic splines -> plate + 3 letters.
test('letters: plate outline plus three letter outlines, all closed', () => {
  const { part } = run('letters.dxf');
  assert.deepEqual(summary(part), { closed: 4, open: 0, gaps: 0 });
  assert.deepEqual(part.paths.map((p) => p.depth).sort(), [0, 1, 1, 1]);
  near(size(part)[0], 120);
  near(size(part)[1], 50);
});

test('bottom face export is the top face mirrored top to bottom', () => {
  const top = run('asym-top.dxf').part,
    bottom = run('asym-bottom.dxf').part;
  assert.deepEqual(summary(top), { closed: 2, open: 0, gaps: 0 });
  near(size(top)[0], 80);
  near(size(top)[1], 50);
  const hole = (part) => part.paths.find((p) => p.depth === 1).bbox;
  near(hole(top)[1], -hole(bottom)[3], 1e-6);
});

test('grid: every path closed, no gaps, all holes inside the outline', () => {
  const { part } = run('grid.dxf');
  assert.equal(summary(part).open, 0);
  assert.equal(summary(part).gaps, 0);
  assert.equal(part.paths.filter((p) => p.depth === 0).length, 1);
  assert.ok(part.paths.filter((p) => p.depth === 1).length >= 260);
});

test('drawing: only the part geometry is kept, at 1:1', () => {
  const { file, part } = run('Drawing.dxf');
  assert.equal(file.layers.VISIBLE.on, true);
  for (const l of ['BORDER_FRAME', 'BORDER_ZONES', 'TITLE_BLOCK', 'CENTERMARKS'])
    assert.equal(file.layers[l].on, false, l);
  assert.deepEqual(summary(part), { closed: 2, open: 0, gaps: 0 });
  near(size(part)[0], 80);
  near(size(part)[1], 50);
  assert.ok(file.ignored.MTEXT > 0);
});

test('unit override: reading the mm plate as inches makes it 25.4 times bigger', () => {
  const file = load('plate-mm.dxf');
  near(size(processPart(file, { unit: 'in' }))[0], 2540);
});

test('result does not depend on entity order', () => {
  const file = load('letters.dxf');
  const a = processPart(file);
  const b = processPart({ ...file, rawPrims: file.rawPrims.slice().reverse() });
  assert.deepEqual(
    a.paths.map((p) => [p.closed, p.depth, Math.round(p.length * 1000)]),
    b.paths.map((p) => [p.closed, p.depth, Math.round(p.length * 1000)]),
  );
});
