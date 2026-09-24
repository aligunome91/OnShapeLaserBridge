// The panel on the left side of the page. This file redraws the whole panel; each section has its
// own file:
//   selection-card.js   "Click a line to choose what the laser does" and its buttons
//   gaps.js             "Gaps to check"
//   parts-list.js       "Parts on the bed"
//   download-checks.js  the warnings above the Download buttons

import { renderDownloadChecks } from './download-checks.js';
import { renderGaps } from './gaps.js';
import { byId } from './page-helpers.js';
import { partRow } from './parts-list.js';
import { renderSelection } from './selection-card.js';
import { state } from './state.js';

export function renderPanel() {
  // Most of the panel only shows once there is something on the bed.
  const loaded = state.entries.length > 0;
  byId('loaded').hidden = !loaded;
  byId('foot').hidden = !loaded;
  byId('advLoaded').hidden = !loaded;
  byId('drop').classList.toggle('small', loaded);

  byId('partsBox').open = state.partsListOpen;
  byId('partsTitle').textContent = `Parts on the bed (${state.entries.length})`;
  byId('parts').replaceChildren(...state.entries.map(partRow));

  renderSelection();
  renderGaps();
  renderDownloadChecks();
}
