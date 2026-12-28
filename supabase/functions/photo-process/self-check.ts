// Runs a drawn picture through the same steps as a player's photo, so the key, the billing and
// the hosted limits can be checked with nobody's photo and no database row. photo-sweeper calls
// it for an operator who holds the cron secret (docs/setup.md, Photo check).
import jpeg from 'jpeg-js';

import { cleanJpeg, redraw } from '../_shared/jpeg.ts';
import type { Screen } from './vision.ts';

/** `ok` is true only for a complete answer from Google. */
export type SelfCheck = { ok: boolean; screen: Screen | null; bytes: number; draw_ms: number; check_ms: number };

/** A court from above, as big as the largest photo the app sends, with some grain to encode. */
export function testPicture(width = 1600, height = 1200): Uint8Array {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0, p = 0; y < height; y++) {
    for (let x = 0; x < width; x++, p += 4) {
      const line = x % 400 < 8 || y % 300 < 8;
      const grain = (x * 31 + y * 17) % 23;
      data[p] = line ? 240 : 60 + grain;
      data[p + 1] = line ? 240 : 110 + grain;
      data[p + 2] = line ? 235 : 170 + grain;
      data[p + 3] = 255;
    }
  }
  return new Uint8Array(jpeg.encode({ data, width, height }, 80).data);
}

export async function selfCheck(
  screen: (bytes: Uint8Array) => Promise<Screen | null>,
  picture: Uint8Array = testPicture(),
): Promise<SelfCheck> {
  const start = performance.now();
  const { full } = redraw(cleanJpeg(picture));
  const drawn = performance.now();
  const result = await screen(full.bytes);
  return {
    ok: result !== null,
    screen: result,
    bytes: full.bytes.length,
    draw_ms: Math.round(drawn - start),
    check_ms: Math.round(performance.now() - drawn),
  };
}
