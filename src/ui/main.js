import { readVectorFile, processPart, opsFromHints, parseOp, makeOp } from '../core/process.js';
import { buildJob, partTransform, placedSize, stackedLines, greyFor, DEFAULT_PROFILE } from '../core/job.js';
import { applyT } from '../core/geom.js';
import { writePdf } from '../core/pdf.js';
import { writeSvg, subToD } from '../core/svg.js';
import { stepZeroObjects } from '../core/stepzero.js';
import { IMAGE_TYPES, DEFAULT_LOOK, loadImage, renderImage, deflate } from './images.js';

// The page exactly as it was delivered, captured before anything is drawn into it, so the
// tool can save a copy of itself with someone's settings built in.
const PRISTINE = document.documentElement.outerHTML;

const VERSION = '1.2.1';
const MM_PER_INCH = 25.4; // everything inside LaserBridge is in millimetres; the page talks in inches
// The laser setup in use. The bed size can be changed from the header and is remembered on this computer.
const profile = { ...DEFAULT_PROFILE, bed: { ...DEFAULT_PROFILE.bed } };
const bedText = () => `${fmt(profile.bed.w / MM_PER_INCH, 2)} × ${fmt(profile.bed.h / MM_PER_INCH, 2)} in`;
const $ = (id) => document.getElementById(id);
const SVGNS = 'http://www.w3.org/2000/svg';
const OP_NAMES = { cut: 'Vector cut', score: 'Vector engrave', engrave: 'Raster engrave', ignore: 'Skip', hole: 'Inside edge of a raster engraving' };
// What a line is set to, in words: "Vector cut", "Raster engrave 40% with vector cut edge", or a shop's own line type.
function opName(op) {
  const { base, shade, edge } = parseOp(op);
  if (base.startsWith('pen-')) return (extraFor(base) || { name: 'Vector engrave' }).name;
  if (base !== 'engrave') return OP_NAMES[base];
  const darkness = shade < 100 ? ` ${shade}%` : '';
  const edgeText = edge ? ` with vector ${edge === 'cut' ? 'cut' : 'engraved'} edge` : '';
  return `Raster engrave${darkness}${edgeText}`;
}

// Colours are exact RGB values, typed or picked by whoever sets up the laser. (Old settings files named
// colours; NAMED_PENS reads those.)
const NAMED_PENS = { Red: [255, 0, 0], Blue: [0, 0, 255], Green: [0, 255, 0], Yellow: [255, 255, 0], Magenta: [255, 0, 255], Cyan: [0, 255, 255], Orange: [255, 102, 0], Black: [0, 0, 0] };
// extras: more line types a shop has set up, each { id, name, rgb, cuts }
const BUILT_IN = { bed: [24, 12], cut: [255, 0, 0], score: [0, 0, 255], defaultUnit: 'in', extras: [] };
// Keys an extra line type may use: anything not already doing something else in the tool.
// X C V B sit side by side on the bottom row under the left hand: skip, vector cut, vector engrave, raster engrave (B for black).
const OP_KEYS = { x: 'ignore', c: 'cut', v: 'score', b: 'engrave' };
const RESERVED_KEYS = new Set([...Object.keys(OP_KEYS), 'r']);
const MAX_EXTRAS = 6;
const KEY_CHOICES = [...'123456789abcdefghijklmnopqrstuvwxyz'].filter((k) => !RESERVED_KEYS.has(k));
const extraFor = (op) => settings.extras.find((x) => `pen-${x.id}` === op);
const css = (rgb) => `rgb(${rgb.join(',')})`;
const hexOf = (rgb) => '#' + rgb.map((v) => v.toString(16).padStart(2, '0')).join('');
// "255, 0, 0", "255 0 0", or "#ff0000" -> [r, g, b], or null
function parseRgb(text) {
  const t = String(text).trim();
  const h = /^#?([0-9a-f]{6})$/i.exec(t);
  if (h) return [0, 2, 4].map((i) => parseInt(h[1].slice(i, i + 2), 16));
  const n = t.split(/[\s,;]+/).filter(Boolean).map(Number);
  return n.length === 3 && n.every((v) => Number.isInteger(v) && v >= 0 && v <= 255) ? n : null;
}
const asRgb = (v) => (Array.isArray(v) ? (v.length === 3 && v.every((c) => Number.isInteger(c) && c >= 0 && c <= 255) ? v.slice() : null) : NAMED_PENS[v] ? NAMED_PENS[v].slice() : null);
const settings = { ...BUILT_IN };

// entry: one part on the bed. { name, file, unit, links, dismissed, ops, moves, pos, rot, open, img, part }
// file is what was read from disk and never changes; part is worked out from file plus the choices (see process).
// Selection is either lines (selPaths, keys "part index:path id") or whole parts (selParts, indexes).
const state = { entries: [], tol: profile.tolerance, selPaths: new Set(), selParts: new Set(), overlapOk: false, offOk: false, partsOpen: true, clipboard: [], editShapes: false };
let viewBox = { x: 0, y: 0, w: profile.bed.w, h: profile.bed.h };

