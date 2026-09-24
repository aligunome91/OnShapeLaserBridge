// Writes the PDF that goes to the laser computer.
//
// It is deliberately as simple as a PDF can be: one page exactly the size of the laser bed,
// with only lines, filled shapes, and gray pictures. No text, fonts, transparency, clipping, or
// color management, all of which laser print drivers can get wrong. Colors are written as exact
// RGB values, because the laser software decides what to do with a line by its color alone.
//
// PDF measures in points (1/72 inch) from the bottom-left corner with Y going up; LaserBridge
// works in millimeters from the top-left with Y going down, so every point is converted.

const POINTS_PER_MM = 72 / 25.4;

// A number written the way PDF expects: up to 4 decimals, no trailing zeros, never "-0".
const pdfNumber = (value) => {
  let text = value.toFixed(4);
  if (text.includes('.')) text = text.replace(/0+$/, '').replace(/\.$/, '');
  return text === '-0' ? '0' : text;
};

// Text in the PDF's information section (title and so on). Only plain characters are kept;
// backslashes and parentheses are escaped, as PDF requires.
const pdfString = (text) =>
  '(' +
  String(text)
    .replace(/[^\x20-\x7e]/g, '?')
    .replace(/([\\()])/g, '\\$1') +
  ')';

/**
 * Writes a PDF.
 * @param {Array} objects what to draw, from build-job.js, already in cut order. A picture is
 *   { kind: 'image', M (places a 1 × 1 square, picture upright, on the sheet in mm), wPx, hPx,
 *   gray (one byte per pixel), flate (optional: the same bytes, compressed) }.
 * @param {object} page
 * @param {number} page.widthMm
 * @param {number} page.heightMm
 * @param {object} [page.meta] title, subject, producer, date for the file's information section
 * @returns {Uint8Array} the PDF file's bytes
 */
