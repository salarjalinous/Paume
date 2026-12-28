import { assert, assertEquals, assertThrows } from '@std/assert';
import jpeg from 'jpeg-js';

import { BadJpeg, cleanJpeg, MAX_EDGE, THUMB_EDGE, thumbnail } from './jpeg.ts';
import { inject, picture, SECRETS, segment, tagged } from './testdata/photos.ts';

const text = (b: Uint8Array) => new TextDecoder('latin1').decode(b);

/** Marker bytes of every segment, in order. */
function markers(b: Uint8Array): string[] {
  const out: string[] = [];
  for (let i = 2; i < b.length;) {
    out.push(b[i + 1].toString(16));
    if (b[i + 1] === 0xd9) return out;
    i += 2 + ((b[i + 2] << 8) | b[i + 3]);
    if (out.at(-1) === 'da') {
      while (!(b[i] === 0xff && b[i + 1] !== 0 && !(b[i + 1] >= 0xd0 && b[i + 1] <= 0xd7))) i++;
    }
  }
  return out;
}

Deno.test('strips GPS, XMP, IPTC, comments, profiles and trailing data, and keeps the picture', () => {
  const plain = picture(320, 240);
  const dirty = tagged(320, 240);
  for (const s of SECRETS) assert(text(dirty).includes(s), `fixture lost ${s}`);
  const clean = cleanJpeg(dirty);
  for (const s of SECRETS) assert(!text(clean.bytes).includes(s), `${s} survived`);
  assertEquals([clean.width, clean.height], [320, 240]);
  const m = markers(clean.bytes);
  assertEquals(m[0], 'e0');
  assert(m.slice(1).every((x) => !/^e.$|^fe$/.test(x)), m.join(' '));
  assertEquals(m.at(-1), 'd9');
  assertEquals(jpeg.decode(clean.bytes, { useTArray: true }).data, jpeg.decode(plain, { useTArray: true }).data);
  // Cleaning a clean file changes nothing.
  assertEquals(cleanJpeg(clean.bytes).bytes, clean.bytes);
});

Deno.test('drops a thumbnail hidden in the JFIF header', () => {
  const b = inject(picture(200, 150), segment(0xe0, 'JFXX\0\x13hidden-thumbnail'));
  assert(!text(cleanJpeg(b).bytes).includes('hidden-thumbnail'));
});

Deno.test('drops metadata placed between scans', () => {
  // A comment right before the end of the image, after the scan data.
  const b = picture(200, 150);
  const late = new Uint8Array([...b.subarray(0, -2), ...segment(0xfe, 'late-comment'), 0xff, 0xd9]);
  assert(!text(cleanJpeg(late).bytes).includes('late-comment'));
});

Deno.test('refuses what is not a usable JPEG', () => {
  const ok = picture(200, 150);
  const bad: [string, Uint8Array][] = [
    ['empty', new Uint8Array()],
    ['png', new Uint8Array([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10])],
    ['truncated', ok.subarray(0, ok.length - 40)],
    ['cut in a header', ok.subarray(0, 30)],
    ['no scan', new Uint8Array([0xff, 0xd8, 0xff, 0xd9])],
    ['too large', picture(MAX_EDGE + 16, 120)],
    ['too small', picture(400, 60)],
    ['unknown marker', inject(ok, segment(0xc9, 'arithmetic'))],
  ];
  for (const [name, b] of bad) assertThrows(() => cleanJpeg(b), BadJpeg, undefined, name);
});

Deno.test('garbage never throws anything but BadJpeg', () => {
  let seed = 7;
  const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const ok = tagged(160, 120);
  for (let n = 0; n < 300; n++) {
    const b = ok.slice();
    for (let k = 0; k < 8; k++) b[Math.floor(rnd() * b.length)] = Math.floor(rnd() * 256);
    try {
      thumbnail(cleanJpeg(b));
    } catch (e) {
      assert(e instanceof BadJpeg, String(e));
    }
  }
});

Deno.test('the thumbnail is the same picture, 400 px on the long edge', () => {
  const t = cleanJpeg(thumbnail(cleanJpeg(tagged(1600, 1200))));
  assertEquals([t.width, t.height], [THUMB_EDGE, 300]);
  // The fixture is red on the left and blue on the right.
  const d = jpeg.decode(t.bytes, { useTArray: true });
  const at = (x: number) => [...d.data.subarray((150 * 400 + x) * 4, (150 * 400 + x) * 4 + 3)];
  assert(at(50)[0] > 180 && at(50)[2] < 80, `left ${at(50)}`);
  assert(at(350)[2] > 180 && at(350)[0] < 80, `right ${at(350)}`);
  // A small photo is not blown up.
  assertEquals(cleanJpeg(thumbnail(cleanJpeg(picture(200, 150)))).width, 200);
});
