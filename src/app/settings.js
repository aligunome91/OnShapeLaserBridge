// The laser setup: bed size, line colors, the unit for DXF files that don't say, and the shop's
// own extra line types. (setup-panel.js is the Setup box on the page that changes these.)
//
// Settings come from three places. Later ones win:
//   1. the built-in defaults (BUILT_IN_SETTINGS in constants.js)
//   2. settings built into this copy of LaserBridge ("Save my own copy" writes them into the file)
//   3. changes made on this computer, which the browser remembers
// A settings file (.json) can also be loaded; it counts as a change made on this computer.

import {
  BUILT_IN_SETTINGS,
  FREE_KEYS,
  MAX_EXTRA_LINE_TYPES,
  MAX_MATERIALS,
  MM_PER_INCH,
  NAMED_COLORS,
} from './constants.js';
import { resetConfirmations } from './history.js';
import { byId } from './page-helpers.js';
import { renderAll } from './render.js';
import { showSetup } from './setup-panel.js';
import { profile, settings, state } from './state.js';
import { formatNumber, rgbToCss } from './text.js';
import { fitBed } from './zoom.js';

// Where the browser keeps changes made on this computer.
const STORAGE_KEY = 'laserbridge.settings';

/**
 * Settings built into this copy of LaserBridge, or null. "Save my own copy" writes them into a
 * <script id="baked"> tag in the page (see setup-panel.js).
 */
export const bakedSettings = window.LASERBRIDGE_SETTINGS || null;

/** The bed size in words, such as "24 × 12 in". */
export const bedSizeText = () =>
  `${formatNumber(profile.bed.w / MM_PER_INCH, 2)} × ${formatNumber(profile.bed.h / MM_PER_INCH, 2)} in`;

// A color from a settings file: [red, green, blue] numbers, or a color name from older files.
// Returns a fresh copy, or null if it isn't a usable color.
function readColor(value) {
  if (Array.isArray(value)) {
    const isColor = value.length === 3 && value.every((c) => Number.isInteger(c) && c >= 0 && c <= 255);
    return isColor ? value.slice() : null;
  }
  return NAMED_COLORS[value] ? NAMED_COLORS[value].slice() : null;
}

// Keeps only the settings that make sense, from a file or the browser's memory. Anything missing
// or broken is left out, so the setting keeps its current value.
function cleanSettings(raw) {
  const clean = {};
  if (
    Array.isArray(raw.bed) &&
    raw.bed.length === 2 &&
    raw.bed.every((inches) => inches >= 2 && inches <= 120)
  ) {
    clean.bed = [raw.bed[0], raw.bed[1]];
  }
  if (readColor(raw.cut)) clean.cut = readColor(raw.cut);
  if (readColor(raw.score)) clean.score = readColor(raw.score);
  if (raw.defaultUnit === 'in' || raw.defaultUnit === 'mm') clean.defaultUnit = raw.defaultUnit;
  if (Array.isArray(raw.extras)) clean.extras = cleanExtraLineTypes(raw.extras);
  if (Array.isArray(raw.materials)) clean.materials = cleanMaterials(raw.materials);
  return clean;
}

// Each extra line type ends up as { id, name, rgb, cuts, key }.
function cleanExtraLineTypes(rawExtras) {
  const extras = rawExtras
    .map((extra) => extra && { ...extra, rgb: readColor(extra.rgb !== undefined ? extra.rgb : extra.pen) }) // older files named the color in "pen"
    .filter((extra) => extra && extra.rgb)
    .slice(0, MAX_EXTRA_LINE_TYPES)
    .map((extra, i) => {
      const fallbackId = `t${i + 1}`;
      const key = String(extra.key || '').toLowerCase();
      return {
        id:
          String(extra.id || extra.pen || fallbackId)
            .replace(/[^\w]/g, '')
            .slice(0, 12) || fallbackId,
        name:
          String(extra.name || '')
            .trim()
            .slice(0, 24) || `Line type ${i + 1}`,
        rgb: extra.rgb,
        cuts: Boolean(extra.cuts),
        key: FREE_KEYS.includes(key) ? key : '',
      };
    });
  // One key, one line type: a key already taken by an earlier type is dropped.
  const keysSeen = new Set();
  for (const extra of extras) {
    if (extra.key && keysSeen.has(extra.key)) extra.key = '';
    keysSeen.add(extra.key);
  }
  return extras;
}

