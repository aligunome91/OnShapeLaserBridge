// Small helpers for working with the page: finding things on it, making new elements, and
// handing the user a file to save.

import { SVG_NAMESPACE } from './constants.js';

/** The element on the page with this id (the id="..." in index.html). */
export const byId = (id) => document.getElementById(id);

/**
 * Makes a new page element.
 * @param {string} tag       for example 'div', 'button', 'input'
 * @param {object} [attributes]  for example { class: 'mini', type: 'checkbox' }
 * @param {string} [text]    the words inside it
 */
export function createElement(tag, attributes = {}, text) {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  if (text !== undefined) element.textContent = text;
  return element;
}

/** Makes a new element for the SVG preview of the bed, such as 'path', 'rect', or 'g' (a group). */
export function createSvgElement(tag, attributes = {}) {
  const element = document.createElementNS(SVG_NAMESPACE, tag);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  return element;
}

/**
 * Hands the user a file to save, the same way a download link does.
 * @param {string|Uint8Array} data  what goes in the file
 * @param {string} filename         the suggested name
 * @param {string} type             the kind of file, for example 'application/pdf'
 */
export function downloadFile(data, filename, type) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Give the browser a moment to start the download before letting go of the data.
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
