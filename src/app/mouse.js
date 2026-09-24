// The mouse in the preview of the bed:
//   click a line          pick it (Shift adds more)
//   click inside a part   pick the part (Shift adds more)
//   drag a part           move it (and any other picked parts)
//   drag a line           with "Move shapes inside a part" on: move that shape within its part
//   drag the background   draw a box: picks the parts inside it, or else the lines inside it
//   Shift + drag          draw a box that picks lines, even when it starts on top of a part
//   right-drag, middle-drag, or Space + drag   look around
//   scroll wheel          zoom

import { applyTransform } from '../shapes/geometry.js';
import { biggestFirst, withItsGroup } from './groups.js';
import { markChangedAndRender } from './history.js';
import { bedToPartDirection, moveShapes } from './move-shapes.js';
import { byId, createSvgElement } from './page-helpers.js';
import { boxOnBed, entryTransform } from './parts.js';
import { renderMarkers, transformAttribute } from './preview.js';
import { renderAll } from './render.js';
import { clearSelection, selectPart, selectedPaths, toggleInSelection } from './selection.js';
import { lineKey, state } from './state.js';
import { applyVisibleArea, visibleArea } from './zoom.js';

// The mouse has to move this many pixels before a press counts as a drag instead of a click.
// A laptop trackpad slides a few pixels while it is pressed down; at 4 pixels, a click on a line
// often turned into a tiny drag that moved the whole part instead of picking the line.
const DRAG_THRESHOLD_PIXELS = 10;

// Zoom limits: the preview never shows less than 0.5 mm across, or more than 5 m.
const MIN_VISIBLE_MM = 0.5;
const MAX_VISIBLE_MM = 5000;

let spaceHeld = false;

// What the mouse is doing between pressing and letting go, or null when no button is down.
let drag = null;

/** Space + drag looks around. keyboard.js calls this when Space goes down or up. */
export function setSpaceHeld(held) {
  spaceHeld = held;
  byId('view').classList.toggle('pan', held);
}

// How many mm of the bed one screen pixel covers right now.
function mmPerScreenPixel() {
  const rect = byId('view').getBoundingClientRect();
  return Math.max(visibleArea.w / rect.width, visibleArea.h / rect.height);
}

// The spot on the bed (in mm) under the mouse. The visible area is centered in the preview.
function bedPointUnderMouse(event) {
  const rect = byId('view').getBoundingClientRect();
  const mmPerPixel = mmPerScreenPixel();
  return [
    visibleArea.x + visibleArea.w / 2 + (event.clientX - rect.left - rect.width / 2) * mmPerPixel,
    visibleArea.y + visibleArea.h / 2 + (event.clientY - rect.top - rect.height / 2) * mmPerPixel,
  ];
}

/** Connects the mouse to the preview. Called once when the page starts. */
export function setupMouse() {
  const view = byId('view');
  view.addEventListener('wheel', zoomWithWheel, { passive: false });
  view.addEventListener('contextmenu', (event) => event.preventDefault()); // right-drag looks around instead
  view.addEventListener('pointerdown', startDrag);
  view.addEventListener('pointermove', continueDrag);
  view.addEventListener('pointerup', finishDrag);
  view.addEventListener('pointercancel', finishDrag);
}

// Zooms in or out, keeping the spot under the mouse where it is.
function zoomWithWheel(event) {
  event.preventDefault();
  const zoomFactor = Math.exp(Math.max(-1, Math.min(1, event.deltaY / 100)) * 0.25);
  const newWidth = Math.min(MAX_VISIBLE_MM, Math.max(MIN_VISIBLE_MM, visibleArea.w * zoomFactor));
  const scale = newWidth / visibleArea.w;
  const [mouseX, mouseY] = bedPointUnderMouse(event);
  Object.assign(visibleArea, {
    x: mouseX - (mouseX - visibleArea.x) * scale,
    y: mouseY - (mouseY - visibleArea.y) * scale,
    w: newWidth,
    h: visibleArea.h * scale,
  });
  applyVisibleArea();
}

