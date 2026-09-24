// Keyboard shortcuts. The full list is in the "Mouse and keys" box on the page (index.html).
//
//   X C V B              set picked lines to Skip, Vector cut, Vector engrave, Raster engrave
//                        (plus any keys given to the shop's own line types in Setup)
//   R, Shift+R           turn picked parts 90° right or left
//   M, Shift+M           mirror picked parts left to right, or top to bottom
//   Delete, Backspace    remove picked parts
//   arrow keys           nudge picked parts 1 mm (Shift: 10 mm); with "Move shapes inside a part"
//                        on and lines picked, nudge those shapes instead
//   Ctrl+Z, Ctrl+Shift+Z, Ctrl+Y   undo, redo, redo
//   Ctrl+C, Ctrl+V       copy and paste parts
//   Ctrl+G, Ctrl+Shift+G group, ungroup the picked parts
//   Ctrl+A               pick all parts
//   Esc                  pick nothing
//   Space (held)         drag to look around
// On a Mac, Cmd works wherever Ctrl is listed.

import {
  copySelected,
  groupSelected,
  mirrorSelected,
  nudgeSelected,
  paste,
  removeSelected,
  turnSelected,
  ungroupSelected,
} from './arrange.js';
import { LINE_TYPE_KEYS } from './constants.js';
import { biggestFirst } from './groups.js';
import { redo, undo } from './history.js';
import { setLineType } from './line-types.js';
import { setSpaceHeld } from './mouse.js';
import { moveShapes } from './move-shapes.js';
import { renderAll } from './render.js';
import { clearSelection } from './selection.js';
import { settings, state } from './state.js';

/** Connects the keyboard shortcuts. Called once when the page starts. */
export function setupKeyboard() {
  window.addEventListener('keydown', handleKey);
  window.addEventListener('keyup', (event) => {
    if (event.key === ' ') setSpaceHeld(false);
  });
  // Switching to another window while holding Space means the page never hears Space come back
  // up, which would leave every click looking around instead of picking.
  window.addEventListener('blur', () => setSpaceHeld(false));
}

// For arrow keys: how far to move right and down (negative is left or up).
function arrowDirection(key, step) {
  const dx = key === 'arrowleft' ? -step : key === 'arrowright' ? step : 0;
  const dy = key === 'arrowup' ? -step : key === 'arrowdown' ? step : 0;
  return [dx, dy];
}

function handleKey(event) {
  // Typing in a box on the page is just typing.
  const target = event.target;
  if (target.closest && target.closest('input, textarea, select')) return;
  const key = event.key.toLowerCase();

  if (key === ' ') {
    setSpaceHeld(true);
    // Stop the page from scrolling, but let Space still press a focused button.
    if (!(target.closest && target.closest('button, summary'))) event.preventDefault();
    return;
  }

  if (event.metaKey || event.ctrlKey) {
    handleCtrlKey(event, key);
    return;
  }
  if (event.altKey) return;

  // Line type keys act on picked lines.
  const extraType = settings.extras.find((extra) => extra.key === key);
  const op = LINE_TYPE_KEYS[key] || (extraType && `pen-${extraType.id}`);
  if (op && state.selectedLines.size) {
    event.preventDefault();
    setLineType(op);
    return;
  }

  if (key === 'escape') {
    clearSelection();
    renderAll();
    return;
  }

  const step = event.shiftKey ? 10 : 1; // mm

  if (state.editingShapes && state.selectedLines.size && key.startsWith('arrow')) {
    event.preventDefault();
    moveShapes(...arrowDirection(key, step));
    return;
  }

  // The rest act on picked parts.
  if (!state.selectedParts.size) return;
  if (key === 'r') turnSelected(event.shiftKey ? -90 : 90);
  else if (key === 'm') mirrorSelected(event.shiftKey ? 'y' : 'x');
  else if (key === 'delete' || key === 'backspace') removeSelected();
  else if (key.startsWith('arrow')) nudgeSelected(...arrowDirection(key, step));
  else return; // not a shortcut: let the browser handle it
  event.preventDefault();
}

// Ctrl (or Cmd on a Mac) shortcuts. Ctrl+C and Ctrl+V are only taken over when there are parts to
// copy or paste, so copying text on the page still works.
function handleCtrlKey(event, key) {
  if (key === 'z') {
    event.preventDefault();
    if (event.shiftKey) redo();
    else undo();
  } else if (key === 'y') {
    event.preventDefault();
    redo();
  } else if (key === 'c') {
    if (copySelected()) event.preventDefault();
  } else if (key === 'v' && state.clipboard.length) {
    event.preventDefault();
    paste();
  } else if (key === 'g' && state.selectedParts.size) {
    event.preventDefault();
    if (event.shiftKey) ungroupSelected();
    else groupSelected();
  } else if (key === 'a' && state.entries.length) {
    event.preventDefault();
    state.selectedLines.clear();
    state.selectedParts = new Set(biggestFirst(state.entries.map((entry, partNumber) => partNumber)));
    renderAll();
  }
}
