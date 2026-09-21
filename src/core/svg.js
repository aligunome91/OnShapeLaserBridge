// SVG writer. Size is declared in mm with a matching viewBox, so Inkscape opens it at
// true scale whatever its version. Same objects and order as the PDF.

const num = (v) => {
  let s = v.toFixed(5);
  s = s.replace(/0+$/, '').replace(/\.$/, '');
  return s === '-0' ? '0' : s;
};
const pt = (p) => `${num(p[0])},${num(p[1])}`;
const hex = (c) => '#' + c.map((v) => v.toString(16).padStart(2, '0')).join('');

export function subToD(sub) {
  let d = `M${pt(sub.start)}`;
  for (const s of sub.segs) d += s.t === 'L' ? ` L${pt(s.p)}` : ` C${pt(s.c1)} ${pt(s.c2)} ${pt(s.p)}`;
  return sub.closed ? d + ' Z' : d;
}

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function writeSvg(objects, { widthMm, heightMm, meta = {} }) {
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${num(widthMm)}mm" height="${num(heightMm)}mm" viewBox="0 0 ${num(widthMm)} ${num(heightMm)}">`,
    `<title>${esc(meta.title || 'LaserBridge job')}</title>`,
  ];
  if (meta.subject) lines.push(`<desc>${esc(meta.subject)}</desc>`);
  for (const o of objects) {
    if (o.kind === 'image') {
      // the unit square of o.M has the image upright with Y up; an SVG image box has Y down
      const m = o.M, M = [m[0], m[1], -m[2], -m[3], m[4] + m[2], m[5] + m[3]];
      lines.push(`<image transform="matrix(${M.map((v) => num(v)).join(' ')})" width="1" height="1" preserveAspectRatio="none" href="${o.url}"/>`);
      continue;
    }
    const d = o.subs.map(subToD).join(' ');
    lines.push(o.kind === 'fill'
      ? `<path d="${d}" fill="${hex(o.rgb)}" fill-rule="evenodd" stroke="none"/>`
      : `<path d="${d}" fill="none" stroke="${hex(o.rgb)}" stroke-width="${num(o.widthMm)}"/>`);
  }
  lines.push('</svg>', '');
  return lines.join('\n');
}