// ---------- helpers
const fmt = (v, d) => v.toFixed(d).replace(/\.?0+$/, '') || '0';
const sizeText = (mm) => `${fmt(mm[0] / MM_PER_INCH, 3)} × ${fmt(mm[1] / MM_PER_INCH, 3)} in   (${fmt(mm[0], 2)} × ${fmt(mm[1], 2)} mm)`;
const tolFromSlider = (v) => 10 ** (-3 + v * 2); // 0.001 to 0.1 mm
const sliderFromTol = (t) => (Math.log10(t) + 3) / 2;
function showTolerance() { $('tol').value = sliderFromTol(state.tol); $('tolValue').textContent = `${fmt(state.tol, 3)} mm`; }
const today = () => { const d = new Date(), z = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`; };
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const pathKey = (i, id) => `${i}:${id}`;

function download(data, filename, type) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
function el(tag, attrs = {}, text) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (text !== undefined) e.textContent = text;
  return e;
}
function svgEl(tag, attrs = {}) {
  const e = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  return e;
}

// ---------- parts
function newEntry(filename, file, unit, extra = {}) {
  return { name: filename.replace(/\.[a-z0-9]+$/i, ''), file, unit, links: [], dismissed: new Set(), ops: {}, moves: {}, pos: [0, 0], rot: 0, ...extra }; // rot in degrees, clockwise
}

// Everything a student has chosen for a part, copied deeply so the undo history and the clipboard
// never share arrays with the part on the bed. dismissed comes out as an array so copies can be compared as JSON.
const copyChoices = (e) => ({
  name: e.name, file: e.file, unit: e.unit,
  links: e.links.map((l) => l.slice()),
  dismissed: [...e.dismissed],
  ops: { ...e.ops },
  moves: Object.fromEntries(Object.entries(e.moves).map(([id, v]) => [id, v.slice()])),
  pos: e.pos.slice(), rot: e.rot, open: e.open,
  img: e.img && { widthMm: e.img.widthMm, look: { ...e.img.look } },
});
const entryFrom = (copy) => ({ ...copyChoices(copy), dismissed: new Set(copy.dismissed) });

function process(entry) {
  if (entry.file.kind === 'image') {
    const f = entry.file, w = entry.img.widthMm, h = (w * f.hPx) / f.wPx;
    entry.part = { image: { wPx: f.wPx, hPx: f.hPx, ...renderImage(f, entry.img.look) }, paths: [], prims: [], gaps: [], junctions: [], bbox: [0, 0, w, h], duplicatesRemoved: 0, bridges: 0 };
    return;
  }
  entry.part = processPart(entry.file, { unit: entry.unit, tol: state.tol, links: entry.links, ops: entry.ops, moves: entry.moves });
}
const boxOf = (entry) => { const [w, h] = placedSize(entry.part, entry.rot); return [entry.pos[0], entry.pos[1], entry.pos[0] + w, entry.pos[1] + h]; };

// Next free spot: along the current row, or start a new row under everything.
function nextSpot(size) {
  const m = profile.margin, gap = profile.spacing;
  if (!state.entries.length) return [m, m];
  const boxes = state.entries.map(boxOf);
  const last = boxes[boxes.length - 1];
  if (last[2] + gap + size[0] <= profile.bed.w - m) return [last[2] + gap, last[1]];
  return [m, Math.max(...boxes.map((b) => b[3])) + gap];
}

async function openFiles(files) {
  $('error').hidden = true;
  const errors = [];
  for (const f of files) {
    try {
      if (/\.json$/i.test(f.name)) { loadSettingsText(await f.text(), f.name); continue; }
      if (IMAGE_TYPES.test(f.name) || /^image\/(png|jpeg|gif|webp|bmp)/.test(f.type)) {
        const file = await loadImage(f);
        const widthMm = Math.min(4 * MM_PER_INCH, (profile.bed.h - 2 * profile.margin) * (file.wPx / file.hPx)); // 4 in wide unless that is taller than the bed
        const entry = newEntry(f.name, file, 'mm', { img: { widthMm, look: { ...DEFAULT_LOOK } } });
        process(entry);
        entry.pos = nextSpot(placedSize(entry.part, 0));
        state.entries.push(entry);
        continue;
      }
      const file = await readVectorFile(f.name, await f.arrayBuffer(), { defaultUnit: profile.defaultUnit });
      if (!file.rawPrims.length) throw new Error(file.kind === 'pdf' ? 'No drawn lines were found in it. If it has several pages or placed artwork, save it as SVG instead.' : 'No lines, arcs, or curves were found in it.');
      const entry = newEntry(f.name, file, file.units.unit);
      process(entry);
      if (file.hints) { entry.ops = opsFromHints(file, entry.part); process(entry); } // colours in the file: red = cut, blue = score, dark fill = engrave
      entry.pos = nextSpot(placedSize(entry.part, 0));
      state.entries.push(entry);
    } catch (err) {
      errors.push(`Could not read "${f.name}". ${err.message}`);
    }
  }
  if (errors.length) { $('error').textContent = errors.join(' '); $('error').hidden = false; }
  changed();
  renderAll();
  fitParts();
}

// ---------- undo / redo
// A snapshot holds everything the student can change. The DXF contents themselves never change,
// so snapshots only point at them.
const history = { list: [], at: -1 };
const takeSnapshot = () => ({
  tol: state.tol,
  entries: state.entries.map((e) => ({
    ...copyChoices(e),
    layersOn: Object.fromEntries(Object.entries(e.file.layers).map(([k, v]) => [k, v.on])),
  })),
});
const sameSnapshot = (a, b) => a.entries.length === b.entries.length && a.entries.every((e, i) => e.file === b.entries[i].file)
  && JSON.stringify(a, (k, v) => (k === 'file' ? undefined : v)) === JSON.stringify(b, (k, v) => (k === 'file' ? undefined : v));
function commit() {
  const snap = takeSnapshot();
  if (history.at >= 0 && sameSnapshot(snap, history.list[history.at])) return;
  history.list = history.list.slice(Math.max(0, history.at - 98), history.at + 1);
  history.list.push(snap);
  history.at = history.list.length - 1;
  renderHistoryButtons();
}
function restore(snap) {
  state.tol = snap.tol;
  showTolerance();
  state.entries = snap.entries.map((e) => {
    for (const [k, on] of Object.entries(e.layersOn)) e.file.layers[k].on = on;
    const entry = entryFrom(e);
    process(entry);
    return entry;
  });
  clearSelection();
  resetConfirmations();
  renderAll();
  renderHistoryButtons();
}
function undo() { if (history.at > 0) restore(history.list[--history.at]); }
function redo() { if (history.at < history.list.length - 1) restore(history.list[++history.at]); }
function renderHistoryButtons() { $('undo').disabled = history.at <= 0; $('redo').disabled = history.at >= history.list.length - 1; }

// Any change withdraws the "I checked" ticks and the after-download steps: they were about the old layout.
function resetConfirmations() { state.overlapOk = false; state.offOk = false; $('howto').hidden = true; }

// Call after every change the student makes. Pass false while a slider is still being dragged.
function changed(done = true) { resetConfirmations(); if (done) commit(); }
function changedAndRender() { changed(); renderAll(); }

// ---------- side panel
const UNIT_NAMES = { in: 'inches', mm: 'millimeters', ft: 'feet', cm: 'centimeters', m: 'meters' };

function renderPanel() {
  const loaded = state.entries.length > 0;
  $('loaded').hidden = $('foot').hidden = $('advLoaded').hidden = !loaded;
  $('drop').classList.toggle('small', loaded);

  $('partsBox').open = state.partsOpen;
  $('partsTitle').textContent = `Parts on the bed (${state.entries.length})`;
  $('parts').replaceChildren(...state.entries.map(partRow));

  renderSelection();
  renderGaps();
  renderExportGate();
}

// One line of the parts list: name, size, and a Details link that unfolds partDetails.
function partRow(entry, i) {
  const size = placedSize(entry.part, entry.rot);
  const row = el('div', { class: `part-row${state.selParts.has(i) ? ' selected' : ''}` });
  const head = el('div', { class: 'part-head' });
  const name = el('button', { class: 'part-name', title: 'Select this part' }, entry.name);
  name.onclick = (ev) => selectPart(i, ev.shiftKey);
  const more = el('button', { class: 'mini', 'aria-expanded': String(Boolean(entry.open)) }, entry.open ? 'Hide' : 'Details');
  more.onclick = () => { entry.open = !entry.open; renderPanel(); };
  head.append(name, el('span', { class: 'part-size' }, `${fmt(size[0] / MM_PER_INCH, 2)} × ${fmt(size[1] / MM_PER_INCH, 2)} in`), more);
  row.append(head);
  if (entry.open) row.append(partDetails(entry, size));
  return row;
}

// What LaserBridge read from the file and what it did to it: exact size, units, line counts, clean-up notes, layers.
function partDetails(entry, size) {
  const { part, file } = entry;
  // changing units or layers starts the part over: gap decisions no longer apply
  const reread = () => { entry.links = []; entry.dismissed.clear(); clearSelection(); process(entry); changedAndRender(); };
  const body = el('div', { class: 'part-body' });
  body.append(el('p', {}, sizeText(size)));
  if (file.kind === 'image') body.append(el('p', { class: 'hint' }, `Picture, ${file.wPx} × ${file.hPx} pixels (${Math.round(file.wPx / (entry.img.widthMm / MM_PER_INCH))} per inch). Engraved as a raster. Select it to change its size and look.`));
  else if (!file.fixedUnits) {
    const other = entry.unit === 'in' ? 'mm' : 'in';
    const unitLine = el('p', { class: 'hint' }, `Read as ${UNIT_NAMES[entry.unit]}. Size wrong? `);
    const sw = el('button', { class: 'link' }, `Switch to ${UNIT_NAMES[other]}`);
    sw.onclick = () => { entry.unit = other; reread(); };
    unitLine.append(sw, '.');
    body.append(unitLine);
  } else body.append(el('p', { class: 'hint' }, `Size taken from the ${file.kind.toUpperCase()} file. Red lines were set to Vector cut, blue to Vector engrave, dark fills to Raster engrave.`));

  const tally = {};
  for (const p of part.paths) {
    if (p.fill) tally['raster engrave'] = (tally['raster engrave'] || 0) + 1;
    if (p.line && p.op !== 'hole') { const k = opName(p.line).toLowerCase(); tally[k] = (tally[k] || 0) + 1; }
    if (p.op === 'ignore') tally.skip = (tally.skip || 0) + 1;
  }
  body.append(el('p', { class: 'counts' }, Object.keys(tally).filter((k) => tally[k]).map((k) => `${tally[k]} ${k}`).join(' · ')));

  const notes = el('ul', { class: 'notices' });
  const note = (t) => notes.append(el('li', {}, t));
  if (part.duplicatesRemoved) note(`Removed ${plural(part.duplicatesRemoved, 'line', 'lines')} stacked on top of other lines, so the laser does not pass twice.`);
  if (part.bridges) note(`Joined ${plural(part.bridges, 'small gap', 'small gaps')} with a short straight line.`);
  if (part.junctions.length) note(`${plural(part.junctions.length, 'place', 'places')} where three or more lines meet. Those shapes may show as open.`);
  const ignored = Object.entries(file.ignored);
  if (ignored.length) note(`Left out (not geometry): ${ignored.map(([t, n]) => `${n} ${t}`).join(', ')}.`);
  const layerNames = Object.keys(file.layers);
  if (layerNames.some((n) => !file.layers[n].on)) note(`Left out layers: ${layerNames.filter((n) => !file.layers[n].on).map((n) => `${n} (${file.layers[n].count})`).join(', ')}.`);
  if (notes.children.length) body.append(notes);

  if (layerNames.length > 1) {
    const det = el('details'), box = el('div', { class: 'layers' });
    det.append(el('summary', {}, 'Layers in this file'), box);
    for (const n of layerNames) {
      const lab = el('label'), cb = el('input', { type: 'checkbox' });
      cb.checked = file.layers[n].on;
      cb.onchange = () => { file.layers[n].on = cb.checked; reread(); };
      lab.append(cb, ` ${n} (${file.layers[n].count})`);
      box.append(lab);
    }
    body.append(det);
  }
  return body;
}

function selectedPaths() {
  const out = [];
  state.entries.forEach((entry, i) => { for (const p of entry.part.paths) if (state.selPaths.has(pathKey(i, p.id))) out.push({ entry, i, p }); });
  return out;
}

// What the Cut / Score / Engrave buttons act on: the selected lines, or every line of the selected parts.
function targetPaths() {
  if (state.selPaths.size) return selectedPaths();
  const out = [];
  for (const i of state.selParts) for (const p of state.entries[i].part.paths) if (p.op !== 'hole') out.push({ entry: state.entries[i], i, p });
  return out;
}

function renderSelection() {
  const sel = targetPaths();
  const nParts = state.selParts.size;
  const ops = new Set(sel.map((s) => s.p.op));
  $('selTitle').textContent = nParts
    ? (nParts === 1 ? `Part selected: ${state.entries[[...state.selParts][0]].name}` : `${nParts} parts selected`)
    : sel.length ? `${plural(sel.length, 'line', 'lines')} selected: ${[...ops].map(opName).join(', ')}` : 'Click a line to choose what the laser does';
  const bases = new Set(sel.map((s) => parseOp(s.p.op).base));
  for (const b of $('opButtons').querySelectorAll('button')) {
    b.disabled = sel.length === 0;
    b.classList.toggle('on', sel.length > 0 && bases.size === 1 && bases.has(b.dataset.op));
  }
  const filled = sel.filter((s) => s.p.fill);
  $('edgeRow').hidden = filled.length === 0;
  const edges = new Set(filled.map((s) => parseOp(s.p.op).edge || 'none'));
  if (filled.length) { $('shade').value = filled[0].p.shade; if (document.activeElement !== $('shadeBox')) $('shadeBox').value = Math.round(filled[0].p.shade); }
  for (const b of $('edgeButtons').children) b.classList.toggle('on', edges.size === 1 && edges.has(b.dataset.edge));
  $('partButtons').hidden = nParts === 0;
  const pics = selectedEntries().filter((e) => e.img);
  $('imageBox').hidden = pics.length === 0;
  if (pics.length) {
    const g = pics[0].img;
    if (document.activeElement !== $('imgWidth')) $('imgWidth').value = fmt(g.widthMm / MM_PER_INCH, 3);
    $('imgBright').value = g.look.brightness; $('imgContrast').value = g.look.contrast;
    $('imgLevels').value = String(g.look.levels); $('imgInvert').checked = g.look.invert;
  }
  if (nParts) {
    const rot = state.entries[[...state.selParts][0]].rot;
    $('angle').value = Math.round(rot) % 360;
    if (document.activeElement !== $('angleBox')) $('angleBox').value = fmt(rot, 1);
  }
  // always one line, so the cards below do not jump
  $('selNote').textContent = nParts && sel.length ? 'Changes every line of these parts.'
    : sel.length && sel.some((x) => !x.p.closed) ? 'Open lines cannot be raster engraved.'
    : 'Hold Shift to pick more than one.';
  $('editBox').hidden = !state.editShapes;
  document.body.classList.toggle('editing', state.editShapes);
}

// After changing what some lines do: work their parts out again, then save and redraw.
function reprocess(sel) {
  for (const entry of new Set(sel.map((s) => s.entry))) process(entry);
  changedAndRender();
}

function setOp(op) {
  const sel = targetPaths();
  if (!sel.length) return;
  for (const { entry, p } of sel) {
    if (op === 'engrave' && !p.closed) continue;
    const value = op === 'engrave' && p.fill ? p.op : op; // pressing Engrave again keeps the chosen edge
    for (const id of p.primIds) { if (op === 'auto') delete entry.ops[id]; else entry.ops[id] = value; }
  }
  reprocess(sel);
}

function setEdge(edge) {
  const sel = targetPaths().filter((s) => s.p.fill);
  for (const { entry, p } of sel) for (const id of p.primIds) entry.ops[id] = makeOp({ base: 'engrave', shade: p.shade, edge: edge === 'none' ? null : edge });
  reprocess(sel);
}

function setShade(shade) {
  const sel = targetPaths().filter((s) => s.p.fill);
  for (const { entry, p } of sel) for (const id of p.primIds) entry.ops[id] = makeOp({ base: 'engrave', shade, edge: parseOp(p.op).edge });
  reprocess(sel);
}

function openGaps() {
  const out = [];
  state.entries.forEach((entry, i) => entry.part.gaps.forEach((g) => out.push({ entry, i, g, done: entry.dismissed.has(g.key) })));
  return out;
}

function renderGaps() {
  const all = openGaps();
  $('gapsCard').hidden = all.length === 0;
  const list = $('gaps');
  list.textContent = '';
  all.forEach(({ entry, g, done }, n) => {
    const li = el('li', done ? { class: 'done' } : {});
    li.append(el('div', {}, `Gap ${n + 1} in ${entry.name}: ${fmt(g.dist, 3)} mm (${fmt(g.dist / MM_PER_INCH, 4)} in)${done ? ' — left open' : ''}`));
    const row = el('div', { class: 'row' });
    const show = el('button', {}, 'Show me');
    show.onclick = () => zoomTo(applyT(partTransform(entry.part, entry.pos, entry.rot), g.at), 6);
    row.append(show);
    if (!done) {
      const close = el('button', { class: 'primary' }, 'Close this gap');
      close.onclick = () => { entry.links.push(g.ends); clearSelection(); process(entry); changedAndRender(); };
      const leave = el('button', {}, 'It is meant to be open');
      leave.onclick = () => { entry.dismissed.add(g.key); changedAndRender(); };
      row.append(close, leave);
    }
    li.append(row);
    list.append(li);
  });
}

function layoutProblems() {
  const boxes = state.entries.map(boxOf);
  const off = state.entries.filter((e, i) => boxes[i][0] < -1e-6 || boxes[i][1] < -1e-6 || boxes[i][2] > profile.bed.w + 1e-6 || boxes[i][3] > profile.bed.h + 1e-6);
  const overlaps = [];
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
    const a = boxes[i], b = boxes[j];
    if (a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3]) overlaps.push(`${state.entries[i].name} and ${state.entries[j].name}`);
  }
  return { off, overlaps };
}

function renderExportGate() {
  const problems = [];
  const undecided = openGaps().filter((x) => !x.done).length;
  if (undecided) problems.push(`${plural(undecided, 'gap needs', 'gaps need')} a decision above.`);
  const { off, overlaps } = layoutProblems();
  const offNotes = off.map((e) => {
    const [w, h] = placedSize(e.part, e.rot);
    return w > profile.bed.w || h > profile.bed.h ? `${e.name} is bigger than the laser bed (check its units)` : `${e.name} hangs off the laser bed`;
  });
  $('offBox').hidden = off.length === 0;
  $('offText').textContent = `${offNotes.join('; ')}. I know: anything past the edge of the bed will not be lasered.`;
  $('offOk').checked = state.offOk;
  if (off.length && !state.offOk) problems.push(`${plural(off.length, 'part hangs', 'parts hang')} off the laser bed. Move ${off.length === 1 ? 'it' : 'them'} back on, or tick the box below.`);
  if (state.entries.some((e) => e.part.paths.some((p) => p.invalid))) problems.push('An open line is set to Raster engrave. Close it or choose Vector cut or Vector engrave.');
  const objects = state.entries.length ? buildJob(state.entries, profile) : [];
  if (state.entries.length && !objects.length) problems.push('There is nothing to cut or engrave.');

  const stacked = state.entries.length > 1 ? stackedLines(state.entries) : 0;
  if (stacked) problems.push(`${plural(stacked, 'line lies', 'lines lie')} on top of a line from another part, so the laser would pass twice over the same spot. Move the parts apart.`);

  $('overlapBox').hidden = overlaps.length === 0;
  $('overlapText').textContent = `${overlaps.join('; ')} overlap on the bed. I checked: no lines touch or cross.`;
  $('overlapOk').checked = state.overlapOk;
  if (overlaps.length && !state.overlapOk) problems.push('Parts overlap. Move them apart, or tick the box below if one sits safely inside another.');

  $('blocked').hidden = problems.length === 0;
  $('blocked').textContent = problems.join(' ');
  $('savePdf').disabled = $('saveSvg').disabled = problems.length > 0 || !objects.length;
}

// ---------- preview
const matrixAttr = (T) => `matrix(${T.join(' ')})`;

function renderPreview() {
  const view = $('view');
  view.textContent = '';
  const { w, h } = profile.bed, m = profile.margin;
  view.append(svgEl('rect', { class: 'bed', x: 0, y: 0, width: w, height: h }));
  view.append(svgEl('rect', { class: 'margin', x: m, y: m, width: w - 2 * m, height: h - 2 * m }));
  view.append(svgEl('g', { id: 'ruler' }));
  const { off } = layoutProblems();

  state.entries.forEach((entry, i) => {
    const { part } = entry;
    const g = svgEl('g', { class: `part${state.selParts.has(i) ? ' selected' : ''}${off.includes(entry) ? ' off' : ''}`, 'data-part': i, transform: matrixAttr(partTransform(part, entry.pos, entry.rot)) });
    g.append(svgEl('rect', { class: 'handle', x: part.bbox[0], y: part.bbox[1], width: part.bbox[2] - part.bbox[0], height: part.bbox[3] - part.bbox[1] }));
    if (part.image) g.append(svgEl('image', { transform: `matrix(${part.bbox[2]} 0 0 ${-part.bbox[3]} 0 ${part.bbox[3]})`, width: 1, height: 1, preserveAspectRatio: 'none', href: part.image.url, 'pointer-events': 'none' }));
    const top = [];
    for (const p of part.paths) {
      const d = subToD(p.sub);
      const selected = state.selPaths.has(pathKey(i, p.id));
      if (p.fill && p.closed) {
        const holes = part.paths.filter((c) => c.parent === p && c.closed && c.op !== 'ignore').map((c) => subToD(c.sub));
        g.append(svgEl('path', { class: 'fill', d: [d, ...holes].join(' '), 'data-path': p.id, 'data-pid': p.id, style: `fill: rgb(${greyFor(Math.min(p.shade, 87)).join(',')})` })); // never pure black on screen, so lines on top stay visible
      }
      if (selected) g.append(svgEl('path', { class: 'halo', d, 'data-pid': p.id }));
      if (p.line) {
        const x = p.line.startsWith('pen-') ? extraFor(p.line) || { rgb: settings.score, cuts: false } : null;
        top.push(svgEl('path', x ? { class: x.cuts ? 'cut' : 'score', style: `stroke: ${css(x.rgb)}`, d, 'data-pid': p.id } : { class: p.line, d, 'data-pid': p.id }));
      }
      else if (!p.fill) top.push(svgEl('path', { class: p.op === 'hole' ? 'hole' : 'ignore', d }));
      top.push(svgEl('path', { class: 'hit', d, 'data-path': p.id, 'data-pid': p.id }));
    }
    g.append(...top);
    view.append(g);
  });
  view.append(svgEl('g', { id: 'markers' }));
  renderMarkers();
  applyViewBox();
}

function renderMarkers() {
  const layer = $('markers');
  if (!layer) return;
  layer.textContent = '';
  openGaps().forEach(({ entry, g, done }, n) => {
    const at = applyT(partTransform(entry.part, entry.pos, entry.rot), g.at);
    const grp = svgEl('g', { class: 'marker', 'data-x': at[0], 'data-y': at[1] });
    grp.append(svgEl('circle', { class: done ? 'gap done' : 'gap', cx: at[0], cy: at[1] }));
    const label = svgEl('text', { x: at[0], y: at[1] });
    label.textContent = `Gap ${n + 1}`;
    grp.append(label);
    layer.append(grp);
  });
  sizeMarkers();
}

function sizeMarkers() {
  const view = $('view');
  const rect = view.getBoundingClientRect();
  const px = Math.max(viewBox.w / Math.max(rect.width, 1), viewBox.h / Math.max(rect.height, 1)); // mm per screen pixel
  sizeRuler(px);
  for (const g of view.querySelectorAll('.marker')) {
    g.querySelector('circle').setAttribute('r', 9 * px);
    const t = g.querySelector('text');
    t.setAttribute('font-size', 13 * px);
    t.setAttribute('stroke-width', 3 * px);
    t.setAttribute('x', parseFloat(g.dataset.x) + 12 * px);
    t.setAttribute('y', parseFloat(g.dataset.y) + 4 * px);
  }
}

// Inch marks along the top and left edges of the bed, redrawn so they stay the same size on screen.
function sizeRuler(px) {
  const layer = $('ruler');
  if (!layer) return;
  layer.textContent = '';
  const inch = MM_PER_INCH / px; // screen pixels per inch
  const every = [1, 2, 6, 12].find((n) => n * inch >= 26) || 24;
  const minor = inch >= 80 ? 0.25 : inch >= 36 ? 0.5 : 1;
  let d = '';
  for (const [len, across] of [[profile.bed.w, false], [profile.bed.h, true]]) {
    for (let i = 0; i * minor * MM_PER_INCH <= len + 1e-6; i++) {
      const at = i * minor, mm = at * MM_PER_INCH, whole = Number.isInteger(at);
      const t = (whole ? (at % every === 0 ? 7 : 5) : 3) * px;
      d += across ? `M${-t} ${mm}H0` : `M${mm} ${-t}V0`;
      if (whole && at % every === 0 && (at > 0 || !across)) {
        const label = svgEl('text', { class: 'rule', 'font-size': 11 * px, x: across ? -10 * px : mm, y: across ? mm + 4 * px : -10 * px, 'text-anchor': across ? 'end' : 'middle' });
        label.textContent = at;
        layer.append(label);
      }
    }
  }
  layer.append(svgEl('path', { class: 'rule', d }));
}

function applyViewBox() {
  $('view').setAttribute('viewBox', `${viewBox.x} ${viewBox.y} ${viewBox.w} ${viewBox.h}`);
  sizeMarkers();
}

function renderAll() { renderPanel(); renderPreview(); }

// corner: keep x, y at the top-left of the view and let the spare room fall to the right or below
function frame(x, y, w, h, corner = false) {
  const rect = $('view').getBoundingClientRect();
  const aspect = rect.width / Math.max(rect.height, 1) || 1.6;
  if (w / h < aspect) { const nw = h * aspect; if (!corner) x -= (nw - w) / 2; w = nw; } else { const nh = w / aspect; if (!corner) y -= (nh - h) / 2; h = nh; }
  viewBox = { x, y, w, h };
  applyViewBox();
}
function fitParts() {
  if (!state.entries.length) return fitBed();
  const boxes = state.entries.map(boxOf);
  const x0 = Math.min(0, ...boxes.map((b) => b[0])), y0 = Math.min(0, ...boxes.map((b) => b[1]));
  const x1 = Math.max(...boxes.map((b) => b[2])), y1 = Math.max(...boxes.map((b) => b[3]));
  const pad = Math.max(x1 - x0, y1 - y0) * 0.06 + 8;
  frame(x0 - pad, y0 - pad, x1 - x0 + 2 * pad, y1 - y0 + 2 * pad, true);
}
function fitBed() { frame(-18, -18, profile.bed.w + 36, profile.bed.h + 36); }
function zoomTo(pt, halfMm) { frame(pt[0] - halfMm, pt[1] - halfMm, 2 * halfMm, 2 * halfMm); }

// ---------- selecting, moving, zooming
function clearSelection() { state.selPaths.clear(); state.selParts.clear(); }
// How a click changes a selection. With Shift: add the item, or take it back out.
// Without: select only this item, and clicking the one selected item lets go of it.
function toggleIn(selection, item, additive) {
  const wasSelected = selection.has(item);
  if (additive) {
    if (wasSelected) selection.delete(item); else selection.add(item);
    return;
  }
  const wasOnlyOne = wasSelected && selection.size === 1;
  selection.clear();
  if (!wasOnlyOne) selection.add(item);
}
function selectPart(i, additive) {
  state.selPaths.clear();
  toggleIn(state.selParts, i, additive);
  renderAll();
}
const selectedEntries = () => [...state.selParts].map((i) => state.entries[i]);

// Turn the selected parts to an angle (degrees, clockwise), each about its own centre.
function turnTo(e, deg) {
  const before = placedSize(e.part, e.rot);
  e.rot = ((deg % 360) + 360) % 360;
  const after = placedSize(e.part, e.rot);
  e.pos = [e.pos[0] + (before[0] - after[0]) / 2, e.pos[1] + (before[1] - after[1]) / 2];
  // turning near an edge should not push the part off the bed
  e.pos = [Math.max(0, Math.min(e.pos[0], profile.bed.w - after[0])), Math.max(0, Math.min(e.pos[1], profile.bed.h - after[1]))];
}
function setAngle(deg, rerenderPanel = true) {
  if (!state.selParts.size || !Number.isFinite(deg)) return;
  selectedEntries().forEach((e) => turnTo(e, deg));
  changed(rerenderPanel);
  if (rerenderPanel) renderAll(); else { renderPreview(); renderExportGate(); }
}
function rotateSelected(by = 90) {
  if (!state.selParts.size) return;
  selectedEntries().forEach((e) => turnTo(e, e.rot + by));
  changedAndRender();
}
function removeSelected() {
  if (!state.selParts.size) return;
  state.entries = state.entries.filter((_, i) => !state.selParts.has(i));
  clearSelection(); changedAndRender();
}
function nudge(dx, dy) {
  if (!state.selParts.size) return;
  selectedEntries().forEach((e) => { e.pos = [e.pos[0] + dx, e.pos[1] + dy]; });
  changedAndRender();
}

// Work a part out again after its shapes moved. Its outline may have grown or shrunk, so shift the
// part to keep its drawing origin at the same spot on the bed: nothing else appears to move.
function reprocessInPlace(entry) {
  const origin = () => applyT(partTransform(entry.part, entry.pos, entry.rot), [0, 0]);
  const before = origin();
  process(entry);
  const after = origin();
  entry.pos = [entry.pos[0] + before[0] - after[0], entry.pos[1] + before[1] - after[1]];
}

// Move the selected shapes inside their parts by a distance given in sheet directions (mm).
// The rest of the part stays where it is on the bed, even if the part's outline grows.
function moveShapes(dx, dy) {
  const sel = selectedPaths();
  if (!sel.length || (!dx && !dy)) return;
  const keep = new Set();
  for (const entry of new Set(sel.map((x) => x.entry))) {
    const T = partTransform(entry.part, entry.pos, entry.rot);
    const det = T[0] * T[3] - T[1] * T[2];
    const d = [(T[3] * dx - T[2] * dy) / det, (-T[1] * dx + T[0] * dy) / det]; // sheet direction -> part direction
    const i = state.entries.indexOf(entry);
    for (const x of sel) if (x.entry === entry) for (const id of x.p.primIds) {
      const m = entry.moves[id] || [0, 0];
      entry.moves[id] = [m[0] + d[0], m[1] + d[1]];
      keep.add(`${i}:${id}`);
    }
    reprocessInPlace(entry);
  }
  // joining again can renumber paths, so find the moved shapes by what they are made of
  state.selPaths.clear();
  state.entries.forEach((e, i) => { for (const p of e.part.paths) if (p.primIds.some((id) => keep.has(`${i}:${id}`))) state.selPaths.add(pathKey(i, p.id)); });
  changedAndRender();
}
function resetShapes() {
  const entries = state.selParts.size ? selectedEntries() : [...new Set(selectedPaths().map((x) => x.entry))];
  const ids = state.selParts.size ? null : new Set(selectedPaths().flatMap((x) => x.p.primIds));
  for (const entry of entries) {
    for (const id of Object.keys(entry.moves)) if (!ids || ids.has(id)) delete entry.moves[id];
    reprocessInPlace(entry);
  }
  clearSelection(); changedAndRender();
}

// Copy and paste whole parts, with their choices. Copies go to the next free spot so they never
// land on top of the original (stacked lines are a fire risk).
function copySelected() {
  if (!state.selParts.size) return false;
  state.clipboard = selectedEntries().map(copyChoices);
  return true;
}
function paste() {
  if (!state.clipboard.length) return;
  const added = [];
  for (const c of state.clipboard) {
    const base = c.name.replace(/ \(\d+\)$/, '');
    let n = 2;
    while (state.entries.some((e) => e.name === `${base} (${n})`)) n++;
    const layers = Object.fromEntries(Object.entries(c.file.layers).map(([k, v]) => [k, { ...v }]));
    const entry = { ...entryFrom(c), name: `${base} (${n})`, file: { ...c.file, layers }, pos: [0, 0], open: false }; // its own layer switches
    process(entry);
    entry.pos = nextSpot(placedSize(entry.part, entry.rot));
    state.entries.push(entry);
    added.push(state.entries.length - 1);
  }
  state.selPaths.clear();
  state.selParts = new Set(added);
  changedAndRender();
}

function setupPointer() {
  const view = $('view');
  const mmPerPx = () => { const r = view.getBoundingClientRect(); return Math.max(viewBox.w / r.width, viewBox.h / r.height); };
  const toMm = (ev) => {
    const r = view.getBoundingClientRect(), k = mmPerPx();
    // the viewBox is centred in the element (preserveAspectRatio default)
    return [viewBox.x + viewBox.w / 2 + (ev.clientX - r.left - r.width / 2) * k, viewBox.y + viewBox.h / 2 + (ev.clientY - r.top - r.height / 2) * k];
  };
  let spaceDown = false;

  view.addEventListener('wheel', (ev) => {
    ev.preventDefault();
    const k = Math.exp(Math.max(-1, Math.min(1, ev.deltaY / 100)) * 0.25);
    const nw = Math.min(5000, Math.max(0.5, viewBox.w * k)), f = nw / viewBox.w;
    const p = toMm(ev);
    viewBox = { x: p[0] - (p[0] - viewBox.x) * f, y: p[1] - (p[1] - viewBox.y) * f, w: nw, h: viewBox.h * f };
    applyViewBox();
  }, { passive: false });
  view.addEventListener('contextmenu', (ev) => ev.preventDefault());

  // Left-drag on a part moves it; left-drag on the background draws a selection box;
  // right-drag, middle-drag, or Space + drag looks around.
  let drag = null;
  view.addEventListener('pointerdown', (ev) => {
    const pan = ev.button === 1 || ev.button === 2 || spaceDown;
    if (!pan && ev.button !== 0) return;
    const partEl = pan ? null : ev.target.closest('.part');
    drag = {
      // Shift + drag that starts on a part draws a box that picks lines inside it, instead of moving the part
      mode: pan ? 'pan' : partEl && !ev.shiftKey ? (state.editShapes && ev.target.dataset && ev.target.dataset.path !== undefined ? 'shape' : 'part') : 'box',
      linesOnly: Boolean(partEl) && ev.shiftKey,
      x: ev.clientX, y: ev.clientY, moved: false, shift: ev.shiftKey, start: toMm(ev),
      part: partEl ? parseInt(partEl.dataset.part, 10) : -1,
      pathId: ev.target.dataset ? ev.target.dataset.path : undefined,
      vx: viewBox.x, vy: viewBox.y,
    };
    try { view.setPointerCapture(ev.pointerId); } catch (_) { /* not a real pointer */ }
  });
  view.addEventListener('pointermove', (ev) => {
    if (!drag) return;
    const dx = ev.clientX - drag.x, dy = ev.clientY - drag.y;
    if (!drag.moved) {
      if (Math.hypot(dx, dy) < 4) return;
      drag.moved = true;
      if (drag.mode === 'part') {
        // dragging a part that is not selected selects just that one first
        if (!state.selParts.has(drag.part)) { state.selPaths.clear(); if (!drag.shift) state.selParts.clear(); state.selParts.add(drag.part); renderAll(); }
        drag.from = new Map([...state.selParts].map((i) => [i, state.entries[i].pos.slice()]));
      }
      if (drag.mode === 'shape') {
        // dragging a shape that is not selected selects just that one first
        const key = pathKey(drag.part, drag.pathId);
        if (!state.selPaths.has(key)) { clearSelection(); state.selPaths.add(key); renderAll(); }
        state.selParts.clear();
      }
      if (drag.mode === 'box') { drag.band = svgEl('rect', { class: 'band' }); view.append(drag.band); }
      if (drag.mode !== 'box') view.classList.add('drag');
    }
    const k = mmPerPx();
    if (drag.mode === 'part') {
      for (const [i, from] of drag.from) {
        const e = state.entries[i];
        e.pos = [from[0] + dx * k, from[1] + dy * k];
        const g = view.querySelector(`.part[data-part="${i}"]`);
        if (g) g.setAttribute('transform', matrixAttr(partTransform(e.part, e.pos, e.rot)));
      }
      renderMarkers();
    } else if (drag.mode === 'shape') {
      drag.delta = [dx * k, dy * k];
      for (const x of selectedPaths()) {
        const T = partTransform(x.entry.part, x.entry.pos, x.entry.rot), det = T[0] * T[3] - T[1] * T[2];
        const d = [(T[3] * dx * k - T[2] * dy * k) / det, (-T[1] * dx * k + T[0] * dy * k) / det];
        for (const node of view.querySelectorAll(`.part[data-part="${x.i}"] [data-pid="${x.p.id}"]`)) node.setAttribute('transform', `translate(${d[0]} ${d[1]})`);
      }
    } else if (drag.mode === 'pan') {
      viewBox.x = drag.vx - dx * k; viewBox.y = drag.vy - dy * k;
      applyViewBox();
    } else {
      const q = toMm(ev);
      drag.rect = [Math.min(drag.start[0], q[0]), Math.min(drag.start[1], q[1]), Math.max(drag.start[0], q[0]), Math.max(drag.start[1], q[1])];
      drag.band.setAttribute('x', drag.rect[0]); drag.band.setAttribute('y', drag.rect[1]);
      drag.band.setAttribute('width', drag.rect[2] - drag.rect[0]); drag.band.setAttribute('height', drag.rect[3] - drag.rect[1]);
    }
  });

  // A box around whole parts selects those parts; otherwise it selects the lines fully inside it.
  const boxSelect = (r, add, linesOnly) => {
    const inside = (b) => b[0] >= r[0] && b[1] >= r[1] && b[2] <= r[2] && b[3] <= r[3];
    const wholeParts = linesOnly ? [] : state.entries.map((e, i) => (inside(boxOf(e)) ? i : -1)).filter((i) => i >= 0);
    if (!add) clearSelection();
    if (wholeParts.length) { state.selPaths.clear(); wholeParts.forEach((i) => state.selParts.add(i)); return; }
    state.selParts.clear();
    state.entries.forEach((e, i) => {
      const b = boxOf(e);
      if (b[2] < r[0] || b[0] > r[2] || b[3] < r[1] || b[1] > r[3]) return;
      const T = partTransform(e.part, e.pos, e.rot);
      for (const p of e.part.paths) if (p.poly.every((q) => { const s = applyT(T, q); return s[0] >= r[0] && s[0] <= r[2] && s[1] >= r[1] && s[1] <= r[3]; })) state.selPaths.add(pathKey(i, p.id));
    });
  };

  const end = () => {
    if (!drag) return;
    const d = drag;
    drag = null;
    view.classList.remove('drag');
    if (d.band) d.band.remove();
    if (d.moved) {
      if (d.mode === 'part') changedAndRender();
      if (d.mode === 'shape' && d.delta) moveShapes(d.delta[0], d.delta[1]);
      if (d.mode === 'box' && d.rect) { boxSelect(d.rect, d.shift, d.linesOnly); renderAll(); }
      return;
    }
    if (d.mode === 'pan') return;
    // a click
    if (d.part >= 0 && d.pathId !== undefined) {
      const key = pathKey(d.part, d.pathId);
      state.selParts.clear();
      toggleIn(state.selPaths, key, d.shift);
      renderAll();
    } else if (d.part >= 0) selectPart(d.part, d.shift);
    else { clearSelection(); renderAll(); }
  };
  view.addEventListener('pointerup', end);
  view.addEventListener('pointercancel', end);
  window.addEventListener('resize', () => frame(viewBox.x, viewBox.y, viewBox.w, viewBox.h));

  window.addEventListener('keyup', (ev) => { if (ev.key === ' ') { spaceDown = false; view.classList.remove('pan'); } });
  window.addEventListener('keydown', (ev) => {
    if (ev.target.closest && ev.target.closest('input, textarea, select')) return;
    const k = ev.key.toLowerCase();
    if (k === ' ') { spaceDown = true; view.classList.add('pan'); if (!(ev.target.closest && ev.target.closest('button, summary'))) ev.preventDefault(); return; }
    if (ev.metaKey || ev.ctrlKey) {
      if (k === 'z') { ev.preventDefault(); if (ev.shiftKey) redo(); else undo(); return; }
      if (k === 'y') { ev.preventDefault(); redo(); return; }
      if (k === 'c' && copySelected()) ev.preventDefault();
      else if (k === 'v' && state.clipboard.length) { ev.preventDefault(); paste(); } else if (k === 'a' && state.entries.length) { ev.preventDefault(); state.selPaths.clear(); state.selParts = new Set(state.entries.map((_, i) => i)); renderAll(); }
      return;
    }
    if (ev.altKey) return;
    const extraKey = settings.extras.find((y) => y.key === k);
    const opKey = OP_KEYS[k] || (extraKey && `pen-${extraKey.id}`);
    if (opKey && state.selPaths.size) { ev.preventDefault(); setOp(opKey); return; }
    if (k === 'escape') { clearSelection(); renderAll(); return; }
    if (state.editShapes && state.selPaths.size && k.startsWith('arrow')) {
      const n = ev.shiftKey ? 10 : 1;
      ev.preventDefault();
      moveShapes(k === 'arrowleft' ? -n : k === 'arrowright' ? n : 0, k === 'arrowup' ? -n : k === 'arrowdown' ? n : 0);
      return;
    }
    if (!state.selParts.size) return;
    const step = ev.shiftKey ? 10 : 1;
    if (k === 'r') rotateSelected(ev.shiftKey ? -90 : 90);
    else if (k === 'delete' || k === 'backspace') removeSelected();
    else if (k === 'arrowleft') nudge(-step, 0);
    else if (k === 'arrowright') nudge(step, 0);
    else if (k === 'arrowup') nudge(0, -step);
    else if (k === 'arrowdown') nudge(0, step);
    else return;
    ev.preventDefault();
  });
}

// ---------- export
const page = () => ({ widthMm: profile.bed.w, heightMm: profile.bed.h });
const meta = (title) => ({
  title,
  producer: `LaserBridge ${VERSION}`,
  subject: `Laser bed ${fmt(profile.bed.w / MM_PER_INCH, 2)} x ${fmt(profile.bed.h / MM_PER_INCH, 2)} in (${fmt(profile.bed.w, 2)} x ${fmt(profile.bed.h, 2)} mm)`,
  date: new Date(),
});
const jobName = () => (state.entries.length === 1 ? state.entries[0].name : `${state.entries[0].name}+${state.entries.length - 1}`);

const AT_THE_LASER = {
  pdf: [
    'Open the PDF on the laser computer in Adobe Acrobat (not in a web browser).',
    'Choose Print and pick the laser as the printer.',
    'Set page scaling to "Actual size". Never "Fit". Turn off auto-rotate and center.',
    'Print, then set the material in the laser software as usual.',
  ],
  svg: [
    'Open the SVG on the laser computer in your drawing program (Inkscape, Illustrator, CorelDRAW). Do not move or resize anything.',
    'Choose Print and pick the laser as the printer.',
    'Print, then set the material in the laser software as usual.',
  ],
};

function showHowTo(kind) {
  const steps = AT_THE_LASER[kind];
  const box = $('howto');
  box.textContent = '';
  const hide = el('button', { class: 'link hide' }, 'Hide');
  hide.onclick = () => { box.hidden = true; };
  box.append(hide, el('b', {}, 'Saved. At the laser:'));
  const ol = el('ol');
  steps.forEach((s) => ol.append(el('li', {}, s)));
  box.append(ol, el('p', { class: 'hint' }, `Made for a ${bedText()} laser bed. Parts land on the bed exactly where the preview shows them, measured from the top-left corner.`));
  box.hidden = false;
}

// ---------- settings: built-in defaults < settings baked into this copy < changes made on this computer
const baked = window.LASERBRIDGE_SETTINGS || null;
function cleanSettings(raw) {
  const out = {};
  if (Array.isArray(raw.bed) && raw.bed.length === 2 && raw.bed.every((v) => v >= 2 && v <= 120)) out.bed = [raw.bed[0], raw.bed[1]];
  if (asRgb(raw.cut)) out.cut = asRgb(raw.cut);
  if (asRgb(raw.score)) out.score = asRgb(raw.score);
  if (raw.defaultUnit === 'in' || raw.defaultUnit === 'mm') out.defaultUnit = raw.defaultUnit;
  if (Array.isArray(raw.extras)) {
    out.extras = raw.extras
      .map((x) => x && { ...x, rgb: asRgb(x.rgb !== undefined ? x.rgb : x.pen) }) // old files named the colour in "pen"
      .filter((x) => x && x.rgb)
      .slice(0, MAX_EXTRAS)
      .map((x, i) => {
        const fallbackId = `t${i + 1}`;
        const key = String(x.key || '').toLowerCase();
        return {
          id: String(x.id || x.pen || fallbackId).replace(/[^\w]/g, '').slice(0, 12) || fallbackId,
          name: String(x.name || '').trim().slice(0, 24) || `Line type ${i + 1}`,
          rgb: x.rgb,
          cuts: Boolean(x.cuts),
          key: KEY_CHOICES.includes(key) ? key : '',
        };
      });
    const seenKeys = new Set();
    for (const x of out.extras) { if (x.key && seenKeys.has(x.key)) x.key = ''; seenKeys.add(x.key); } // one key, one line type
  }
  return out;
}
// One colour, one meaning: the laser software tells line types apart by colour alone.
function colourClash(next) {
  const all = [next.cut, next.score, ...next.extras.map((x) => x.rgb)].map((c) => c.join());
  return new Set(all).size !== all.length;
}
function applySettings(change, save = true) {
  const before = settings.bed.join();
  const next = { ...settings, ...cleanSettings(change) };
  $('penNote').hidden = true;
  if (colourClash(next)) {
    if (colourClash({ ...settings })) Object.assign(next, { cut: BUILT_IN.cut, score: BUILT_IN.score, extras: [] }); // a broken file: start from the defaults
    else { Object.assign(next, { cut: settings.cut, score: settings.score, extras: settings.extras }); $('penNote').hidden = false; }
  }
  Object.assign(settings, next);
  profile.lines = Object.fromEntries(settings.extras.map((x) => [`pen-${x.id}`, { rgb: x.rgb, cuts: x.cuts }]));
  profile.bed = { w: settings.bed[0] * MM_PER_INCH, h: settings.bed[1] * MM_PER_INCH };
  profile.colors = { ...profile.colors, cut: settings.cut, score: settings.score };
  profile.defaultUnit = settings.defaultUnit;
  document.documentElement.style.setProperty('--cut', css(settings.cut));
  document.documentElement.style.setProperty('--score', css(settings.score));
  $('profile').textContent = `Setup · ${bedText()} ▾`;
  $('bedW').value = fmt(settings.bed[0], 2); $('bedH').value = fmt(settings.bed[1], 2);
  for (const b of $('bedPresets').children) b.classList.toggle('on', b.dataset.bed === `${fmt(settings.bed[0], 2)}x${fmt(settings.bed[1], 2)}`);
  $('unitDefault').value = settings.defaultUnit;
  renderColours();
  if (save) { try { localStorage.setItem('laserbridge.settings', JSON.stringify({ ...settings, stamp: baked ? baked.stamp : '' })); } catch (_) { /* storage not available */ } }
  resetConfirmations();
  renderAll();
  if (before !== settings.bed.join()) fitBed();
}

// A colour control: a colour picker (the browser's own dialog with sliders) and a box for typing exact R, G, B.
function colourControl(rgb, onPick) {
  const wrap = el('span', { class: 'rgb' });
  const pick = el('input', { type: 'color', value: hexOf(rgb), 'aria-label': 'Pick a colour' });
  const box = el('input', { type: 'text', value: rgb.join(', '), 'aria-label': 'Red, green, blue, each 0 to 255', title: 'Red, green, blue (0 to 255), or a # colour code', spellcheck: 'false' });
  pick.onchange = () => onPick(parseRgb(pick.value));
  box.onchange = () => { const v = parseRgb(box.value); if (v) onPick(v); else box.value = rgb.join(', '); };
  wrap.append(pick, box);
  return wrap;
}

// The colour rows in Setup, and a button for each extra line type next to Vector cut and Vector engrave.
function renderColours() {
  const main = $('mainColours');
  main.textContent = '';
  for (const [key, label] of [['cut', 'Vector cut'], ['score', 'Vector engrave']]) {
    const row = el('div', { class: 'extra-row' });
    row.append(el('span', { class: 'sub fixed' }, label), colourControl(settings[key], (v) => applySettings({ [key]: v })));
    main.append(row);
  }
  const box = $('extras');
  box.textContent = '';
  settings.extras.forEach((x, i) => {
    const patch = (change) => applySettings({ extras: settings.extras.map((y, k) => (k === i ? { ...y, ...change } : y)) });
    const row = el('div', { class: 'extra-row' });
    const name = el('input', { type: 'text', class: 'name', value: x.name, 'aria-label': 'Name', maxlength: 24 });
    name.onchange = () => patch({ name: name.value });
    const cutsLabel = el('label', { title: 'Tick if this line goes all the way through, so it is done after the vector engraving, inside shapes first.' }), cuts = el('input', { type: 'checkbox' });
    cuts.checked = x.cuts;
    cuts.onchange = () => patch({ cuts: cuts.checked });
    cutsLabel.append(cuts, ' cuts through');
    const key = el('select', { 'aria-label': 'Keyboard shortcut', title: 'Keyboard shortcut. Only keys that are not used for anything else are listed.' });
    key.append(el('option', { value: '' }, 'no key'));
    for (const k of KEY_CHOICES) if (k === x.key || !settings.extras.some((y) => y.key === k)) key.append(el('option', { value: k }, k.toUpperCase()));
    key.value = x.key || '';
    key.onchange = () => patch({ key: key.value });
    const del = el('button', { title: 'Remove this line type' }, '×');
    del.onclick = () => { retarget(`pen-${x.id}`, null); applySettings({ extras: settings.extras.filter((_, k) => k !== i) }); };
    row.append(name, colourControl(x.rgb, (v) => patch({ rgb: v })), key, cutsLabel, del);
    box.append(row);
  });
  $('addExtra').disabled = settings.extras.length >= MAX_EXTRAS;

  const ops = $('extraOps');
  ops.textContent = '';
  for (const x of settings.extras) {
    const b = el('button', { 'data-op': `pen-${x.id}` });
    b.append(el('span', { class: `swatch ${x.cuts ? 'cut' : 'score'}`, style: `border-color: ${css(x.rgb)}` }), x.name);
    if (x.key) b.append(' ', el('kbd', {}, x.key.toUpperCase()));
    b.onclick = () => setOp(`pen-${x.id}`);
    ops.append(b);
  }
}
// When an extra line type is removed, lines using it go back to the automatic choice.
function retarget(from, to) {
  for (const e of state.entries) {
    let hit = false;
    for (const [id, op] of Object.entries(e.ops)) if (op === from) { hit = true; if (to) e.ops[id] = to; else delete e.ops[id]; }
    if (hit) process(e);
  }
  commit();
}

function loadSettingsText(text, name) {
  try {
    const raw = JSON.parse(text);
    if (!raw || raw.laserbridgeSettings !== 1) throw new Error('not a settings file');
    applySettings(raw);
    return true;
  } catch (_) {
    $('error').textContent = `"${name}" is not a LaserBridge settings file.`; $('error').hidden = false;
    return false;
  }
}

// ---------- wiring: connect each control on the page to the functions above
function wireSetupPanel() {
  $('bedW').onchange = $('bedH').onchange = () => applySettings({ bed: [parseFloat($('bedW').value), parseFloat($('bedH').value)] });
  for (const b of $('bedPresets').children) b.onclick = () => applySettings({ bed: b.dataset.bed.split('x').map(Number) });
  $('unitDefault').onchange = () => applySettings({ defaultUnit: $('unitDefault').value });
  $('addExtra').onclick = () => {
    const taken = new Set([settings.cut, settings.score, ...settings.extras.map((x) => x.rgb)].map((c) => c.join()));
    const rgb = Object.values(NAMED_PENS).find((c) => !taken.has(c.join())) || [128, 0, 128];
    let n = 1;
    while (settings.extras.some((x) => x.id === `t${n}`)) n++;
    applySettings({ extras: [...settings.extras, { id: `t${n}`, name: `Line type ${settings.extras.length + 1}`, rgb, cuts: false, key: '' }] });
  };
  $('saveSettings').onclick = () => download(JSON.stringify({ laserbridgeSettings: 1, ...settings }, null, 2), 'laserbridge-settings.json', 'application/json');
  $('loadSettings').onclick = () => $('settingsFile').click();
  $('settingsFile').onchange = async () => { const f = $('settingsFile').files[0]; $('settingsFile').value = ''; if (f) loadSettingsText(await f.text(), f.name); };
  $('saveCopy').onclick = () => {
    const baked = `<script id="baked">window.LASERBRIDGE_SETTINGS=${JSON.stringify({ ...settings, stamp: Date.now().toString(36) })}</` + 'script>';
    const html = '<!doctype html>\n' + PRISTINE.replace(/<script id="baked">[^<]*<\/script>/, () => baked);
    download(html, `laserbridge-${fmt(settings.bed[0], 1)}x${fmt(settings.bed[1], 1)}.html`, 'text/html');
  };
  // the Setup and "Mouse and keys" pop-ups close when you click anywhere else
  document.addEventListener('pointerdown', (ev) => { for (const d of document.querySelectorAll('.bedbox[open], .help[open]')) if (!d.contains(ev.target)) d.open = false; });
}

function wireFileDrop() {
  const drop = $('drop'), input = $('file');
  drop.onclick = () => input.click();
  drop.onkeydown = (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); input.click(); } };
  input.onchange = () => { if (input.files.length) openFiles([...input.files]); input.value = ''; };
  window.addEventListener('dragover', (ev) => { ev.preventDefault(); drop.classList.add('over'); });
  window.addEventListener('dragleave', () => drop.classList.remove('over'));
  window.addEventListener('drop', (ev) => {
    ev.preventDefault(); drop.classList.remove('over');
    const files = [...ev.dataTransfer.files];
    if (files.length) openFiles(files);
  });
}

function wireAdvanced() {
  $('tol').oninput = () => {
    state.tol = tolFromSlider(parseFloat($('tol').value));
    showTolerance();
    clearSelection();
    state.entries.forEach(process);
    changed(false); renderAll();
  };
  $('tol').onchange = () => changed();
  showTolerance();
  $('editShapes').onchange = () => { state.editShapes = $('editShapes').checked; renderSelection(); };
  $('moveApply').onclick = () => moveShapes((parseFloat($('moveX').value) || 0) * MM_PER_INCH, (parseFloat($('moveY').value) || 0) * MM_PER_INCH);
  $('moveReset').onclick = resetShapes;
}

function wireLineTypeCard() {
  $('partsBox').addEventListener('toggle', () => { state.partsOpen = $('partsBox').open; });
  for (const b of $('opButtons').querySelectorAll(':scope > button')) b.onclick = () => setOp(b.dataset.op);
  for (const b of $('edgeButtons').children) b.onclick = () => setEdge(b.dataset.edge);
  $('shade').oninput = () => { $('shadeBox').value = $('shade').value; };
  // the slider snaps by 5; the box takes any whole percent
  $('shadeBox').onchange = () => {
    const v = Math.min(100, Math.max(1, Math.round(parseFloat($('shadeBox').value))));
    if (Number.isFinite(v)) { $('shadeBox').value = v; setShade(v); } else renderSelection();
  };
  $('shade').onchange = () => setShade(parseFloat($('shade').value));

  // picture controls
  const lookChanged = () => {
    for (const e of selectedEntries()) if (e.img) {
      e.img.look = { brightness: parseFloat($('imgBright').value), contrast: parseFloat($('imgContrast').value), levels: parseInt($('imgLevels').value, 10), invert: $('imgInvert').checked };
      process(e);
    }
    changedAndRender();
  };
  for (const id of ['imgBright', 'imgContrast', 'imgLevels', 'imgInvert']) $(id).onchange = lookChanged;
  $('imgWidth').onchange = () => {
    const w = parseFloat($('imgWidth').value) * MM_PER_INCH;
    if (!(w > 1)) return;
    for (const e of selectedEntries()) if (e.img) { e.img.widthMm = w; process(e); }
    changedAndRender();
  };
}

function wireToolbar() {
  $('undo').onclick = undo;
  $('redo').onclick = redo;
  $('fit').onclick = fitParts;
  $('fitBed').onclick = fitBed;
  $('rotate').onclick = () => rotateSelected(90);
  $('rotateBack').onclick = () => rotateSelected(-90);
  $('angle').oninput = () => { $('angleBox').value = $('angle').value; setAngle(parseFloat($('angle').value), false); };
  $('angle').onchange = changedAndRender;
  $('angleBox').onchange = () => setAngle(parseFloat($('angleBox').value));
  $('remove').onclick = removeSelected;
}

// The smooth ramp on the test card is a one-pixel-tall picture; the SVG needs it as a PNG.
function testCardObjects() {
  const objects = stepZeroObjects({ colors: profile.colors, hairline: profile.hairline });
  for (const o of objects) if (o.kind === 'image') {
    const c = document.createElement('canvas'); c.width = o.wPx; c.height = o.hPx;
    const ctx = c.getContext('2d'), img = ctx.createImageData(o.wPx, o.hPx);
    o.gray.forEach((v, i) => { img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = v; img.data[i * 4 + 3] = 255; });
    ctx.putImageData(img, 0, 0);
    o.url = c.toDataURL('image/png');
  }
  return objects;
}

function wireDownloads() {
  $('overlapOk').onchange = () => { state.overlapOk = $('overlapOk').checked; renderExportGate(); };
  $('offOk').onchange = () => { state.offOk = $('offOk').checked; renderExportGate(); };

  $('savePdf').onclick = async () => {
    const objects = buildJob(state.entries, profile);
    for (const o of objects) if (o.kind === 'image') o.flate = await deflate(o.gray);
    download(writePdf(objects, { ...page(), meta: meta(jobName()) }), `${jobName()}_${today()}.pdf`, 'application/pdf');
    showHowTo('pdf');
  };
  $('saveSvg').onclick = () => {
    download(writeSvg(buildJob(state.entries, profile), { ...page(), meta: meta(jobName()) }), `${jobName()}_${today()}.svg`, 'image/svg+xml');
    showHowTo('svg');
  };
  $('zeroPdf').onclick = () => download(writePdf(testCardObjects(), { ...page(), meta: meta('LaserBridge test card') }), 'laserbridge-test-card.pdf', 'application/pdf');
  $('zeroSvg').onclick = () => download(writeSvg(testCardObjects(), { ...page(), meta: meta('LaserBridge test card') }), 'laserbridge-test-card.svg', 'image/svg+xml');
}

// Settings, weakest first: built-in defaults, then those baked into this copy, then changes made on this computer.
function loadSettings() {
  let stored = null;
  try { stored = JSON.parse(localStorage.getItem('laserbridge.settings')); } catch (_) { /* storage not available */ }
  if (baked) Object.assign(settings, cleanSettings(baked));
  if (stored && (stored.stamp || '') === (baked ? baked.stamp : '')) Object.assign(settings, cleanSettings(stored)); // changes made on this computer to this copy
  applySettings({}, false);
}

function setup() {
  wireSetupPanel();
  wireFileDrop();
  wireAdvanced();
  wireLineTypeCard();
  wireToolbar();
  wireDownloads();
  setupPointer();
  commit(); // the empty bed is the first undo step
  if (window.top !== window.self) { $('popout').href = location.href; $('popout').hidden = false; } // embedded in another page, e.g. Google Sites
  loadSettings();
  fitBed();
}

setup();
