// The preview of the laser bed on the right side of the page. It is an SVG drawing measured in
// millimeters, redrawn from scratch after every change.
//
// Each part is a group (<g>) moved into place with a transform, so its lines keep the numbers
// they had in the file. Inside the group, every line is drawn as a few layers:
//   fill   the gray inside a raster engraving
//   halo   a thick highlight behind a picked line
//   line   the line itself, colored by line type
//   hit    an invisible, extra-wide copy on top, so thin lines are easy to click

import { svgPathData } from '../write/write-svg.js';
import { grayFor } from '../write/build-job.js';
import { MM_PER_INCH } from './constants.js';
import { findLayoutProblems } from './download-checks.js';
import { gapOnBed, listGaps } from './gaps.js';
import { pickedUnits, unitBox, withItsGroup } from './groups.js';
import { extraLineTypeFor } from './line-types.js';
import { byId, createSvgElement } from './page-helpers.js';
import { entryTransform } from './parts.js';
import { lineKey, profile, settings, state } from './state.js';
import { rgbToCss } from './text.js';
import { applyVisibleArea, visibleArea } from './zoom.js';

/** A transform (see geometry.js) written the way SVG wants it. */
export const transformAttribute = (transform) => `matrix(${transform.join(' ')})`;

export function renderPreview() {
  const view = byId('view');
  view.textContent = '';
  const { w: bedWidth, h: bedHeight } = profile.bed;
  const margin = profile.margin;
  view.append(createSvgElement('rect', { class: 'bed', x: 0, y: 0, width: bedWidth, height: bedHeight }));
  // The dashed line near the edge: the laser can't quite reach the very edge of the bed.
  view.append(
    createSvgElement('rect', {
      class: 'margin',
      x: margin,
      y: margin,
      width: bedWidth - 2 * margin,
      height: bedHeight - 2 * margin,
    }),
  );
  view.append(createSvgElement('g', { id: 'ruler' }));

  const { off } = findLayoutProblems();
  // The part (or group) picked first stays still when lining up; it gets a solid outline.
  const units = pickedUnits();
  const anchor = new Set(units.length > 1 ? units[0] : []);
  state.entries.forEach((entry, partNumber) =>
    view.append(drawPart(entry, partNumber, off.includes(entry), anchor.has(partNumber))),
  );
  drawGroupBoxes(view);

  view.append(createSvgElement('g', { id: 'markers' }));
  renderMarkers();
  applyVisibleArea();
}

// One part: a group holding its outline box (for clicking and dragging), its picture if it is one,
// and its lines.
function drawPart(entry, partNumber, isOffBed, isAnchor) {
  const { part } = entry;
  const classes = ['part'];
  if (state.selectedParts.has(partNumber)) classes.push('selected');
  if (isAnchor) classes.push('anchor');
  if (isOffBed) classes.push('off');
  const group = createSvgElement('g', {
    class: classes.join(' '),
    'data-part': partNumber,
    transform: transformAttribute(entryTransform(entry)),
  });
  group.append(
    createSvgElement('rect', {
      class: 'handle',
      x: part.bbox[0],
      y: part.bbox[1],
      width: part.bbox[2] - part.bbox[0],
      height: part.bbox[3] - part.bbox[1],
    }),
  );
  if (part.image) {
    // Parts are measured with y going up, but pictures are stored top row first, so flip it.
    group.append(
      createSvgElement('image', {
        transform: `matrix(${part.bbox[2]} 0 0 ${-part.bbox[3]} 0 ${part.bbox[3]})`,
        width: 1,
        height: 1,
        preserveAspectRatio: 'none',
        href: part.image.url,
        'pointer-events': 'none',
      }),
    );
  }

  // Fills and halos go straight into the group; lines and click targets are collected and added
  // last, so they sit on top of every fill.
  const onTop = [];
  for (const path of part.paths) {
    const pathData = svgPathData(path.sub);
    if (path.fill && path.closed) group.append(drawFill(part, path, pathData));
    if (state.selectedLines.has(lineKey(partNumber, path.id))) {
      group.append(createSvgElement('path', { class: 'halo', d: pathData, 'data-pid': path.id }));
    }
    if (path.line) onTop.push(drawLine(path, pathData));
    else if (!path.fill) {
      // Not lasered: drawn faintly so it can still be clicked and changed.
      onTop.push(createSvgElement('path', { class: path.op === 'hole' ? 'hole' : 'ignore', d: pathData }));
    }
    onTop.push(
      createSvgElement('path', { class: 'hit', d: pathData, 'data-path': path.id, 'data-pid': path.id }),
    );
  }
  group.append(...onTop);
  return group;
}

// A dotted box around each group, so it is clear which parts stick together.
function drawGroupBoxes(view) {
  const drawn = new Set();
  state.entries.forEach((entry, partNumber) => {
    if (!entry.group || drawn.has(entry.group)) return;
    drawn.add(entry.group);
    const unit = withItsGroup(partNumber);
    const [left, top, right, bottom] = unitBox(unit);
    const pad = 1.5; // mm, so the box doesn't sit right on the parts' lines
    view.append(
      createSvgElement('rect', {
        class: `group-box${state.selectedParts.has(partNumber) ? ' selected' : ''}`,
        x: left - pad,
        y: top - pad,
        width: right - left + 2 * pad,
        height: bottom - top + 2 * pad,
      }),
    );
  });
}

