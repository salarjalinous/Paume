import { assertEquals } from '@std/assert';

import { handleSession } from './handler.ts';

const deps = {
  userFromRequest: (r: Request) => Promise.resolve(r.headers.get('authorization') ? { id: 'u1' } : null),
  start: (id: string) => Promise.resolve({ session_id: `s-${id}`, nonce: 'n', expires_at: 'later' }),
};
const signedIn = () => new Request('http://x', { method: 'POST', headers: { authorization: 'Bearer t' } });

Deno.test('opens a session for the signed-in user', async () => {
  const res = await handleSession(signedIn(), deps);
  assertEquals((await res.json()).session_id, 's-u1');
});

Deno.test('refuses anonymous callers and GET', async () => {
  assertEquals((await handleSession(new Request('http://x', { method: 'POST' }), deps)).status, 401);
  assertEquals((await handleSession(new Request('http://x'), deps)).status, 405);
});

Deno.test('answers 429 when the database rate limit trips', async () => {
  const res = await handleSession(signedIn(), {
    ...deps,
    start: () => Promise.reject(new Error('start_checkin_session: rate_limited')),
  });
  assertEquals(res.status, 429);
});
