// The Setup box that drops down from the top-right corner: bed size, line colors, extra line
// types, and saving or sharing the setup. (settings.js holds the settings themselves.)

import { FREE_KEYS, MAX_EXTRA_LINE_TYPES, MAX_MATERIALS, NAMED_COLORS } from './constants.js';
import { forgetLineType, setLineType } from './line-types.js';
import { byId, createElement, downloadFile } from './page-helpers.js';
import { applySettings, bedSizeText, loadSettingsText, settingsFileText } from './settings.js';
import { settings } from './state.js';
import { formatNumber, parseRgb, rgbToCss, rgbToHex } from './text.js';

// The page exactly as it was delivered, captured before anything is drawn into it, so "Save my own
// copy" can write out a fresh copy of LaserBridge with the current settings built in.
const ORIGINAL_PAGE = document.documentElement.outerHTML;

/** Shows the current settings in the Setup box. */
export function showSetup() {
  byId('profile').textContent = `Setup · ${bedSizeText()} ▾`;
  byId('bedW').value = formatNumber(settings.bed[0], 2);
  byId('bedH').value = formatNumber(settings.bed[1], 2);
  const bedSize = `${formatNumber(settings.bed[0], 2)}x${formatNumber(settings.bed[1], 2)}`;
  for (const button of byId('bedPresets').children)
    button.classList.toggle('on', button.dataset.bed === bedSize);
  byId('unitDefault').value = settings.defaultUnit;
  renderColorRows();
  renderExtraLineTypeRows();
  renderExtraLineTypeButtons();
  renderMaterialRows();
}

// A color control: a swatch that opens the browser's color picker, and a box for typing exact
// red, green, blue numbers.
function colorControl(rgb, onPick) {
  const wrapper = createElement('span', { class: 'rgb' });
  const picker = createElement('input', {
    type: 'color',
    value: rgbToHex(rgb),
    'aria-label': 'Pick a color',
  });
  const typed = createElement('input', {
    type: 'text',
    value: rgb.join(', '),
    'aria-label': 'Red, green, blue, each 0 to 255',
    title: 'Red, green, blue (0 to 255), or a # color code',
    spellcheck: 'false',
  });
  picker.onchange = () => onPick(parseRgb(picker.value));
  typed.onchange = () => {
    const color = parseRgb(typed.value);
    if (color) onPick(color);
    else typed.value = rgb.join(', '); // not a color: put the old one back
  };
  wrapper.append(picker, typed);
  return wrapper;
}

// The color rows for Vector cut and Vector engrave.
function renderColorRows() {
  const box = byId('mainColors');
  box.textContent = '';
  for (const [key, label] of [
    ['cut', 'Vector cut'],
    ['score', 'Vector engrave'],
  ]) {
    const row = createElement('div', { class: 'extra-row' });
    row.append(
      createElement('span', { class: 'sub fixed' }, label),
      colorControl(settings[key], (color) => applySettings({ [key]: color })),
    );
    box.append(row);
  }
}

// One row per extra line type: name, color, shortcut key, "cuts through", and a remove button.
function renderExtraLineTypeRows() {
  const box = byId('extras');
  box.textContent = '';
  settings.extras.forEach((extra, index) => {
    const change = (changes) =>
      applySettings({
        extras: settings.extras.map((other, i) => (i === index ? { ...other, ...changes } : other)),
      });
    const row = createElement('div', { class: 'extra-row' });

    const name = createElement('input', {
      type: 'text',
      class: 'name',
      value: extra.name,
      'aria-label': 'Name',
      maxlength: 24,
    });
    name.onchange = () => change({ name: name.value });

    const cutsLabel = createElement('label', {
      title:
        'Tick if this line goes all the way through, so it is done after the vector engraving, inside shapes first.',
    });
    const cuts = createElement('input', { type: 'checkbox' });
    cuts.checked = extra.cuts;
    cuts.onchange = () => change({ cuts: cuts.checked });
    cutsLabel.append(cuts, ' cuts through');

    // Only keys no other line type is using are offered.
    const key = createElement('select', {
      'aria-label': 'Keyboard shortcut',
      title: 'Keyboard shortcut. Only keys that are not used for anything else are listed.',
    });
    key.append(createElement('option', { value: '' }, 'no key'));
    for (const choice of FREE_KEYS) {
      if (choice === extra.key || !settings.extras.some((other) => other.key === choice)) {
        key.append(createElement('option', { value: choice }, choice.toUpperCase()));
      }
    }
    key.value = extra.key || '';
    key.onchange = () => change({ key: key.value });

    const remove = createElement('button', { title: 'Remove this line type' }, '×');
    remove.onclick = () => {
      forgetLineType(`pen-${extra.id}`);
      applySettings({ extras: settings.extras.filter((other, i) => i !== index) });
    };

    row.append(
      name,
      colorControl(extra.rgb, (color) => change({ rgb: color })),
      key,
      cutsLabel,
      remove,
    );
    box.append(row);
  });
  byId('addExtra').disabled = settings.extras.length >= MAX_EXTRA_LINE_TYPES;
}

