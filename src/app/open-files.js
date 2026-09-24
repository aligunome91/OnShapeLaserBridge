// Opening files dropped on the page or picked with the file chooser: drawings (DXF, SVG, PDF),
// pictures (PNG, JPEG, ...), and LaserBridge settings files (.json).

import { readVectorFile } from '../read/read-file.js';
import { opsFromColors } from '../shapes/process-part.js';
import { placedSize } from '../write/build-job.js';
import { MM_PER_INCH } from './constants.js';
import { markChanged } from './history.js';
import { byId } from './page-helpers.js';
import { newEntry, nextFreeSpot, processEntry } from './parts.js';
import { DEFAULT_LOOK, PICTURE_FILE_NAMES, loadPicture } from './pictures.js';
import { renderAll } from './render.js';
import { loadSettingsText } from './settings.js';
import { profile, state } from './state.js';
import { fitParts } from './zoom.js';

/**
 * Opens each file and adds it to the bed. A file that can't be read is skipped, and the reason is
 * shown in the red box at the top of the side panel.
 * @param {File[]} files
 */
export async function openFiles(files) {
  byId('error').hidden = true;
  const errors = [];
  for (const file of files) {
    try {
      if (/\.json$/i.test(file.name)) {
        loadSettingsText(await file.text(), file.name);
        continue;
      }
      const entry = isPicture(file) ? await pictureEntry(file) : await drawingEntry(file);
      entry.pos = nextFreeSpot(placedSize(entry.part, 0));
      state.entries.push(entry);
    } catch (error) {
      errors.push(`Could not read "${file.name}". ${error.message}`);
    }
  }
  if (errors.length) {
    byId('error').textContent = errors.join(' ');
    byId('error').hidden = false;
  }
  markChanged();
  renderAll();
  fitParts();
}

const isPicture = (file) =>
  PICTURE_FILE_NAMES.test(file.name) || /^image\/(png|jpeg|gif|webp|bmp)/.test(file.type);

// A picture starts 4 inches wide, or narrower if that would make it taller than the bed.
async function pictureEntry(file) {
  const picture = await loadPicture(file);
  const tallestAllowed = profile.bed.h - 2 * profile.margin;
  const widthMm = Math.min(4 * MM_PER_INCH, tallestAllowed * (picture.wPx / picture.hPx));
  const entry = newEntry(file.name, picture, 'mm', { img: { widthMm, look: { ...DEFAULT_LOOK } } });
  processEntry(entry);
  return entry;
}

async function drawingEntry(file) {
  const drawing = await readVectorFile(file.name, await file.arrayBuffer(), {
    defaultUnit: profile.defaultUnit,
  });
  if (!drawing.rawPrims.length) {
    throw new Error(
      drawing.kind === 'pdf'
        ? 'No drawn lines were found in it. If it has several pages or placed artwork, save it as SVG instead.'
        : 'No lines, arcs, or curves were found in it.',
    );
  }
  const entry = newEntry(file.name, drawing, drawing.units.unit);
  processEntry(entry);
  if (drawing.hints) {
    // SVG and PDF files come with colors: red lines become Vector cut, blue Vector engrave, and
    // dark fills Raster engrave. Those choices can only be made once the lines are joined into shapes.
    entry.ops = opsFromColors(drawing, entry.part);
    processEntry(entry);
  }
  return entry;
}
