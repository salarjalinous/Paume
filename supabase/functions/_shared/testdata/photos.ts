// Test photos: a half red, half blue picture, with the metadata a phone writes put back in.
import jpeg from 'jpeg-js';

/** Text that must not survive cleaning, one per place a phone or an editor hides data. */
export const SECRETS = [
  'GPS-40.7736-73.9566',
  'xmp-gps-40.7736',
  'iptc-park-address',
  'taken by phone 4417',
  'icc-desc',
  'motion-photo-tail',
];

/** Red on the left and blue on the right, or the other way round. */
export function picture(width: number, height: number, swapped = false): Uint8Array {
  const data = new Uint8Array(width * height * 4);
  for (let p = 0; p < data.length; p += 4) {
    const left = (p / 4) % width < width / 2;
    data.set(left !== swapped ? [220, 30, 30, 255] : [30, 30, 220, 255], p);
  }
  return new Uint8Array(jpeg.encode({ data, width, height }, 80).data);
}

export function segment(marker: number, body: string | number[]): Uint8Array {
  const b = typeof body === 'string' ? [...body].map((c) => c.charCodeAt(0)) : body;
  const n = b.length + 2;
  return new Uint8Array([0xff, marker, n >> 8, n & 0xff, ...b]);
}

/** Puts segments right after the start of the image. */
export function inject(photo: Uint8Array, ...segments: Uint8Array[]): Uint8Array {
  return new Uint8Array([...photo.subarray(0, 2), ...segments.flatMap((s) => [...s]), ...photo.subarray(2)]);
}

/** Where the only scan of a picture() starts. */
function scanStart(photo: Uint8Array): number {
  let i = 2;
  while (photo[i + 1] !== 0xda) i += 2 + ((photo[i + 2] << 8) | photo[i + 3]);
  return i;
}

/**
 * Two pictures in one file: a second scan drawn over the first. Some programs stop at the first
 * and some show the last.
 */
export function twoFaced(width: number, height: number): Uint8Array {
  const first = picture(width, height);
  const second = picture(width, height, true);
  return new Uint8Array([...first.subarray(0, -2), ...second.subarray(scanStart(second))]);
}

/** A file marked progressive with its scan repeated. */
export function manyScans(width: number, height: number, scans: number): Uint8Array {
  const photo = picture(width, height);
  const at = scanStart(photo);
  const head = photo.slice(0, at);
  for (let i = 2; i < at; i += 2 + ((head[i + 2] << 8) | head[i + 3])) if (head[i + 1] === 0xc0) head[i + 1] = 0xc2;
  const scan = photo.subarray(at, -2);
  return new Uint8Array([...head, ...Array.from({ length: scans }, () => [...scan]).flat(), 0xff, 0xd9]);
}

/** A little-endian TIFF block whose GPS directory points at a latitude, as Exif stores it. */
const EXIF = [
  ...[...'Exif\0\0II*\0'].map((c) => c.charCodeAt(0)),
  ...[8, 0, 0, 0, 1, 0, 0x25, 0x88, 4, 0, 1, 0, 0, 0, 26, 0, 0, 0, 0, 0, 0, 0],
  ...[...SECRETS[0]].map((c) => c.charCodeAt(0)),
];

export function tagged(width: number, height: number): Uint8Array {
  const b = inject(
    picture(width, height),
    segment(0xe1, EXIF),
    segment(0xe1, `http://ns.adobe.com/xap/1.0/\0<x:xmpmeta>${SECRETS[1]}</x:xmpmeta>`),
    segment(0xed, `Photoshop 3.0\0${SECRETS[2]}`),
    segment(0xe2, `ICC_PROFILE\0${SECRETS[4]}`),
    segment(0xfe, SECRETS[3]),
  );
  return new Uint8Array([...b, ...new TextEncoder().encode(SECRETS[5])]);
}
