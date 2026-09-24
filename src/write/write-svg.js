// Writes the SVG version of the laser file, for shops that print from Inkscape, Illustrator,
// or CorelDRAW. It holds exactly the same things in the same order as the PDF.
//
// The page size is given in millimeters, with a matching viewBox (1 unit = 1 mm), so every
// version of Inkscape opens it at true scale.

// A number with up to 5 decimals, no trailing zeros, never "-0".
const svgNumber = (value) => {
  let text = value.toFixed(5);
  text = text.replace(/0+$/, '').replace(/\.$/, '');
  return text === '-0' ? '0' : text;
};
const svgPoint = (point) => `${svgNumber(point[0])},${svgNumber(point[1])}`;
const hexColor = (rgb) => '#' + rgb.map((value) => value.toString(16).padStart(2, '0')).join('');

/**
 * A sub (see shapes/paths.js) written as SVG path data, like "M0,0 L10,0 C... Z".
 * M = move to, L = line to, C = curve to, Z = close the loop. The page preview uses this too.
 */
export function svgPathData(sub) {
  let data = `M${svgPoint(sub.start)}`;
  for (const seg of sub.segs) {
    data +=
      seg.t === 'L' ? ` L${svgPoint(seg.p)}` : ` C${svgPoint(seg.c1)} ${svgPoint(seg.c2)} ${svgPoint(seg.p)}`;
  }
  return sub.closed ? data + ' Z' : data;
}

// Text made safe to put inside SVG (which is XML).
const escapeXml = (text) => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * Writes an SVG.
 * @param {Array} objects what to draw, from build-job.js, already in cut order
 * @param {object} page
 * @param {number} page.widthMm
 * @param {number} page.heightMm
 * @param {object} [page.meta] title and subject
 * @returns {string} the SVG file's text
 */
export function writeSvg(objects, { widthMm, heightMm, meta = {} }) {
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${svgNumber(widthMm)}mm" height="${svgNumber(heightMm)}mm" viewBox="0 0 ${svgNumber(widthMm)} ${svgNumber(heightMm)}">`,
    `<title>${escapeXml(meta.title || 'LaserBridge job')}</title>`,
  ];
  if (meta.subject) lines.push(`<desc>${escapeXml(meta.subject)}</desc>`);
  for (const object of objects) {
    if (object.kind === 'image') {
      // object.M places a 1 × 1 square with the picture upright and Y going up; an SVG image
      // has Y going down, so flip it within its square.
      const m = object.M;
      const placeImage = [m[0], m[1], -m[2], -m[3], m[4] + m[2], m[5] + m[3]];
      lines.push(
        `<image transform="matrix(${placeImage.map((value) => svgNumber(value)).join(' ')})" width="1" height="1" preserveAspectRatio="none" href="${object.url}"/>`,
      );
      continue;
    }
    const data = object.subs.map(svgPathData).join(' ');
    lines.push(
      object.kind === 'fill'
        ? // even-odd: holes inside a filled shape stay clear (see build-job.js)
          `<path d="${data}" fill="${hexColor(object.rgb)}" fill-rule="evenodd" stroke="none"/>`
        : `<path d="${data}" fill="none" stroke="${hexColor(object.rgb)}" stroke-width="${svgNumber(object.widthMm)}"/>`,
    );
  }
  lines.push('</svg>', '');
  return lines.join('\n');
}
