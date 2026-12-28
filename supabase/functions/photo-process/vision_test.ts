import { assert, assertEquals } from '@std/assert';

import { parseVision, refusal, screenWithVision, VISION_URL } from './vision.ts';

const SAFE = { adult: 'UNLIKELY', spoof: 'UNLIKELY', medical: 'UNLIKELY', violence: 'UNLIKELY', racy: 'POSSIBLE' };
const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

function sender(...replies: (Response | Error)[]) {
  const calls: { url: string; init: RequestInit }[] = [];
  const send = ((url: string, init: RequestInit) => {
    calls.push({ url, init });
    const r = replies.shift()!;
    return r instanceof Error ? Promise.reject(r) : Promise.resolve(r);
  }) as unknown as typeof fetch;
  return { calls, send };
}

Deno.test('keeps five likelihoods and a face count, nothing about a face', () => {
  const faces = [{ detectionConfidence: 0.9, boundingPoly: {}, joyLikelihood: 'LIKELY' }, { detectionConfidence: 0.8 }];
  assertEquals(parseVision({ responses: [{ safeSearchAnnotation: SAFE, faceAnnotations: faces }] }), {
    ...SAFE,
    face_count: 2,
  });
  // No faces: Vision leaves the field out.
  assertEquals(parseVision({ responses: [{ safeSearchAnnotation: SAFE }] })?.face_count, 0);
});

Deno.test('an incomplete answer is no answer', () => {
  for (
    const body of [
      null,
      {},
      { responses: [] },
      { responses: [{}] },
      { responses: [{ faceAnnotations: [] }] },
      { responses: [{ safeSearchAnnotation: SAFE, error: { code: 3 } }] },
      { responses: [{ safeSearchAnnotation: SAFE, faceAnnotations: 'x' }] },
    ]
  ) assertEquals(parseVision(body), null);
  // A missing likelihood is unknown, which the database does not call clean.
  assertEquals(parseVision({ responses: [{ safeSearchAnnotation: { racy: 'UNLIKELY' } }] })?.adult, 'UNKNOWN');
});

Deno.test('sends the image and both checks, with the key in a header', async () => {
  const s = sender(answer({ responses: [{ safeSearchAnnotation: SAFE }] }));
  const bytes = new Uint8Array(100_000).fill(65);
  assertEquals((await screenWithVision(bytes, 'key-1', s.send))?.racy, 'POSSIBLE');
  assertEquals(s.calls.length, 1);
  assertEquals(s.calls[0].url, VISION_URL);
  assert(!s.calls[0].url.includes('key-1'));
  assertEquals(new Headers(s.calls[0].init.headers).get('x-goog-api-key'), 'key-1');
  const sent = JSON.parse(s.calls[0].init.body as string).requests[0];
  assertEquals(atob(sent.image.content).length, bytes.length);
  assertEquals(sent.features.map((f: { type: string }) => f.type), ['SAFE_SEARCH_DETECTION', 'FACE_DETECTION']);
});

Deno.test('a refusal is logged by its codes, never by the message', () => {
  const invalid = {
    error: {
      code: 400,
      message: 'API key not valid: AIza-secret',
      status: 'INVALID_ARGUMENT',
      details: [{ reason: 'API_KEY_INVALID' }, { fieldViolations: [{ field: 'fields', description: 'AIza-secret' }] }],
    },
  };
  assertEquals(refusal(invalid), 'INVALID_ARGUMENT API_KEY_INVALID fields');
  assertEquals(refusal({ error: { status: 'a b', details: 'x' } }), 'no reason given');
  assertEquals(refusal(null), 'no reason given');
});

Deno.test('no key, a refusal or a failure gives no result', async () => {
  const none = sender();
  assertEquals(await screenWithVision(new Uint8Array(1), undefined, none.send), null);
  assertEquals(none.calls.length, 0);
  // A refusal (quota, bad key) is final; a server error or a timeout is tried once more.
  const refused = sender(answer({}, 403));
  assertEquals(await screenWithVision(new Uint8Array(1), 'k', refused.send), null);
  assertEquals(refused.calls.length, 1);
  const twice = sender(answer({}, 503), new Error('timeout'));
  assertEquals(await screenWithVision(new Uint8Array(1), 'k', twice.send), null);
  const second = sender(new Error('reset'), answer({ responses: [{ safeSearchAnnotation: SAFE }] }));
  assertEquals((await screenWithVision(new Uint8Array(1), 'k', second.send))?.adult, 'UNLIKELY');
});
