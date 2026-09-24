// LaserBridge starts here. The build (build.mjs) bundles this file and everything it uses into
// the single page dist/laserbridge.html.
//
// Starting up connects every control on the page to what it does, loads the saved setup, and
// shows the empty bed. After that, everything happens in response to the user: see src/README.md
// for which file handles what.

import { setupAdvanced } from './advanced.js';
import { setupConfirmations, setupFileDrop, setupLineTypeCard, setupToolbar } from './controls.js';
import { setupDownloads } from './downloads.js';
import { saveUndoStep } from './history.js';
import { setupKeyboard } from './keyboard.js';
import { setupMouse } from './mouse.js';
import { byId } from './page-helpers.js';
import { loadSavedSettings } from './settings.js';
import { setupSetupPanel } from './setup-panel.js';
import { setupTextControls } from './text-parts.js';
import { fitBed, showArea, visibleArea } from './zoom.js';

function start() {
  setupSetupPanel();
  setupFileDrop();
  setupAdvanced();
  setupLineTypeCard();
  setupToolbar();
  setupConfirmations();
  setupDownloads();
  setupMouse();
  setupKeyboard();
  setupTextControls();
  // When the window changes size, keep showing the same part of the bed.
  window.addEventListener('resize', () =>
    showArea(visibleArea.x, visibleArea.y, visibleArea.w, visibleArea.h),
  );

  saveUndoStep(); // the empty bed is the first undo step

  // Inside another page (Schoology, Google Sites), offer a link to open LaserBridge in its own tab.
  if (window.top !== window.self) {
    byId('popout').href = location.href;
    byId('popout').hidden = false;
  }

  loadSavedSettings();
  fitBed();
}

start();