// A button went down: work out what kind of drag this would be.
function startDrag(event) {
  const looking = event.button === 1 || event.button === 2 || spaceHeld;
  if (!looking && event.button !== 0) return;
  const target = event.target;
  const partElement = looking ? null : target.closest('.part');
  const onALine = target.dataset && target.dataset.path !== undefined;

  let mode;
  if (looking) mode = 'pan';
  else if (partElement && !event.shiftKey) mode = state.editingShapes && onALine ? 'shape' : 'part';
  else mode = 'box';

  drag = {
    mode,
    linesOnly: Boolean(partElement) && event.shiftKey, // Shift + drag on a part picks lines instead
    x: event.clientX, // where the button went down, in screen pixels
    y: event.clientY,
    moved: false,
    shift: event.shiftKey,
    start: bedPointUnderMouse(event),
    part: partElement ? parseInt(partElement.dataset.part, 10) : -1,
    pathId: target.dataset ? target.dataset.path : undefined,
    areaX: visibleArea.x,
    areaY: visibleArea.y,
  };
  // Keep getting mouse moves even if the mouse leaves the preview.
  try {
    byId('view').setPointerCapture(event.pointerId);
  } catch (error) {
    // Not a real pointer; nothing to capture.
  }
}

// The mouse moved with a button down.
function continueDrag(event) {
  if (!drag) return;
  const dx = event.clientX - drag.x;
  const dy = event.clientY - drag.y;
  if (!drag.moved) {
    if (Math.hypot(dx, dy) < DRAG_THRESHOLD_PIXELS) return;
    drag.moved = true;
    beginDragging();
  }
  const mmPerPixel = mmPerScreenPixel();
  if (drag.mode === 'part') dragParts(dx * mmPerPixel, dy * mmPerPixel);
  else if (drag.mode === 'shape') dragShapes(dx * mmPerPixel, dy * mmPerPixel);
  else if (drag.mode === 'pan') {
    visibleArea.x = drag.areaX - dx * mmPerPixel;
    visibleArea.y = drag.areaY - dy * mmPerPixel;
    applyVisibleArea();
  } else stretchBox(bedPointUnderMouse(event));
}

// The press has just turned into a drag.
function beginDragging() {
  const view = byId('view');
  if (drag.mode === 'part') {
    // Dragging a part that isn't picked picks just that one (and its group) first. Shift keeps
    // the others.
    if (!state.selectedParts.has(drag.part)) {
      state.selectedLines.clear();
      if (!drag.shift) state.selectedParts.clear();
      withItsGroup(drag.part).forEach((partNumber) => state.selectedParts.add(partNumber));
      renderAll();
    }
    // Remember where every picked part started.
    drag.from = new Map(
      [...state.selectedParts].map((partNumber) => [partNumber, state.entries[partNumber].pos.slice()]),
    );
  }
  if (drag.mode === 'shape') {
    // Dragging a shape that isn't picked picks just that one first.
    const key = lineKey(drag.part, drag.pathId);
    if (!state.selectedLines.has(key)) {
      clearSelection();
      state.selectedLines.add(key);
      renderAll();
    }
    state.selectedParts.clear();
  }
  if (drag.mode === 'box') {
    drag.band = createSvgElement('rect', { class: 'band' });
    view.append(drag.band);
  }
  if (drag.mode !== 'box') view.classList.add('drag');
}

// Moves the picked parts with the mouse. Only their transforms change while dragging; the rest of
// the page is redrawn when the button is let go.
function dragParts(dxMm, dyMm) {
  const view = byId('view');
  for (const [partNumber, from] of drag.from) {
    const entry = state.entries[partNumber];
    entry.pos = [from[0] + dxMm, from[1] + dyMm];
    const group = view.querySelector(`.part[data-part="${partNumber}"]`);
    if (group) group.setAttribute('transform', transformAttribute(entryTransform(entry)));
  }
  renderMarkers();
}

