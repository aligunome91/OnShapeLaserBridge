// Redraws the whole page from `state`. ("Render" means draw on the screen.)
//
// LaserBridge doesn't try to update only the bits of the page that changed. After any change it
// redraws both halves from scratch: the side panel on the left and the preview of the bed on the
// right. That is plenty fast for a few dozen parts and keeps the code simple.

import { renderPreview } from './preview.js';
import { renderPanel } from './side-panel.js';

export function renderAll() {
  renderPanel();
  renderPreview();
}
