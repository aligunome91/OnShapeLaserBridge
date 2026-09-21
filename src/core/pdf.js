// Minimal vector PDF writer. One page, paths only: no text, fonts, images, transparency,
// clipping, or colour management. Colours are exact DeviceRGB.

const K = 72 / 25.4; // points per mm

const num = (v) => {
  let s = v.toFixed(4);
  if (s.includes('.')) s = s.replace(/0+$/, '').replace(/\.$/, '');
  return s === '-0' ? '0' : s;
};

const pdfString = (s) => '(' + String(s).replace(/[^\x20-\x7e]/g, '?').replace(/([\\()])/g, '\\$1') + ')';

// objects: export objects in sheet coordinates (mm, top-left origin, Y down), already in cut order.
// An image object is { kind:'image', M:[a,b,c,d,e,f] (unit square, image upright, -> sheet mm),
// wPx, hPx, gray: Uint8Array, flate?: Uint8Array (the same bytes, zlib-compressed) }.
// Returns a Uint8Array.
export function writePdf(objects, { widthMm, heightMm, meta = {} }) {
  const W = widthMm * K, H = heightMm * K;
  const pt = (p) => `${num(p[0] * K)} ${num(H - p[1] * K)}`;
  const rgb = (c) => c.map((v) => num(v / 255)).join(' ');

  const out = [];
  const images = [];
  let stroke = null, fill = null, width = null;
  for (const o of objects) {
    if (o.kind === 'image') {
      // unit square -> sheet mm (o.M) -> PDF points with Y up
      const m = o.M, n6 = (v) => { let t = v.toFixed(6).replace(/0+$/, '').replace(/\.$/, ''); return t === '-0' ? '0' : t; };
      out.push(`q ${n6(m[0] * K)} ${n6(-m[1] * K)} ${n6(m[2] * K)} ${n6(-m[3] * K)} ${n6(m[4] * K)} ${n6(H - m[5] * K)} cm /Im${images.length} Do Q`);
      images.push(o);
      continue;
    }
    if (o.kind === 'fill') {
      const c = rgb(o.rgb);
      if (c !== fill) { out.push(`${c} rg`); fill = c; }
    } else {
      const c = rgb(o.rgb), w = num(o.widthMm * K);
      if (c !== stroke) { out.push(`${c} RG`); stroke = c; }
      if (w !== width) { out.push(`${w} w`); width = w; }
    }
    for (const sub of o.subs) {
      out.push(`${pt(sub.start)} m`);
      for (const s of sub.segs) out.push(s.t === 'L' ? `${pt(s.p)} l` : `${pt(s.c1)} ${pt(s.c2)} ${pt(s.p)} c`);
      if (sub.closed) out.push('h');
    }
    out.push(o.kind === 'fill' ? 'f*' : 'S'); // f* = even-odd fill, so holes stay clear
  }
  const content = out.join('\n') + '\n';

  const info = [`/Producer ${pdfString(meta.producer || 'LaserBridge')}`];
  if (meta.title) info.push(`/Title ${pdfString(meta.title)}`);
  if (meta.subject) info.push(`/Subject ${pdfString(meta.subject)}`);
  if (meta.date) {
    const d = meta.date, z = (n) => String(n).padStart(2, '0');
    info.push(`/CreationDate (D:${d.getFullYear()}${z(d.getMonth() + 1)}${z(d.getDate())}${z(d.getHours())}${z(d.getMinutes())}${z(d.getSeconds())})`);
  }

  const xobjects = images.map((_, i) => `/Im${i} ${6 + i} 0 R`).join(' ');
  const bodies = [
    ['<< /Type /Catalog /Pages 2 0 R >>'],
    ['<< /Type /Pages /Kids [3 0 R] /Count 1 >>'],
    [`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${num(W)} ${num(H)}] /Resources << ${images.length ? `/XObject << ${xobjects} >> ` : ''}>> /Contents 4 0 R >>`],
    [`<< /Length ${content.length} >>\nstream\n${content}endstream`],
    [`<< ${info.join(' ')} >>`],
    ...images.map((im) => {
      const data = im.flate || im.gray;
      return [`<< /Type /XObject /Subtype /Image /Width ${im.wPx} /Height ${im.hPx} /ColorSpace /DeviceGray /BitsPerComponent 8${im.flate ? ' /Filter /FlateDecode' : ''} /Length ${data.length} >>\nstream\n`, data, '\nendstream'];
    }),
  ];

  // assemble as bytes; strings here only ever hold characters below 256
  const chunks = [];
  let size = 0;
  const push = (piece) => {
    if (typeof piece === 'string') { const b = new Uint8Array(piece.length); for (let i = 0; i < piece.length; i++) b[i] = piece.charCodeAt(i) & 0xff; piece = b; }
    chunks.push(piece); size += piece.length;
  };
  push('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n');
  const offsets = [];
  bodies.forEach((parts, i) => { offsets.push(size); push(`${i + 1} 0 obj\n`); parts.forEach(push); push('\nendobj\n'); });
  const xref = size;
  push(`xref\n0 ${bodies.length + 1}\n0000000000 65535 f \n`);
  for (const o of offsets) push(`${String(o).padStart(10, '0')} 00000 n \n`);
  push(`trailer\n<< /Size ${bodies.length + 1} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${xref}\n%%EOF\n`);

  const bytes = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) { bytes.set(c, at); at += c.length; }
  return bytes;
}
