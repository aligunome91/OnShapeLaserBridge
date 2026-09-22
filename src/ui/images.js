// Pictures (PNG, JPEG, ...) for raster engraving. A picture is kept as 8-bit gray; the laser
// software turns gray into dots or power when it engraves.

const MAX_SIDE = 3000; // pixels; 3000 px across 6 in is 500 dpi, as fine as the laser can use

export const IMAGE_TYPES = /\.(png|jpe?g|gif|webp|bmp)$/i;
export const DEFAULT_LOOK = { brightness: 0, contrast: 0, levels: 0, invert: false };

export async function loadImage(file) {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
  const w = Math.max(1, Math.round(bmp.width * k)), h = Math.max(1, Math.round(bmp.height * k));
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff'; // see-through areas are not engraved
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(bmp, 0, 0, w, h);
  const rgba = ctx.getImageData(0, 0, w, h).data;
  const gray0 = new Uint8Array(w * h);
  for (let i = 0, j = 0; i < gray0.length; i++, j += 4) gray0[i] = Math.round(0.299 * rgba[j] + 0.587 * rgba[j + 1] + 0.114 * rgba[j + 2]);
  return { kind: 'image', fixedUnits: true, rawPrims: [], layers: {}, ignored: {}, gray0, wPx: w, hPx: h };
}

// Applies brightness, contrast, number of shades, and invert. Returns { gray, url } (cached per look).
export function renderImage(file, look) {
  const key = JSON.stringify(look);
  if (file._key === key) return file._out;
  const lut = new Uint8Array(256);
  const c = look.contrast / 100, slope = c >= 0 ? 1 / Math.max(0.02, 1 - c) : 1 + c;
  for (let v = 0; v < 256; v++) {
    let x = (v / 255 - 0.5) * slope + 0.5 + look.brightness / 100;
    x = Math.min(1, Math.max(0, x));
    if (look.levels >= 2) x = Math.min(look.levels - 1, Math.floor(x * look.levels)) / (look.levels - 1);
    if (look.invert) x = 1 - x;
    lut[v] = Math.round(x * 255);
  }
  const gray = new Uint8Array(file.gray0.length);
  for (let i = 0; i < gray.length; i++) gray[i] = lut[file.gray0[i]];
  const canvas = document.createElement('canvas');
  canvas.width = file.wPx; canvas.height = file.hPx;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(file.wPx, file.hPx);
  for (let i = 0, j = 0; i < gray.length; i++, j += 4) { img.data[j] = img.data[j + 1] = img.data[j + 2] = gray[i]; img.data[j + 3] = 255; }
  ctx.putImageData(img, 0, 0);
  file._key = key;
  file._out = { gray, url: canvas.toDataURL('image/png') };
  return file._out;
}

export async function deflate(bytes) {
  if (typeof CompressionStream === 'undefined') return null;
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
