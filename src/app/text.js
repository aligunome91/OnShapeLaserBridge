// Turning numbers and colors into text for the page, and reading colors typed by the user.

import { MM_PER_INCH } from './constants.js';

/**
 * A number with at most `decimals` places and no trailing zeros: 2.50 becomes "2.5", 3.000 becomes "3".
 */
export const formatNumber = (value, decimals) => value.toFixed(decimals).replace(/\.?0+$/, '') || '0';

/** A width × height in millimeters, written out in inches and millimeters. */
export const sizeText = (sizeMm) =>
  `${formatNumber(sizeMm[0] / MM_PER_INCH, 3)} × ${formatNumber(sizeMm[1] / MM_PER_INCH, 3)} in   (${formatNumber(sizeMm[0], 2)} × ${formatNumber(sizeMm[1], 2)} mm)`;

/** "1 line" or "3 lines". */
export const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`;

/** Today's date as 2026-09-24, for file names. */
export function todayText() {
  const now = new Date();
  const twoDigits = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${twoDigits(now.getMonth() + 1)}-${twoDigits(now.getDate())}`;
}

/** [255, 0, 0] as the CSS color "rgb(255,0,0)". */
export const rgbToCss = (rgb) => `rgb(${rgb.join(',')})`;

/** [255, 0, 0] as the color code "#ff0000". */
export const rgbToHex = (rgb) => '#' + rgb.map((value) => value.toString(16).padStart(2, '0')).join('');

/**
 * Reads a color someone typed: "255, 0, 0", "255 0 0", or "#ff0000".
 * @returns {number[]|null} [red, green, blue], or null if it isn't a color
 */
export function parseRgb(text) {
  const trimmed = String(text).trim();
  const hexCode = /^#?([0-9a-f]{6})$/i.exec(trimmed);
  if (hexCode) return [0, 2, 4].map((i) => parseInt(hexCode[1].slice(i, i + 2), 16));
  const numbers = trimmed
    .split(/[\s,;]+/)
    .filter(Boolean)
    .map(Number);
  const isColor = numbers.length === 3 && numbers.every((v) => Number.isInteger(v) && v >= 0 && v <= 255);
  return isColor ? numbers : null;
}