export function writePdf(objects, { widthMm, heightMm, meta = {} }) {
  const pageWidth = widthMm * POINTS_PER_MM;
  const pageHeight = heightMm * POINTS_PER_MM;
  // A sheet point (mm, Y down) as PDF points (Y up).
  const pdfPoint = (point) =>
    `${pdfNumber(point[0] * POINTS_PER_MM)} ${pdfNumber(pageHeight - point[1] * POINTS_PER_MM)}`;
  // PDF colors go from 0 to 1 instead of 0 to 255.
  const pdfColor = (rgb) => rgb.map((value) => pdfNumber(value / 255)).join(' ');

  // ---- The drawing instructions ("content stream").
  // Each line is: numbers, then an operator. For example "10 20 m" = move to 10, 20;
  // "30 40 l" = line to 30, 40; "S" = stroke (draw) the path; "RG" = set the line color.
  const drawing = [];
  const images = [];
  // The current line color, fill color, and line width, so each is only written when it changes.
  let strokeColor = null;
  let fillColor = null;
  let lineWidth = null;
  for (const object of objects) {
    if (object.kind === 'image') {
      // Place the picture: its 1 × 1 square -> sheet mm (object.M) -> PDF points with Y up.
      const m = object.M;
      const sixDecimals = (value) => {
        const text = value.toFixed(6).replace(/0+$/, '').replace(/\.$/, '');
        return text === '-0' ? '0' : text;
      };
      drawing.push(
        `q ${sixDecimals(m[0] * POINTS_PER_MM)} ${sixDecimals(-m[1] * POINTS_PER_MM)} ${sixDecimals(m[2] * POINTS_PER_MM)} ${sixDecimals(-m[3] * POINTS_PER_MM)} ${sixDecimals(m[4] * POINTS_PER_MM)} ${sixDecimals(pageHeight - m[5] * POINTS_PER_MM)} cm /Im${images.length} Do Q`,
      );
      images.push(object);
      continue;
    }
    if (object.kind === 'fill') {
      const color = pdfColor(object.rgb);
      if (color !== fillColor) {
        drawing.push(`${color} rg`);
        fillColor = color;
      }
    } else {
      const color = pdfColor(object.rgb);
      const width = pdfNumber(object.widthMm * POINTS_PER_MM);
      if (color !== strokeColor) {
        drawing.push(`${color} RG`);
        strokeColor = color;
      }
      if (width !== lineWidth) {
        drawing.push(`${width} w`);
        lineWidth = width;
      }
    }
    for (const sub of object.subs) {
      drawing.push(`${pdfPoint(sub.start)} m`);
      for (const seg of sub.segs) {
        drawing.push(
          seg.t === 'L'
            ? `${pdfPoint(seg.p)} l`
            : `${pdfPoint(seg.c1)} ${pdfPoint(seg.c2)} ${pdfPoint(seg.p)} c`,
        );
      }
      if (sub.closed) drawing.push('h'); // close the loop
    }
    // f* fills with the "even-odd" rule, so holes inside a filled shape stay clear.
    drawing.push(object.kind === 'fill' ? 'f*' : 'S');
  }
  const content = drawing.join('\n') + '\n';

  // ---- The information section (shown in Acrobat under File > Properties).
  const info = [`/Producer ${pdfString(meta.producer || 'LaserBridge')}`];
  if (meta.title) info.push(`/Title ${pdfString(meta.title)}`);
  if (meta.subject) info.push(`/Subject ${pdfString(meta.subject)}`);
  if (meta.date) {
    const date = meta.date;
    const twoDigits = (n) => String(n).padStart(2, '0');
    info.push(
      `/CreationDate (D:${date.getFullYear()}${twoDigits(date.getMonth() + 1)}${twoDigits(date.getDate())}${twoDigits(date.getHours())}${twoDigits(date.getMinutes())}${twoDigits(date.getSeconds())})`,
    );
  }

  // ---- The PDF's numbered objects. Object 1 is the catalog, 2 the page list, 3 the page,
  // 4 the drawing, 5 the information section, and 6 onward the pictures.
  const imageList = images.map((_, i) => `/Im${i} ${6 + i} 0 R`).join(' ');
  const pageResources = images.length ? `/XObject << ${imageList} >> ` : '';
  const objectBodies = [
    ['<< /Type /Catalog /Pages 2 0 R >>'],
    ['<< /Type /Pages /Kids [3 0 R] /Count 1 >>'],
    [
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pdfNumber(pageWidth)} ${pdfNumber(pageHeight)}] /Resources << ${pageResources}>> /Contents 4 0 R >>`,
    ],
    [`<< /Length ${content.length} >>\nstream\n${content}endstream`],
    [`<< ${info.join(' ')} >>`],
    ...images.map((image) => {
      const data = image.flate || image.gray;
      const compression = image.flate ? ' /Filter /FlateDecode' : '';
      return [
        `<< /Type /XObject /Subtype /Image /Width ${image.wPx} /Height ${image.hPx} /ColorSpace /DeviceGray /BitsPerComponent 8${compression} /Length ${data.length} >>\nstream\n`,
        data,
        '\nendstream',
      ];
    }),
  ];

  // ---- Put it all together as bytes. A PDF ends with a table ("xref") giving the byte position
  // of every object, so the positions are counted along the way. The text here only ever holds
  // characters below 256, so each character is one byte.
  const chunks = [];
  let size = 0;
  const append = (piece) => {
    if (typeof piece === 'string') {
      const bytes = new Uint8Array(piece.length);
      for (let i = 0; i < piece.length; i++) bytes[i] = piece.charCodeAt(i) & 0xff;
      piece = bytes;
    }
    chunks.push(piece);
    size += piece.length;
  };
  append('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n'); // the header; the odd characters mark the file as binary
  const positions = [];
  objectBodies.forEach((parts, i) => {
    positions.push(size);
    append(`${i + 1} 0 obj\n`);
    parts.forEach(append);
    append('\nendobj\n');
  });
  const xrefPosition = size;
  append(`xref\n0 ${objectBodies.length + 1}\n0000000000 65535 f \n`);
  for (const position of positions) append(`${String(position).padStart(10, '0')} 00000 n \n`);
  append(
    `trailer\n<< /Size ${objectBodies.length + 1} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${xrefPosition}\n%%EOF\n`,
  );

  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
}