// A button for each extra line type, next to Vector cut and Vector engrave in the side panel.
function renderExtraLineTypeButtons() {
  const box = byId('extraOps');
  box.textContent = '';
  for (const extra of settings.extras) {
    const button = createElement('button', { 'data-op': `pen-${extra.id}` });
    button.append(
      createElement('span', {
        class: `swatch ${extra.cuts ? 'cut' : 'score'}`,
        style: `border-color: ${rgbToCss(extra.rgb)}`,
      }),
      extra.name,
    );
    if (extra.key) button.append(' ', createElement('kbd', {}, extra.key.toUpperCase()));
    button.onclick = () => setLineType(`pen-${extra.id}`);
    box.append(button);
  }
}

// "+ Add a line type": picks the first named color not in use, and the next free id (t1, t2, ...).
// One row per material: its name, its kerf in inches, and a remove button.
function renderMaterialRows() {
  const box = byId('materials');
  box.textContent = '';
  settings.materials.forEach((material, index) => {
    const change = (changes) =>
      applySettings({
        materials: settings.materials.map((other, i) => (i === index ? { ...other, ...changes } : other)),
      });
    const row = createElement('div', { class: 'extra-row' });
    const name = createElement('input', {
      type: 'text',
      class: 'name',
      value: material.name,
      'aria-label': 'Material name',
      maxlength: 30,
    });
    name.onchange = () => change({ name: name.value });
    const kerf = createElement('input', {
      type: 'number',
      class: 'kerf',
      value: material.kerfIn,
      min: 0,
      max: 0.1,
      step: 0.001,
      'aria-label': 'Kerf in inches',
      title: 'Kerf: 1.000 minus the measured size of the test card’s 1 in square',
    });
    kerf.onchange = () => change({ kerfIn: parseFloat(kerf.value) });
    const remove = createElement('button', { title: 'Remove this material' }, '×');
    remove.onclick = () => applySettings({ materials: settings.materials.filter((other, i) => i !== index) });
    row.append(
      name,
      createElement('span', { class: 'sub' }, 'kerf'),
      kerf,
      createElement('span', { class: 'sub' }, 'in'),
      remove,
    );
    box.append(row);
  });
  byId('addMaterial').disabled = settings.materials.length >= MAX_MATERIALS;
}

// "+ Add a material": a new row with the next free id (m1, m2, ...) and no kerf yet.
function addMaterial() {
  let number = 1;
  while (settings.materials.some((material) => material.id === `m${number}`)) number++;
  applySettings({
    materials: [
      ...settings.materials,
      { id: `m${number}`, name: `Material ${settings.materials.length + 1}`, kerfIn: 0 },
    ],
  });
}

function addExtraLineType() {
  const colorsInUse = new Set(
    [settings.cut, settings.score, ...settings.extras.map((extra) => extra.rgb)].map((rgb) => rgb.join()),
  );
  const color = Object.values(NAMED_COLORS).find((rgb) => !colorsInUse.has(rgb.join())) || [128, 0, 128];
  let number = 1;
  while (settings.extras.some((extra) => extra.id === `t${number}`)) number++;
  applySettings({
    extras: [
      ...settings.extras,
      { id: `t${number}`, name: `Line type ${settings.extras.length + 1}`, rgb: color, cuts: false, key: '' },
    ],
  });
}

// "Save my own copy": the original page with the current settings written into its
// <script id="baked"> tag. The stamp tells copies apart (see loadSavedSettings in settings.js).
function saveOwnCopy() {
  // Names are typed by users. Writing every "<" as \u003c (which JavaScript reads back as "<")
  // means a name like "</script>" can't end the script tag early and break or hijack the copy.
  const settingsJson = JSON.stringify({ ...settings, stamp: Date.now().toString(36) }).replace(
    /</g,
    '\\u003c',
  );
  const bakedScript = `<script id="baked">window.LASERBRIDGE_SETTINGS=${settingsJson}</` + 'script>';
  const page =
    '<!doctype html>\n' + ORIGINAL_PAGE.replace(/<script id="baked">[^<]*<\/script>/, () => bakedScript);
  downloadFile(
    page,
    `laserbridge-${formatNumber(settings.bed[0], 1)}x${formatNumber(settings.bed[1], 1)}.html`,
    'text/html',
  );
}

/** Connects the controls in the Setup box. Called once when the page starts. */
export function setupSetupPanel() {
  const bedFromBoxes = () =>
    applySettings({ bed: [parseFloat(byId('bedW').value), parseFloat(byId('bedH').value)] });
  byId('bedW').onchange = bedFromBoxes;
  byId('bedH').onchange = bedFromBoxes;
  for (const button of byId('bedPresets').children) {
    button.onclick = () => applySettings({ bed: button.dataset.bed.split('x').map(Number) });
  }
  byId('unitDefault').onchange = () => applySettings({ defaultUnit: byId('unitDefault').value });
  byId('addExtra').onclick = addExtraLineType;
  byId('addMaterial').onclick = addMaterial;

  byId('saveSettings').onclick = () =>
    downloadFile(settingsFileText(), 'laserbridge-settings.json', 'application/json');
  byId('loadSettings').onclick = () => byId('settingsFile').click();
  byId('settingsFile').onchange = async () => {
    const file = byId('settingsFile').files[0];
    byId('settingsFile').value = ''; // so picking the same file again still counts as a change
    if (file) loadSettingsText(await file.text(), file.name);
  };
  byId('saveCopy').onclick = saveOwnCopy;

  // The Setup and "Mouse and keys" boxes close when you click anywhere else.
  document.addEventListener('pointerdown', (event) => {
    for (const box of document.querySelectorAll('.bedbox[open], .help[open]')) {
      if (!box.contains(event.target)) box.open = false;
    }
  });
}
