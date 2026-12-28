// JPEG files from players, cleaned before anything else happens to them (docs/specs/photos.md
// section 6 step 4, acceptance 4). A photo can carry the exact place, the time and the phone in
// its Exif, XMP, IPTC or comment segments, and phones add more after the end of the image
// (motion photos, gain maps, depth). cleanJpeg copies only what is needed to draw the picture:
// tables, frame and scan data, and a plain JFIF header it writes itself.
//
// The app runs this before the upload and photo-process runs it again on the server. The two files
// (app/src/lib/photos/clean-jpeg.ts and supabase/functions/_shared/clean-jpeg.ts) are the same;
// a test fails when they differ.

export type CleanJpeg = { bytes: Uint8Array; width: number; height: number };

/** The file is not a JPEG we accept. The message is a fixed code, never file content. */
export class BadJpeg extends Error {}

/** What the app sends: 1600 px on the long edge. */
export const MAX_EDGE = 1600;
export const MIN_EDGE = 100;
/**
 * A photo that builds up in steps (progressive) has about 10. Each one costs a pass over the whole
 * picture, so a file with many is made to waste time.
 */
export const MAX_SCANS = 20;

/** SOI and a JFIF header with no density information and no embedded thumbnail. */
const HEADER = [0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0];

const DQT = 0xdb;
const DHT = 0xc4;
const DRI = 0xdd;
const SOS = 0xda;
const EOI = 0xd9;
const PROGRESSIVE = 0xc2;
const isFrame = (m: number) => m >= 0xc0 && m <= 0xc2;
/** Metadata or nothing a decoder needs: APP0 to APP15 and comments. Dropped. */
const isExtra = (m: number) => (m >= 0xe0 && m <= 0xef) || m === 0xfe;

/** The segments of a JPEG, and the byte ranges worth keeping. Throws BadJpeg on anything odd. */
export function cleanJpeg(input: Uint8Array): CleanJpeg {
  if (input.length < 4 || input[0] !== 0xff || input[1] !== 0xd8) throw new BadJpeg('not_jpeg');
  const keep: [number, number][] = [];
  let width = 0;
  let height = 0;
  let frame = 0;
  let scans = 0;
  let i = 2;
  while (true) {
    if (input[i] !== 0xff) throw new BadJpeg('bad_marker');
    // A marker may be padded with extra 0xff bytes.
    while (input[i + 1] === 0xff) i++;
    const marker = input[i + 1];
    if (marker === undefined) throw new BadJpeg('truncated');
    if (marker === EOI) break;
    const length = (input[i + 2] << 8) | input[i + 3];
    const end = i + 2 + length;
    if (!(length >= 2) || end > input.length) throw new BadJpeg('truncated');
    if (isExtra(marker)) {
      i = end;
      continue;
    }
    if (isFrame(marker)) {
      if (frame || length < 8) throw new BadJpeg('bad_frame');
      frame = marker;
      height = (input[i + 5] << 8) | input[i + 6];
      width = (input[i + 7] << 8) | input[i + 8];
      const components = input[i + 9];
      // Gray or color. Four components (CMYK) needs an Adobe segment to draw correctly.
      if (components !== 1 && components !== 3) throw new BadJpeg('bad_colors');
      if (length !== 8 + 3 * components) throw new BadJpeg('bad_frame');
      const ids = Array.from({ length: components }, (_, c) => input[i + 10 + 3 * c]);
      if (new Set(ids).size !== components) throw new BadJpeg('bad_colors');
    } else if (marker !== DQT && marker !== DHT && marker !== DRI && marker !== SOS) {
      throw new BadJpeg('bad_marker');
    }
    if (marker !== SOS) {
      keep.push([i, end]);
      i = end;
      continue;
    }
    if (!frame) throw new BadJpeg('bad_frame');
    scans++;
    // A plain JPEG draws everything in one scan. With a second one, some programs show the first
    // picture and others the last, so what was screened might not be what people see.
    if (scans > (frame === PROGRESSIVE ? MAX_SCANS : 1)) throw new BadJpeg('too_many_scans');
    // Scan data runs to the next marker that is not a stuffed 0xff00 or a restart.
    let j = end;
    while (j < input.length && !(input[j] === 0xff && !isScanByte(input[j + 1]))) j++;
    if (j >= input.length) throw new BadJpeg('truncated');
    keep.push([i, j]);
    i = j;
  }
  if (!scans) throw new BadJpeg('no_image');
  if (Math.max(width, height) > MAX_EDGE || Math.min(width, height) < MIN_EDGE) throw new BadJpeg('bad_size');

  const size = keep.reduce((n, [a, b]) => n + b - a, 0);
  const bytes = new Uint8Array(HEADER.length + size + 2);
  bytes.set(HEADER);
  let at = HEADER.length;
  for (const [a, b] of keep) {
    bytes.set(input.subarray(a, b), at);
    at += b - a;
  }
  bytes.set([0xff, EOI], at);
  return { bytes, width, height };
}

function isScanByte(b: number | undefined): boolean {
  return b === 0 || b === undefined || (b >= 0xd0 && b <= 0xd7);
}
