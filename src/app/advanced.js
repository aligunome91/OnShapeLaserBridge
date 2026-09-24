// The Advanced section of the side panel: how close line ends must be to join, and moving shapes
// inside a part. (The laser test card buttons in the same section are in downloads.js.)

import { MM_PER_INCH } from './constants.js';
import { markChanged } from './history.js';
import { moveShapes, resetShapes } from './move-shapes.js';
import { byId } from './page-helpers.js';
import { processEntry } from './parts.js';
import { renderAll } from './render.js';
import { renderSelection } from './selection-card.js';
import { clearSelection } from './selection.js';
import { state } from './state.js';
import { formatNumber } from './text.js';

// The "Join ends within" slider goes from 0 to 1 but covers 0.001 mm to 0.1 mm evenly by
// powers of ten, so the small values get as much room on the slider as the large ones.
const toleranceFromSlider = (position) => 10 ** (-3 + position * 2);
const sliderFromTolerance = (tolerance) => (Math.log10(tolerance) + 3) / 2;

/** Shows the current join tolerance on the slider and in words. */
export function showTolerance() {
  byId('tol').value = sliderFromTolerance(state.tolerance);
  byId('tolValue').textContent = `${formatNumber(state.tolerance, 3)} mm`;
}

/** Connects the controls in Advanced. Called once when the page starts. */
export function setupAdvanced() {
  // While the slider moves, every part is worked out again so the result shows right away.
  byId('tol').oninput = () => {
    state.tolerance = toleranceFromSlider(parseFloat(byId('tol').value));
    showTolerance();
    clearSelection(); // lines may be joined differently now, so old picks no longer apply
    state.entries.forEach(processEntry);
    markChanged(false);
    renderAll();
  };
  // Letting go of the slider saves one undo step.
  byId('tol').onchange = () => markChanged();
  showTolerance();

  byId('editShapes').onchange = () => {
    state.editingShapes = byId('editShapes').checked;
    renderSelection();
  };
  // "Move by" boxes are in inches.
  byId('moveApply').onclick = () =>
    moveShapes(
      (parseFloat(byId('moveX').value) || 0) * MM_PER_INCH,
      (parseFloat(byId('moveY').value) || 0) * MM_PER_INCH,
    );
  byId('moveReset').onclick = resetShapes;
}
