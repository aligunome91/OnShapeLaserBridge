// "Gaps to check": places where two line ends almost meet (see join-lines.js for how they are
// found). A shape with a gap can't be cut out, so the user decides for each one whether to close
// it or leave it open. Downloading waits until every gap has a decision.

import { applyTransform } from '../shapes/geometry.js';
import { partTransform } from '../write/build-job.js';
import { MM_PER_INCH } from './constants.js';
import { markChangedAndRender } from './history.js';
import { byId, createElement } from './page-helpers.js';
import { processEntry } from './parts.js';
import { clearSelection } from './selection.js';
import { state } from './state.js';
import { formatNumber } from './text.js';
import { zoomTo } from './zoom.js';

/**
 * Every gap in every part, numbered in this order on the page. Each is { entry, partNumber, gap,
 * done }: the part, its position in the list, the gap, and whether the user said to leave it open.
 */
export function listGaps() {
  const found = [];
  state.entries.forEach((entry, partNumber) =>
    entry.part.gaps.forEach((gap) =>
      found.push({ entry, partNumber, gap, done: entry.dismissed.has(gap.key) }),
    ),
  );
  return found;
}

/** Where a gap is on the bed, in mm. */
export const gapOnBed = (entry, gap) =>
  applyTransform(partTransform(entry.part, entry.pos, entry.rot), gap.at);

export function renderGaps() {
  const gaps = listGaps();
  byId('gapsCard').hidden = gaps.length === 0;
  const list = byId('gaps');
  list.textContent = '';
  gaps.forEach(({ entry, gap, done }, index) => {
    const item = createElement('li', done ? { class: 'done' } : {});
    const width = `${formatNumber(gap.dist, 3)} mm (${formatNumber(gap.dist / MM_PER_INCH, 4)} in)`;
    item.append(
      createElement('div', {}, `Gap ${index + 1} in ${entry.name}: ${width}${done ? ' — left open' : ''}`),
    );

    const buttons = createElement('div', { class: 'row' });
    const showMe = createElement('button', {}, 'Show me');
    showMe.onclick = () => zoomTo(gapOnBed(entry, gap), 6);
    buttons.append(showMe);

    if (!done) {
      const close = createElement('button', { class: 'primary' }, 'Close this gap');
      close.onclick = () => {
        entry.links.push(gap.ends);
        clearSelection();
        processEntry(entry);
        markChangedAndRender();
      };
      const leaveOpen = createElement('button', {}, 'It is meant to be open');
      leaveOpen.onclick = () => {
        entry.dismissed.add(gap.key);
        markChangedAndRender();
      };
      buttons.append(close, leaveOpen);
    }
    item.append(buttons);
    list.append(item);
  });
}
