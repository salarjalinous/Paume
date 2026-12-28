// The two files a photo becomes, drawn on the server (docs/specs/photos.md section 6, acceptance 13).
import jpeg from 'jpeg-js';

import { BadJpeg, type CleanJpeg, cleanJpeg, MAX_EDGE } from './clean-jpeg.ts';

export { BadJpeg, type CleanJpeg, cleanJpeg, MAX_EDGE, MAX_SCANS, MIN_EDGE } from './clean-jpeg.ts';

export const THUMB_EDGE = 400;
export const THUMB_QUALITY = 70;
/** Tried in order until the file fits MAX_BYTES. */
export const FULL_QUALITIES = [80, 65, 50];
/** The court-photos bucket limit. */
export const MAX_BYTES = 2 * 1024 * 1024;

type Pixels = { width: number; height: number; data: Uint8Array };

/**
 * Draws the uploaded picture once and makes both files from those pixels. Nothing of the upload
 * itself is ever shown, so a file built to look different in another program shows everyone,
 * Vision included, the same picture (acceptance 13).
 */
export function redraw(photo: CleanJpeg): { full: CleanJpeg; thumb: Uint8Array } {
  let image: Pixels;
  try {
    image = jpeg.decode(photo.bytes, {
      useTArray: true,
      formatAsRGBA: true,
      tolerantDecoding: false,
      maxResolutionInMP: (MAX_EDGE * MAX_EDGE) / 1_000_000,
      maxMemoryUsageInMB: 96,
    });
  } catch {
    throw new BadJpeg('damaged');
  }
  for (const quality of FULL_QUALITIES) {
    const full = cleanJpeg(encode(image, quality));
    if (full.bytes.length <= MAX_BYTES) return { full, thumb: encode(shrink(image), THUMB_QUALITY) };
  }
  throw new BadJpeg('too_big');
}

const encode = (image: Pixels, quality: number) => new Uint8Array(jpeg.encode(image, quality).data);

/** THUMB_EDGE on the long edge. Each pixel is the average of the pixels it covers. */
function shrink(image: Pixels): Pixels {
  const scale = Math.min(1, THUMB_EDGE / Math.max(image.width, image.height));
  const width = Math.max(1, Math.round(image.width * scale));
  const height = Math.max(1, Math.round(image.height * scale));
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const y0 = Math.floor((y * image.height) / height);
    const y1 = Math.max(y0 + 1, Math.floor(((y + 1) * image.height) / height));
    for (let x = 0; x < width; x++) {
      const x0 = Math.floor((x * image.width) / width);
      const x1 = Math.max(x0 + 1, Math.floor(((x + 1) * image.width) / width));
      let r = 0;
      let g = 0;
      let b = 0;
      for (let sy = y0; sy < y1; sy++) {
        for (let p = (sy * image.width + x0) * 4, stop = p + (x1 - x0) * 4; p < stop; p += 4) {
          r += image.data[p];
          g += image.data[p + 1];
          b += image.data[p + 2];
        }
      }
      const n = (y1 - y0) * (x1 - x0);
      data.set([Math.round(r / n), Math.round(g / n), Math.round(b / n), 255], (y * width + x) * 4);
    }
  }
  return { width, height, data };
}
