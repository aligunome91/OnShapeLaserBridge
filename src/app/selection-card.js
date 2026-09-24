// The top section of the side panel: says what is picked, and shows the buttons and settings that
// apply to it (line types, darkness and edge for raster engraving, size and look for pictures).

import { parseOp } from '../shapes/laser-ops.js';
import { MM_PER_INCH } from './constants.js';
import { groupLabels, pickedUnits } from './groups.js';
import { lineTypeName } from './line-types.js';
import { byId } from './page-helpers.js';
import { selectedEntries, targetPaths } from './selection.js';
import { state } from './state.js';
import { formatNumber, plural } from './text.js';
import { showTextSettings } from './text-parts.js';

// A box the user is typing in is left alone, so redrawing doesn't overwrite what they are typing.
const isBeingTypedIn = (id) => document.activeElement === byId(id);

export function renderSelection() {
  const lines = targetPaths();
  const partCount = state.selectedParts.size;

  byId('selTitle').textContent = selectionTitle(lines, partCount);
  showLineTypeButtons(lines);
  showEngraveSettings(lines);
  byId('partButtons').hidden = partCount === 0;
  showArrangeSettings();
  showPictureSettings();
  showTextSettings();

  if (partCount) {
    // The turn controls show the angle of the first picked part.
    const angle = state.entries[[...state.selectedParts][0]].rot;
    byId('angle').value = Math.round(angle) % 360;
    if (!isBeingTypedIn('angleBox')) byId('angleBox').value = formatNumber(angle, 1);
  }

  // Always exactly one line of text, so the sections below don't jump up and down.
  byId('selNote').textContent =
    partCount && lines.length
      ? 'Changes every line of these parts.'
      : lines.length && lines.some((line) => !line.path.closed)
        ? 'Open lines cannot be raster engraved.'
        : 'Hold Shift to pick more than one.';

  byId('editBox').hidden = !state.editingShapes;
  document.body.classList.toggle('editing', state.editingShapes);
}

// Lining up, spacing out, and grouping: shown once two or more parts (or groups) are picked, or a
// group is. The first one picked stays still when lining up; it has a solid outline on the bed.
function showArrangeSettings() {
  const units = pickedUnits();
  const anyGrouped = selectedEntries().some((entry) => entry.group);
  byId('arrangeBox').hidden = units.length < 2 && !anyGrouped;
  byId('alignRow').hidden = units.length < 2;
  byId('group').hidden = units.length < 2;
  byId('ungroup').hidden = !anyGrouped;
  if (units.length < 2) return;
  byId('alignTitle').textContent = `Line up with ${unitName(units[0])} (solid outline):`;
  const evenGaps = byId('spaceGap').value === '';
  for (const button of byId('spaceButtons').children) button.disabled = evenGaps && units.length < 3;
  byId('spaceHint').textContent = evenGaps
    ? units.length < 3
      ? 'Type a gap to put these side by side, or pick three or more to spread them out evenly.'
      : 'Even gaps: the first and last stay still. Or type a gap.'
    : 'The leftmost (or top) one stays still; the others follow it with this gap between.';
}

// What to call a unit on the page: the part's name, or "group 2".
function unitName(unit) {
  const entry = state.entries[unit[0]];
  return entry.group && unit.length > 1 ? `group ${groupLabels().get(entry.group)}` : entry.name;
}

// "Part selected: bracket", "3 parts selected", "2 lines selected: Vector cut", or an invitation.
function selectionTitle(lines, partCount) {
  if (partCount === 1) return `Part selected: ${state.entries[[...state.selectedParts][0]].name}`;
  const units = pickedUnits();
  if (partCount && units.length === 1) return `Group selected: ${plural(partCount, 'part', 'parts')}`;
  if (partCount) return `${partCount} parts selected`;
  if (lines.length) {
    const lineTypes = new Set(lines.map((line) => line.path.op));
    return `${plural(lines.length, 'line', 'lines')} selected: ${[...lineTypes].map(lineTypeName).join(', ')}`;
  }
  return 'Click a line to choose what the laser does';
}

// Grays the line type buttons out when nothing is picked, and highlights the one in use when all
// the picked lines share it.
function showLineTypeButtons(lines) {
  const baseTypes = new Set(lines.map((line) => parseOp(line.path.op).base));
  for (const button of byId('opButtons').querySelectorAll('button')) {
    button.disabled = lines.length === 0;
    button.classList.toggle(
      'on',
      lines.length > 0 && baseTypes.size === 1 && baseTypes.has(button.dataset.op),
    );
  }
}

// The Darkness slider and Edge line buttons, shown when a raster engraving is picked.
function showEngraveSettings(lines) {
  const engravings = lines.filter((line) => line.path.fill);
  byId('edgeRow').hidden = engravings.length === 0;
  if (engravings.length) {
    byId('shade').value = engravings[0].path.shade;
    if (!isBeingTypedIn('shadeBox')) byId('shadeBox').value = Math.round(engravings[0].path.shade);
  }
  const edges = new Set(engravings.map((line) => parseOp(line.path.op).edge || 'none'));
  for (const button of byId('edgeButtons').children) {
    button.classList.toggle('on', edges.size === 1 && edges.has(button.dataset.edge));
  }
}

// The picture settings, shown when a picture is picked. They show the first picked picture's values.
function showPictureSettings() {
  // (Text drawn in a font on this computer is also a picture, but has its own settings.)
  const pictures = selectedEntries().filter((entry) => entry.img && !entry.text);
  byId('imageBox').hidden = pictures.length === 0;
  if (!pictures.length) return;
  const picture = pictures[0].img;
  if (!isBeingTypedIn('imgWidth')) byId('imgWidth').value = formatNumber(picture.widthMm / MM_PER_INCH, 3);
  byId('imgBright').value = picture.look.brightness;
  byId('imgContrast').value = picture.look.contrast;
  byId('imgLevels').value = String(picture.look.levels);
  byId('imgInvert').checked = picture.look.invert;
}
