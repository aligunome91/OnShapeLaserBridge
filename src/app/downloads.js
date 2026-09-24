// The Download buttons (PDF and SVG), and the laser test card in Advanced.

import { buildJob } from '../write/build-job.js';
import { testCardObjects } from '../write/test-card.js';
import { writePdf } from '../write/write-pdf.js';
import { writeSvg } from '../write/write-svg.js';
import { MM_PER_INCH, VERSION } from './constants.js';
import { byId, createElement, downloadFile } from './page-helpers.js';
import { partsForJob } from './parts.js';
import { compress } from './pictures.js';
import { bedSizeText, chosenMaterial } from './settings.js';
import { profile, state } from './state.js';
import { formatNumber, todayText } from './text.js';

// What to do with the file at the laser computer, shown after downloading.
const STEPS_AT_THE_LASER = {
  pdf: [
    'Open the PDF on the laser computer in Adobe Acrobat (not in a web browser).',
    'Choose Print and pick the laser as the printer.',
    'Set page scaling to "Actual size". Never "Fit". Turn off auto-rotate and center.',
    'Print, then set the material in the laser software as usual.',
  ],
  svg: [
    'Open the SVG on the laser computer in your drawing program (Inkscape, Illustrator, CorelDRAW). Do not move or resize anything.',
    'Choose Print and pick the laser as the printer.',
    'Print, then set the material in the laser software as usual.',
  ],
};

// The page of the PDF or SVG is exactly the size of the laser bed, so parts land where the preview shows them.
const pageSize = () => ({ widthMm: profile.bed.w, heightMm: profile.bed.h });

// Information written inside the file: its title, what made it, and the bed (and material) it
// was made for.
const fileInfo = (title, material = null) => ({
  title,
  producer: `LaserBridge ${VERSION}`,
  subject:
    `Laser bed ${formatNumber(profile.bed.w / MM_PER_INCH, 2)} x ${formatNumber(profile.bed.h / MM_PER_INCH, 2)} in (${formatNumber(profile.bed.w, 2)} x ${formatNumber(profile.bed.h, 2)} mm)` +
    (material ? `; material ${material.name}, cut lines adjusted for a kerf of ${material.kerfIn} in` : ''),
  date: new Date(),
});

// The laser setup for this download: with a material picked, its kerf, so cut lines are
// adjusted for it (see write/kerf.js).
const jobProfile = (material) => (material ? { ...profile, kerfMm: material.kerfIn * MM_PER_INCH } : profile);

// "bracket_2026-09-24.pdf", or with a material picked "bracket_3 mm plywood_2026-09-24.pdf", so
// the file itself says what to put in the laser. Characters file names can't have become dashes.
const fileName = (material, extension) => {
  const materialPart = material ? `_${material.name.replace(/[\\/:*?"<>|]/g, '-')}` : '';
  return `${jobName()}${materialPart}_${todayText()}.${extension}`;
};

// Named after the first part: "bracket", or "bracket+3" when there are four parts.
const jobName = () =>
  state.entries.length === 1 ? state.entries[0].name : `${state.entries[0].name}+${state.entries.length - 1}`;

/** Connects the Download and test card buttons. Called once when the page starts. */
export function setupDownloads() {
  byId('savePdf').onclick = async () => {
    const material = chosenMaterial();
    const objects = buildJob(partsForJob(), jobProfile(material));
    // Pictures are squeezed smaller for the PDF (see compress in pictures.js).
    for (const object of objects) if (object.kind === 'image') object.flate = await compress(object.gray);
    const pdf = writePdf(objects, { ...pageSize(), meta: fileInfo(jobName(), material) });
    downloadFile(pdf, fileName(material, 'pdf'), 'application/pdf');
    showStepsAtTheLaser('pdf', material);
  };
  byId('saveSvg').onclick = () => {
    const material = chosenMaterial();
    const objects = buildJob(partsForJob(), jobProfile(material));
    const svg = writeSvg(objects, { ...pageSize(), meta: fileInfo(jobName(), material) });
    downloadFile(svg, fileName(material, 'svg'), 'image/svg+xml');
    showStepsAtTheLaser('svg', material);
  };
  byId('zeroPdf').onclick = () => {
    const pdf = writePdf(testCard(), { ...pageSize(), meta: fileInfo('LaserBridge test card') });
    downloadFile(pdf, 'laserbridge-test-card.pdf', 'application/pdf');
  };
  byId('zeroSvg').onclick = () => {
    const svg = writeSvg(testCard(), { ...pageSize(), meta: fileInfo('LaserBridge test card') });
    downloadFile(svg, 'laserbridge-test-card.svg', 'image/svg+xml');
  };
}

// The numbered steps under the Download buttons, shown once a file is saved.
function showStepsAtTheLaser(kind, material) {
  const box = byId('howto');
  box.textContent = '';
  const hide = createElement('button', { class: 'link hide' }, 'Hide');
  hide.onclick = () => {
    box.hidden = true;
  };
  box.append(hide, createElement('b', {}, 'Saved. At the laser:'));
  const list = createElement('ol');
  STEPS_AT_THE_LASER[kind].forEach((step) => list.append(createElement('li', {}, step)));
  if (material) {
    list.append(
      createElement('li', {}, `Set the laser for ${material.name}: cut lines were adjusted for its kerf.`),
    );
  }
  box.append(
    list,
    createElement(
      'p',
      { class: 'hint' },
      `Made for a ${bedSizeText()} laser bed. Parts land on the bed exactly where the preview shows them, measured from the top-left corner.`,
    ),
  );
  box.hidden = false;
}

// The test card, in this shop's colors. Its smooth gray ramp is a picture one pixel tall; the SVG
// file needs that as a PNG, which only the browser can make, so it is added here.
function testCard() {
  const objects = testCardObjects({ colors: profile.colors, hairline: profile.hairline });
  for (const object of objects) {
    if (object.kind !== 'image') continue;
    const canvas = document.createElement('canvas');
    canvas.width = object.wPx;
    canvas.height = object.hPx;
    const context = canvas.getContext('2d');
    const image = context.createImageData(object.wPx, object.hPx);
    object.gray.forEach((gray, pixel) => {
      image.data[pixel * 4] = image.data[pixel * 4 + 1] = image.data[pixel * 4 + 2] = gray;
      image.data[pixel * 4 + 3] = 255;
    });
    context.putImageData(image, 0, 0);
    object.url = canvas.toDataURL('image/png');
  }
  return objects;
}