// Each material ends up as { id, name, kerfIn }, with a kerf from 0 to 0.1 inch.
function cleanMaterials(rawMaterials) {
  const idsSeen = new Set();
  return rawMaterials
    .filter((material) => material && typeof material === 'object')
    .slice(0, MAX_MATERIALS)
    .map((material, i) => {
      let id =
        String(material.id || '')
          .replace(/[^\w]/g, '')
          .slice(0, 12) || `m${i + 1}`;
      if (idsSeen.has(id)) id = `${id}_${i + 1}`;
      idsSeen.add(id);
      const kerfIn = Number(material.kerfIn);
      return {
        id,
        name:
          String(material.name || '')
            .trim()
            .slice(0, 30) || `Material ${i + 1}`,
        kerfIn: kerfIn >= 0 && kerfIn <= 0.1 ? kerfIn : 0,
      };
    });
}

/** The material picked next to Download, or null (none picked yet, or "Other"). */
export const chosenMaterial = () =>
  settings.materials.find((material) => material.id === state.material) || null;

// The laser software tells line types apart by color alone, so no two may share a color.
function colorsClash(candidate) {
  const colors = [candidate.cut, candidate.score, ...candidate.extras.map((extra) => extra.rgb)].map((rgb) =>
    rgb.join(),
  );
  return new Set(colors).size !== colors.length;
}

/**
 * Changes some settings and updates everything that depends on them.
 * @param {object} change   the settings to change, for example { bed: [18, 12] }
 * @param {boolean} [save]  remember the change on this computer
 */
export function applySettings(change, save = true) {
  const bedBefore = settings.bed.join();
  const next = { ...settings, ...cleanSettings(change) };
  byId('penNote').hidden = true;
  if (colorsClash(next)) {
    if (colorsClash({ ...settings })) {
      // The settings were already broken (a bad file): start the colors over from the defaults.
      Object.assign(next, { cut: BUILT_IN_SETTINGS.cut, score: BUILT_IN_SETTINGS.score, extras: [] });
    } else {
      // Refuse the new colors and say why.
      Object.assign(next, { cut: settings.cut, score: settings.score, extras: settings.extras });
      byId('penNote').hidden = false;
    }
  }
  Object.assign(settings, next);

  // Pass the settings on to the laser profile the geometry code uses (in mm).
  profile.lines = Object.fromEntries(
    settings.extras.map((extra) => [`pen-${extra.id}`, { rgb: extra.rgb, cuts: extra.cuts }]),
  );
  profile.bed = { w: settings.bed[0] * MM_PER_INCH, h: settings.bed[1] * MM_PER_INCH };
  profile.colors = { ...profile.colors, cut: settings.cut, score: settings.score };
  profile.defaultUnit = settings.defaultUnit;

  // The stylesheet colors cut and score lines in the preview from these two values.
  document.documentElement.style.setProperty('--cut', rgbToCss(settings.cut));
  document.documentElement.style.setProperty('--score', rgbToCss(settings.score));

  showSetup();
  if (save) {
    try {
      // The stamp ties these changes to this copy's built-in settings (see loadSavedSettings).
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ ...settings, stamp: bakedSettings ? bakedSettings.stamp : '' }),
      );
    } catch (error) {
      // The browser won't let this page remember things (a private window, or a school setting).
    }
  }
  resetConfirmations();
  renderAll();
  if (bedBefore !== settings.bed.join()) fitBed();
}

/**
 * Loads a LaserBridge settings file.
 * @returns {boolean} false if it isn't one (the red error box then says so)
 */
export function loadSettingsText(text, filename) {
  try {
    const raw = JSON.parse(text);
    if (!raw || raw.laserbridgeSettings !== 1) throw new Error('not a settings file');
    applySettings(raw);
    return true;
  } catch (error) {
    byId('error').textContent = `"${filename}" is not a LaserBridge settings file.`;
    byId('error').hidden = false;
    return false;
  }
}

/** A settings file's contents, for "Save settings file". */
export const settingsFileText = () => JSON.stringify({ laserbridgeSettings: 1, ...settings }, null, 2);

/** Loads the settings when the page starts: built-in, then this copy's, then this computer's. */
export function loadSavedSettings() {
  let remembered = null;
  try {
    remembered = JSON.parse(localStorage.getItem(STORAGE_KEY));
  } catch (error) {
    // The browser won't let this page remember things; use the built-in settings.
  }
  if (bakedSettings) Object.assign(settings, cleanSettings(bakedSettings));
  // Changes remembered on this computer only count if they were made to this same copy. A newer
  // copy with different built-in settings starts fresh.
  const sameCopy = remembered && (remembered.stamp || '') === (bakedSettings ? bakedSettings.stamp : '');
  if (sameCopy) Object.assign(settings, cleanSettings(remembered));
  applySettings({}, false);
}
