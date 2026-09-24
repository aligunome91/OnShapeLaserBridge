// The "Parts on the bed" list in the side panel: one row per part, with a Details link that shows
// what LaserBridge read from the file and what it did to it.

import { MM_PER_INCH, UNIT_NAMES } from './constants.js';
import { groupLabels } from './groups.js';
import { markChangedAndRender } from './history.js';
import { lineTypeName } from './line-types.js';
import { createElement } from './page-helpers.js';
import { entrySize, processEntry } from './parts.js';
import { clearSelection, selectPart } from './selection.js';
import { renderPanel } from './side-panel.js';
import { state } from './state.js';
import { formatNumber, plural, sizeText } from './text.js';
import { fontName } from './text-parts.js';

/** One row of the parts list: name, size, and a Details link. */
export function partRow(entry, partNumber) {
  const size = entrySize(entry);
  const row = createElement('div', {
    class: `part-row${state.selectedParts.has(partNumber) ? ' selected' : ''}`,
  });
  const head = createElement('div', { class: 'part-head' });

  const name = createElement('button', { class: 'part-name', title: 'Select this part' }, entry.name);
  name.onclick = (event) => selectPart(partNumber, event.shiftKey);

  const details = createElement(
    'button',
    { class: 'mini', 'aria-expanded': String(Boolean(entry.open)) },
    entry.open ? 'Hide' : 'Details',
  );
  details.onclick = () => {
    entry.open = !entry.open;
    renderPanel();
  };

  const sizeInInches = `${formatNumber(size[0] / MM_PER_INCH, 2)} × ${formatNumber(size[1] / MM_PER_INCH, 2)} in`;
  // Say so when a part is mirrored: a part flipped by accident is an easy mistake to miss.
  const mirrored = entry.mirror ? ', mirrored' : '';
  const grouped = entry.group ? `, group ${groupLabels().get(entry.group)}` : '';
  head.append(
    name,
    createElement('span', { class: 'part-size' }, sizeInInches + mirrored + grouped),
    details,
  );
  row.append(head);
  if (entry.open) row.append(partDetails(entry, size));
  return row;
}

// The unfolded Details: exact size, units, how many of each line type, clean-up notes, and layers.
function partDetails(entry, size) {
  const { part, file } = entry;

  // Changing the units or the layers starts the part over, so earlier gap decisions no longer apply.
  const readAgain = () => {
    entry.links = [];
    entry.dismissed.clear();
    clearSelection();
    processEntry(entry);
    markChangedAndRender();
  };

  const body = createElement('div', { class: 'part-body' });
  body.append(createElement('p', {}, sizeText(size)));
  body.append(unitsLine(entry, file, readAgain));
  body.append(createElement('p', { class: 'counts' }, lineCounts(part)));

  const notes = cleanUpNotes(part, file);
  if (notes.children.length) body.append(notes);

  const layerNames = Object.keys(file.layers);
  if (layerNames.length > 1) body.append(layerSwitches(file, layerNames, readAgain));
  return body;
}

// What the size was measured in, with a link to switch between inches and millimeters when the
// file doesn't say.
function unitsLine(entry, file, readAgain) {
  if (entry.text) {
    const inches = formatNumber(entry.text.capHeightMm / MM_PER_INCH, 3);
    return createElement(
      'p',
      { class: 'hint' },
      `Text in ${fontName(entry.text.font)}, capital letters ${inches} in tall. Select it to change the words.`,
    );
  }
  if (file.kind === 'image') {
    const pixelsPerInch = Math.round(file.wPx / (entry.img.widthMm / MM_PER_INCH));
    return createElement(
      'p',
      { class: 'hint' },
      `Picture, ${file.wPx} × ${file.hPx} pixels (${pixelsPerInch} per inch). Engraved as a raster. Select it to change its size and look.`,
    );
  }
  if (file.fixedUnits) {
    // SVG and PDF files say their own size and come with colors.
    return createElement(
      'p',
      { class: 'hint' },
      `Size taken from the ${file.kind.toUpperCase()} file. Red lines were set to Vector cut, blue to Vector engrave, dark fills to Raster engrave.`,
    );
  }
  const otherUnit = entry.unit === 'in' ? 'mm' : 'in';
  const line = createElement('p', { class: 'hint' }, `Read as ${UNIT_NAMES[entry.unit]}. Size wrong? `);
  const switchUnits = createElement('button', { class: 'link' }, `Switch to ${UNIT_NAMES[otherUnit]}`);
  switchUnits.onclick = () => {
    entry.unit = otherUnit;
    readAgain();
  };
  line.append(switchUnits, '.');
  return line;
}

// "4 vector cut · 1 raster engrave": how many lines of each type the part has.
function lineCounts(part) {
  const counts = {};
  const countOne = (name) => {
    counts[name] = (counts[name] || 0) + 1;
  };
  for (const path of part.paths) {
    if (path.fill) countOne('raster engrave');
    if (path.line && path.op !== 'hole') countOne(lineTypeName(path.line).toLowerCase());
    if (path.op === 'ignore') countOne('skip');
  }
  return Object.keys(counts)
    .filter((name) => counts[name])
    .map((name) => `${counts[name]} ${name}`)
    .join(' · ');
}

// A bulleted list of what LaserBridge fixed or left out when reading the file.
function cleanUpNotes(part, file) {
  const notes = createElement('ul', { class: 'notices' });
  const note = (text) => notes.append(createElement('li', {}, text));
  if (part.duplicatesRemoved) {
    note(
      `Removed ${plural(part.duplicatesRemoved, 'line', 'lines')} stacked on top of other lines, so the laser does not pass twice.`,
    );
  }
  if (part.bridges)
    note(`Joined ${plural(part.bridges, 'small gap', 'small gaps')} with a short straight line.`);
  if (part.junctions.length) {
    note(
      `${plural(part.junctions.length, 'place', 'places')} where three or more lines meet. Those shapes may show as open.`,
    );
  }
  const ignored = Object.entries(file.ignored);
  if (ignored.length) {
    note(`Left out (not geometry): ${ignored.map(([type, count]) => `${count} ${type}`).join(', ')}.`);
  }
  const layerNames = Object.keys(file.layers);
  const layersOff = layerNames.filter((name) => !file.layers[name].on);
  if (layersOff.length) {
    note(`Left out layers: ${layersOff.map((name) => `${name} (${file.layers[name].count})`).join(', ')}.`);
  }
  return notes;
}

// A folded "Layers in this file" list with a checkbox for each layer.
function layerSwitches(file, layerNames, readAgain) {
  const fold = createElement('details');
  const box = createElement('div', { class: 'layers' });
  fold.append(createElement('summary', {}, 'Layers in this file'), box);
  for (const name of layerNames) {
    const label = createElement('label');
    const checkbox = createElement('input', { type: 'checkbox' });
    checkbox.checked = file.layers[name].on;
    checkbox.onchange = () => {
      file.layers[name].on = checkbox.checked;
      readAgain();
    };
    label.append(checkbox, ` ${name} (${file.layers[name].count})`);
    box.append(label);
  }
  return fold;
}