// Shows the picked shapes following the mouse. They are really moved (moveShapes) when the button
// is let go.
function dragShapes(dxMm, dyMm) {
  const view = byId('view');
  drag.delta = [dxMm, dyMm];
  for (const line of selectedPaths()) {
    const transform = entryTransform(line.entry);
    const offset = bedToPartDirection(transform, dxMm, dyMm);
    const drawn = view.querySelectorAll(`.part[data-part="${line.partNumber}"] [data-pid="${line.path.id}"]`);
    for (const element of drawn) element.setAttribute('transform', `translate(${offset[0]} ${offset[1]})`);
  }
}

// Stretches the selection box from where the drag started to `corner`.
function stretchBox(corner) {
  const start = drag.start;
  drag.rect = [
    Math.min(start[0], corner[0]),
    Math.min(start[1], corner[1]),
    Math.max(start[0], corner[0]),
    Math.max(start[1], corner[1]),
  ];
  drag.band.setAttribute('x', drag.rect[0]);
  drag.band.setAttribute('y', drag.rect[1]);
  drag.band.setAttribute('width', drag.rect[2] - drag.rect[0]);
  drag.band.setAttribute('height', drag.rect[3] - drag.rect[1]);
}

/**
 * Picks what is inside a box on the bed: the whole parts inside it (with their groups) if there
 * are any, otherwise the lines that are entirely inside it.
 * @param {number[]} box      [left, top, right, bottom] in mm
 * @param {boolean} adding    Shift was held: add to what is already picked
 * @param {boolean} linesOnly pick lines even if whole parts are inside
 */
function selectInsideBox(box, adding, linesOnly) {
  const inside = (b) => b[0] >= box[0] && b[1] >= box[1] && b[2] <= box[2] && b[3] <= box[3];
  const wholeParts = linesOnly
    ? []
    : state.entries
        .map((entry, partNumber) => (inside(boxOnBed(entry)) ? partNumber : -1))
        .filter((n) => n >= 0);
  if (!adding) clearSelection();
  if (wholeParts.length) {
    // A group comes whole, and the biggest piece is picked first so it stays still when lining up.
    state.selectedLines.clear();
    biggestFirst(wholeParts).forEach((partNumber) => state.selectedParts.add(partNumber));
    return;
  }
  state.selectedParts.clear();
  state.entries.forEach((entry, partNumber) => {
    const partBox = boxOnBed(entry);
    const missesTheBox =
      partBox[2] < box[0] || partBox[0] > box[2] || partBox[3] < box[1] || partBox[1] > box[3];
    if (missesTheBox) return;
    const transform = entryTransform(entry);
    for (const path of entry.part.paths) {
      const allPointsInside = path.poly.every((point) => {
        const [x, y] = applyTransform(transform, point);
        return x >= box[0] && x <= box[2] && y >= box[1] && y <= box[3];
      });
      if (allPointsInside) state.selectedLines.add(lineKey(partNumber, path.id));
    }
  });
}

// The button was let go: finish the drag, or treat it as a click.
function finishDrag() {
  if (!drag) return;
  const finished = drag;
  drag = null;
  byId('view').classList.remove('drag');
  if (finished.band) finished.band.remove();

  if (finished.moved) {
    if (finished.mode === 'part') markChangedAndRender();
    if (finished.mode === 'shape' && finished.delta) moveShapes(finished.delta[0], finished.delta[1]);
    if (finished.mode === 'box' && finished.rect) {
      selectInsideBox(finished.rect, finished.shift, finished.linesOnly);
      renderAll();
    }
    return;
  }
  if (finished.mode === 'pan') return;
  click(finished);
}

// A click without dragging: on a line picks the line, inside a part picks the part, and on the
// background lets go of everything.
function click({ part, pathId, shift }) {
  if (part >= 0 && pathId !== undefined) {
    state.selectedParts.clear();
    toggleInSelection(state.selectedLines, lineKey(part, pathId), shift);
    renderAll();
  } else if (part >= 0) {
    selectPart(part, shift);
  } else {
    clearSelection();
    renderAll();
  }
}
