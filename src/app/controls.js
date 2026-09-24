// Connects the rest of the buttons, sliders, and boxes on the page to what they do: the file drop
// area, the line type card, picture settings, and the toolbar above the preview.
// (Setup, Advanced, and Download have their own files.)

import {
  alignSelected,
  groupSelected,
  mirrorSelected,
  removeSelected,
  setAngle,
  spaceSelected,
  turnSelected,
  ungroupSelected,
} from './arrange.js';
import { MM_PER_INCH } from './constants.js';
import { renderDownloadChecks } from './download-checks.js';
import { markChangedAndRender, redo, undo } from './history.js';
import { setEngraveDarkness, setEngraveEdge, setLineType } from './line-types.js';
import { openFiles } from './open-files.js';
import { byId } from './page-helpers.js';
import { processEntry } from './parts.js';
import { renderSelection } from './selection-card.js';
import { selectedEntries } from './selection.js';
import { state } from './state.js';
import { fitBed, fitParts } from './zoom.js';

/** The "Drop files here" area, the file chooser, and dropping files anywhere on the page. */
export function setupFileDrop() {
  const dropArea = byId('drop');
  const chooser = byId('file');
  dropArea.onclick = () => chooser.click();
  dropArea.onkeydown = (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      chooser.click();
    }
  };
  chooser.onchange = () => {
    if (chooser.files.length) openFiles([...chooser.files]);
    chooser.value = ''; // so choosing the same file again still counts as a change
  };
  // Files can be dropped anywhere on the page; the drop area lights up while one is dragged over.
  window.addEventListener('dragover', (event) => {
    event.preventDefault();
    dropArea.classList.add('over');
  });
  window.addEventListener('dragleave', () => dropArea.classList.remove('over'));
  window.addEventListener('drop', (event) => {
    event.preventDefault();
    dropArea.classList.remove('over');
    const files = [...event.dataTransfer.files];
    if (files.length) openFiles(files);
  });
}

/** The top card of the side panel: line type buttons, darkness, edge line, and picture settings. */
export function setupLineTypeCard() {
  byId('partsBox').addEventListener('toggle', () => {
    state.partsListOpen = byId('partsBox').open;
  });
  for (const button of byId('opButtons').querySelectorAll(':scope > button')) {
    button.onclick = () => setLineType(button.dataset.op);
  }
  for (const button of byId('edgeButtons').children)
    button.onclick = () => setEngraveEdge(button.dataset.edge);

  // Darkness: the slider moves in steps of 5; the box takes any whole percent.
  byId('shade').oninput = () => {
    byId('shadeBox').value = byId('shade').value;
  };
  byId('shade').onchange = () => setEngraveDarkness(parseFloat(byId('shade').value));
  byId('shadeBox').onchange = () => {
    const percent = Math.min(100, Math.max(1, Math.round(parseFloat(byId('shadeBox').value))));
    if (Number.isFinite(percent)) {
      byId('shadeBox').value = percent;
      setEngraveDarkness(percent);
    } else {
      renderSelection(); // not a number: show the current darkness again
    }
  };

  setupPictureSettings();
  setupArrangeButtons();
}

// Line up, Center on it, Space out, Group, and Ungroup, shown when two or more parts are picked.
function setupArrangeButtons() {
  for (const button of byId('alignRow').querySelectorAll('button[data-edge]'))
    button.onclick = () => alignSelected(button.dataset.edge);
  // An empty gap box means even gaps; a number is the gap in inches.
  for (const button of byId('spaceButtons').children) {
    button.onclick = () => {
      const inches = parseFloat(byId('spaceGap').value);
      const evenGaps = !(inches >= 0);
      if (!spaceSelected(button.dataset.space, evenGaps ? null : inches * MM_PER_INCH) && evenGaps) {
        byId('spaceHint').textContent =
          'They don’t fit between the first and last without overlapping. Type a gap instead.';
      }
    };
  }
  byId('spaceGap').oninput = renderSelection; // the hint and buttons depend on the gap
  byId('group').onclick = groupSelected;
  byId('ungroup').onclick = ungroupSelected;
}

// Width, brightness, contrast, shades, and invert, for the picked pictures.
function setupPictureSettings() {
  const lookChanged = () => {
    for (const entry of selectedEntries()) {
      if (!entry.img) continue;
      entry.img.look = {
        brightness: parseFloat(byId('imgBright').value),
        contrast: parseFloat(byId('imgContrast').value),
        levels: parseInt(byId('imgLevels').value, 10),
        invert: byId('imgInvert').checked,
      };
      processEntry(entry);
    }
    markChangedAndRender();
  };
  for (const id of ['imgBright', 'imgContrast', 'imgLevels', 'imgInvert']) byId(id).onchange = lookChanged;

  byId('imgWidth').onchange = () => {
    const widthMm = parseFloat(byId('imgWidth').value) * MM_PER_INCH;
    if (!(widthMm > 1)) return; // ignore anything that isn't a sensible width
    for (const entry of selectedEntries()) {
      if (!entry.img) continue;
      entry.img.widthMm = widthMm;
      processEntry(entry);
    }
    markChangedAndRender();
  };
}

/** The toolbar above the preview: undo, redo, zoom buttons, and the tools for picked parts. */
export function setupToolbar() {
  byId('undo').onclick = undo;
  byId('redo').onclick = redo;
  byId('fit').onclick = fitParts;
  byId('fitBed').onclick = fitBed;
  byId('rotate').onclick = () => turnSelected(90);
  byId('rotateBack').onclick = () => turnSelected(-90);
  byId('mirrorLeftRight').onclick = () => mirrorSelected('x');
  byId('mirrorTopBottom').onclick = () => mirrorSelected('y');
  // While the Turn slider moves, only the preview updates; letting go saves the change.
  byId('angle').oninput = () => {
    byId('angleBox').value = byId('angle').value;
    setAngle(parseFloat(byId('angle').value), false);
  };
  byId('angle').onchange = markChangedAndRender;
  byId('angleBox').onchange = () => setAngle(parseFloat(byId('angleBox').value));
  byId('remove').onclick = removeSelected;
}

/** The two "I checked" boxes and the Material menu above the Download buttons. */
export function setupConfirmations() {
  byId('material').onchange = () => {
    state.material = byId('material').value;
    renderDownloadChecks();
  };
  byId('overlapOk').onchange = () => {
    state.overlapConfirmed = byId('overlapOk').checked;
    renderDownloadChecks();
  };
  byId('offOk').onchange = () => {
    state.offBedConfirmed = byId('offOk').checked;
    renderDownloadChecks();
  };
}
