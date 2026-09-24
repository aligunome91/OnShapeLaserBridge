// Pictures (PNG, JPEG, ...) for raster engraving. A picture is kept as shades of gray, one number
// from 0 (black) to 255 (white) per pixel. The laser software turns gray into dots or power when
// it engraves.

// 3000 pixels across 6 inches is 500 dots per inch, as fine as the laser can use. Bigger pictures
// are shrunk to this on the long side, so they don't slow the page down.
const MAX_SIDE_PIXELS = 3000;

/** File names LaserBridge treats as pictures. */
export const PICTURE_FILE_NAMES = /\.(png|jpe?g|gif|webp|bmp)$/i;

/**
 * How a picture starts out looking:
 *   brightness  -50 to 50, added to every pixel
 *   contrast    -50 to 90, how far grays are pushed apart (positive) or together (negative)
 *   levels      0 for smooth; 2 or more to use only that many shades
 *   invert      swap black and white
 */
export const DEFAULT_LOOK = { brightness: 0, contrast: 0, levels: 0, invert: false };

/**
 * Reads a picture file and turns it into gray.
 * @param {File} file
 * @returns a "file" object like the vector readers make, with the gray pixels in `gray0`
 */
export async function loadPicture(file) {
  const bitmap = await createImageBitmap(file);
  const shrink = Math.min(1, MAX_SIDE_PIXELS / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * shrink));
  const height = Math.max(1, Math.round(bitmap.height * shrink));

  // Draw it on a white canvas: see-through areas become white, so they are not engraved.
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  context.fillStyle = '#fff';
  context.fillRect(0, 0, width, height);
  context.drawImage(bitmap, 0, 0, width, height);

  // The canvas gives 4 numbers per pixel (red, green, blue, see-through). Mix the colors into one
  // gray the way the eye sees brightness: green counts most, blue least.
  const rgba = context.getImageData(0, 0, width, height).data;
  const gray = new Uint8Array(width * height);
  for (let pixel = 0, i = 0; pixel < gray.length; pixel++, i += 4) {
    gray[pixel] = Math.round(0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2]);
  }
  return {
    kind: 'image',
    fixedUnits: true,
    rawPrims: [],
    layers: {},
    ignored: {},
    gray0: gray,
    wPx: width,
    hPx: height,
  };
}

/**
 * Applies brightness, contrast, number of shades, and invert to a picture.
 * The result is remembered, so asking again with the same look is instant.
 * @returns {{ gray: Uint8Array, url: string }} the adjusted grays, and a PNG of them for the screen
 */
export function renderImage(file, look) {
  const lookKey = JSON.stringify(look);
  if (file._key === lookKey) return file._out;

  // Work out once what each of the 256 possible grays turns into, then look every pixel up.
  const newGrayFor = new Uint8Array(256);
  const contrast = look.contrast / 100;
  const slope = contrast >= 0 ? 1 / Math.max(0.02, 1 - contrast) : 1 + contrast;
  for (let oldGray = 0; oldGray < 256; oldGray++) {
    // Contrast stretches around middle gray (0.5); brightness shifts everything up or down.
    let value = (oldGray / 255 - 0.5) * slope + 0.5 + look.brightness / 100;
    value = Math.min(1, Math.max(0, value));
    if (look.levels >= 2)
      value = Math.min(look.levels - 1, Math.floor(value * look.levels)) / (look.levels - 1);
    if (look.invert) value = 1 - value;
    newGrayFor[oldGray] = Math.round(value * 255);
  }
  const gray = new Uint8Array(file.gray0.length);
  for (let i = 0; i < gray.length; i++) gray[i] = newGrayFor[file.gray0[i]];

  // A PNG of the result for the preview on screen.
  const canvas = document.createElement('canvas');
  canvas.width = file.wPx;
  canvas.height = file.hPx;
  const context = canvas.getContext('2d');
  const image = context.createImageData(file.wPx, file.hPx);
  for (let pixel = 0, i = 0; pixel < gray.length; pixel++, i += 4) {
    image.data[i] = image.data[i + 1] = image.data[i + 2] = gray[pixel];
    image.data[i + 3] = 255;
  }
  context.putImageData(image, 0, 0);

  file._key = lookKey;
  file._out = { gray, url: canvas.toDataURL('image/png') };
  return file._out;
}

/**
 * Squeezes bytes smaller (the "deflate" compression PDF files understand), so pictures don't make
 * huge PDFs. Returns null in an old browser that can't do it; the PDF then stores them as they are.
 */
export async function compress(bytes) {
  if (typeof CompressionStream === 'undefined') return null;
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
