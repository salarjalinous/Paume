import { assert, assertEquals } from '@std/assert';

import { cleanJpeg } from '../_shared/jpeg.ts';
import { selfCheck, testPicture } from './self-check.ts';
import type { Screen } from './vision.ts';

const CLEAN: Screen = {
  adult: 'VERY_UNLIKELY',
  spoof: 'UNLIKELY',
  medical: 'UNLIKELY',
  violence: 'UNLIKELY',
  racy: 'UNLIKELY',
  face_count: 0,
};

Deno.test('the self check draws a full size picture, sends it, and says whether Google answered', async () => {
  const sent: Uint8Array[] = [];
  const ok = await selfCheck((bytes) => {
    sent.push(bytes);
    return Promise.resolve(CLEAN);
  });
  assertEquals([ok.ok, ok.screen, ok.bytes], [true, CLEAN, sent[0].length]);
  const file = cleanJpeg(sent[0]);
  assertEquals([file.width, file.height], [1600, 1200]);
  assert(ok.draw_ms > 0);
});

Deno.test('no answer is not ok', async () => {
  const none = await selfCheck(() => Promise.resolve(null), testPicture(320, 240));
  assertEquals([none.ok, none.screen], [false, null]);
});
