// Which part of the bed the preview shows: zooming in and out, and looking around.
//
// The preview is an SVG drawing measured in millimeters. Its "viewBox" says which rectangle of the
// bed fills the preview: its left and top edge (x, y) and its width and height (w, h), all in mm.
// Zooming in makes the rectangle smaller; looking around moves it.

import { byId } from './page-helpers.js';
import { boxOnBed } from './parts.js';
import { sizeMarkers } from './preview.js';
import { profile, state } from './state.js';

/** The rectangle of the bed the preview shows right now, in mm. */
export const visibleArea = { x: 0, y: 0, w: profile.bed.w, h: profile.bed.h };

/** Tells the preview about a change to `visibleArea`. */
export function applyVisibleArea() {
  const { x, y, w, h } = visibleArea;
  byId('view').setAttribute('viewBox', `${x} ${y} ${w} ${h}`);
  // Gap markers and ruler marks stay the same size on screen, so they need redrawing.
  sizeMarkers();
}

/**
 * Shows a rectangle of the bed (in mm), widened or heightened to the shape of the preview.
 * @param {boolean} [keepTopLeft] keep x, y at the top-left of the preview and let the extra room
 *   fall to the right or below, instead of centering the rectangle
 */
export function showArea(x, y, w, h, keepTopLeft = false) {
  const rect = byId('view').getBoundingClientRect();
  const previewShape = rect.width / Math.max(rect.height, 1) || 1.6;
  if (w / h < previewShape) {
    // Too narrow for the preview: widen it.
    const newWidth = h * previewShape;
    if (!keepTopLeft) x -= (newWidth - w) / 2;
    w = newWidth;
  } else {
    // Too wide for the preview: make it taller.
    const newHeight = w / previewShape;
    if (!keepTopLeft) y -= (newHeight - h) / 2;
    h = newHeight;
  }
  Object.assign(visibleArea, { x, y, w, h });
  applyVisibleArea();
}

/** "Fit parts": shows all the parts, plus the top-left corner of the bed. */
export function fitParts() {
  if (!state.entries.length) return fitBed();
  const boxes = state.entries.map(boxOnBed);
  const left = Math.min(0, ...boxes.map((box) => box[0]));
  const top = Math.min(0, ...boxes.map((box) => box[1]));
  const right = Math.max(...boxes.map((box) => box[2]));
  const bottom = Math.max(...boxes.map((box) => box[3]));
  const padding = Math.max(right - left, bottom - top) * 0.06 + 8;
  showArea(left - padding, top - padding, right - left + 2 * padding, bottom - top + 2 * padding, true);
}

/** "Whole bed": shows the whole bed with room around it for the ruler. */
export function fitBed() {
  showArea(-18, -18, profile.bed.w + 36, profile.bed.h + 36);
}

/** Zooms in on one point of the bed, showing `halfWidthMm` on each side of it. */
export function zoomTo(point, halfWidthMm) {
  showArea(point[0] - halfWidthMm, point[1] - halfWidthMm, 2 * halfWidthMm, 2 * halfWidthMm);
}