// The gray fill of a raster engraving. Shapes directly inside it are added to the same SVG path;
// with the even-odd rule they come out as holes (the middle of an "O" stays clear).
function drawFill(part, path, pathData) {
  const holes = part.paths
    .filter((inner) => inner.parent === path && inner.closed && inner.op !== 'ignore')
    .map((inner) => svgPathData(inner.sub));
  // Never pure black on screen, so the lines drawn on top stay visible.
  const screenGray = grayFor(Math.min(path.shade, 87));
  return createSvgElement('path', {
    class: 'fill',
    d: [pathData, ...holes].join(' '),
    'data-path': path.id,
    'data-pid': path.id,
    style: `fill: rgb(${screenGray.join(',')})`,
  });
}

// A lasered line. Cut and score lines are colored by the stylesheet; the shop's own line types
// carry their color with them.
function drawLine(path, pathData) {
  if (!path.line.startsWith('pen-')) {
    return createSvgElement('path', { class: path.line, d: pathData, 'data-pid': path.id });
  }
  // A line type that has since been removed from Setup falls back to looking like Vector engrave.
  const extra = extraLineTypeFor(path.line) || { rgb: settings.score, cuts: false };
  return createSvgElement('path', {
    class: extra.cuts ? 'cut' : 'score',
    style: `stroke: ${rgbToCss(extra.rgb)}`,
    d: pathData,
    'data-pid': path.id,
  });
}

/** Draws the numbered circles that mark gaps. */
export function renderMarkers() {
  const layer = byId('markers');
  if (!layer) return;
  layer.textContent = '';
  listGaps().forEach(({ entry, gap, done }, index) => {
    const at = gapOnBed(entry, gap);
    const marker = createSvgElement('g', { class: 'marker', 'data-x': at[0], 'data-y': at[1] });
    marker.append(createSvgElement('circle', { class: done ? 'gap done' : 'gap', cx: at[0], cy: at[1] }));
    const label = createSvgElement('text', { x: at[0], y: at[1] });
    label.textContent = `Gap ${index + 1}`;
    marker.append(label);
    layer.append(marker);
  });
  sizeMarkers();
}

/**
 * Keeps the gap markers and the ruler the same size on screen however far in or out the preview
 * is zoomed. Everything in the preview is in mm, so each size is worked out from how many mm one
 * screen pixel covers right now.
 */
export function sizeMarkers() {
  const view = byId('view');
  const rect = view.getBoundingClientRect();
  const mmPerPixel = Math.max(
    visibleArea.w / Math.max(rect.width, 1),
    visibleArea.h / Math.max(rect.height, 1),
  );
  drawRuler(mmPerPixel);
  for (const marker of view.querySelectorAll('.marker')) {
    marker.querySelector('circle').setAttribute('r', 9 * mmPerPixel);
    const label = marker.querySelector('text');
    label.setAttribute('font-size', 13 * mmPerPixel);
    label.setAttribute('stroke-width', 3 * mmPerPixel);
    label.setAttribute('x', parseFloat(marker.dataset.x) + 12 * mmPerPixel);
    label.setAttribute('y', parseFloat(marker.dataset.y) + 4 * mmPerPixel);
  }
}

// Inch marks along the top and left edges of the bed. Zoomed out, only every few inches is
// numbered; zoomed in, quarter and half inches get tick marks too.
function drawRuler(mmPerPixel) {
  const layer = byId('ruler');
  if (!layer) return;
  layer.textContent = '';
  const pixelsPerInch = MM_PER_INCH / mmPerPixel;
  // Number every 1, 2, 6, or 12 inches: whichever leaves at least 26 pixels between numbers.
  const numberEvery = [1, 2, 6, 12].find((inches) => inches * pixelsPerInch >= 26) || 24;
  const tickEvery = pixelsPerInch >= 80 ? 0.25 : pixelsPerInch >= 36 ? 0.5 : 1;

  let ticks = ''; // all tick marks go into one SVG path
  for (const [length, isLeftEdge] of [
    [profile.bed.w, false],
    [profile.bed.h, true],
  ]) {
    for (let i = 0; i * tickEvery * MM_PER_INCH <= length + 1e-6; i++) {
      const inches = i * tickEvery;
      const mm = inches * MM_PER_INCH;
      const wholeInch = Number.isInteger(inches);
      const tickLength = (wholeInch ? (inches % numberEvery === 0 ? 7 : 5) : 3) * mmPerPixel;
      ticks += isLeftEdge ? `M${-tickLength} ${mm}H0` : `M${mm} ${-tickLength}V0`;
      // The 0 is shown once, on the top edge.
      if (wholeInch && inches % numberEvery === 0 && (inches > 0 || !isLeftEdge)) {
        const label = createSvgElement('text', {
          class: 'rule',
          'font-size': 11 * mmPerPixel,
          x: isLeftEdge ? -10 * mmPerPixel : mm,
          y: isLeftEdge ? mm + 4 * mmPerPixel : -10 * mmPerPixel,
          'text-anchor': isLeftEdge ? 'end' : 'middle',
        });
        label.textContent = inches;
        layer.append(label);
      }
    }
  }
  layer.append(createSvgElement('path', { class: 'rule', d: ticks }));
}
