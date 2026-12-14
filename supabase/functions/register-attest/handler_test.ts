import { assertEquals, assertRejects } from '@std/assert';

import { type AttestationOptions, AttestError } from '../_shared/app-attest.ts';
import { attestConfig } from '../_shared/attest-config.ts';
import { handleRegister, type RegisterDeps } from './handler.ts';

const SESSION = '00000000-0000-4000-8000-000000000001';
const KEY = 'a'.repeat(43) + '=';
const NONCE = 'f'.repeat(64);

function fake(over: Partial<RegisterDeps> & { owner?: string; state?: string } = {}) {
  const log: string[] = [];
  const seen: { challenge?: string; keyId?: string; opts?: AttestationOptions } = {};
  const deps: RegisterDeps = {
    config: { teamId: 'ABCDE12345', bundleId: 'app.paume.mobile', allowDevelopment: false },
    userFromRequest: (r) => Promise.resolve(r.headers.get('authorization') ? { id: 'u1' } : null),
    sessionNonce: () => Promise.resolve(NONCE),
    consumeSession: (id, user) => {
      log.push(`consume ${id} ${user}`);
      return Promise.resolve(over.state ?? 'ok');
    },
    verify: (_att, challenge, keyId, opts) => {
      Object.assign(seen, { challenge, keyId, opts });
      return Promise.resolve({ publicKey: 'SPKI', environment: 'production', receipt: new Uint8Array(1) });
    },
    saveKey: (row) => {
      log.push(`save ${row.key_id} ${row.user_id} ${row.public_key}`);
      return Promise.resolve({ user_id: over.owner ?? row.user_id });
    },
    ...over,
  };
  return { deps, log, seen };
}

const post = (body: unknown, auth = true) =>
  new Request('http://x/register-attest', {
    method: 'POST',
    body: typeof body === 'string' ? body : JSON.stringify(body),
    headers: auth ? { authorization: 'Bearer t' } : {},
  });
const good = { key_id: KEY, attestation: 'o2NmbXQ=', session_id: SESSION };

Deno.test('registers a verified key for the caller, using the session nonce as the challenge', async () => {
  const t = fake();
  const res = await handleRegister(post(good), t.deps);
  assertEquals(res.status, 200);
  assertEquals(await res.json(), { key_id: KEY, environment: 'production' });
  assertEquals(t.seen.challenge, NONCE);
  assertEquals(t.seen.keyId, KEY);
  assertEquals(t.seen.opts, { teamId: 'ABCDE12345', bundleId: 'app.paume.mobile', allowDevelopment: false });
  assertEquals(t.log, [`consume ${SESSION} u1`, `save ${KEY} u1 SPKI`]);
});

Deno.test('refuses anonymous callers and other methods', async () => {
  assertEquals((await handleRegister(post(good, false), fake().deps)).status, 401);
  assertEquals((await handleRegister(new Request('http://x', { method: 'GET' }), fake().deps)).status, 405);
});

Deno.test('fails closed with a config error when APPLE_TEAM_ID is missing', async () => {
  const t = fake({ config: attestConfig(() => undefined) });
  const res = await handleRegister(post(good), t.deps);
  assertEquals(res.status, 500);
  assertEquals(await res.json(), { error: 'app_attest_not_configured' });
  assertEquals(t.log, []);
});

Deno.test('config: Team ID must look like an Apple Team ID; dev keys only when asked', () => {
  assertEquals(
    attestConfig((k) => ({ APPLE_TEAM_ID: ' ABCDE12345 ' } as Record<string, string>)[k]).teamId,
    'ABCDE12345',
  );
  assertEquals(attestConfig(() => 'not a team').teamId, null);
  assertEquals(attestConfig(() => undefined).allowDevelopment, false);
  assertEquals(attestConfig((k) => (k === 'APP_ATTEST_ALLOW_DEV' ? 'true' : undefined)).allowDevelopment, true);
});

Deno.test('rejects malformed bodies before touching the session', async () => {
  for (const body of ['nope', { ...good, key_id: 5 }, { ...good, attestation: '' }, { ...good, session_id: 'x' }]) {
    const t = fake();
    assertEquals((await handleRegister(post(body), t.deps)).status, 400);
    assertEquals(t.log, []);
  }
});

Deno.test('a used, expired or foreign session is refused and nothing is saved', async () => {
  for (const state of ['used', 'expired', 'missing']) {
    const t = fake({ state });
    const res = await handleRegister(post(good), t.deps);
    assertEquals(res.status, 409);
    assertEquals((await res.json()).error, `session_${state}`);
    assertEquals(t.log.some((l) => l.startsWith('save')), false);
  }
  const t = fake({ sessionNonce: () => Promise.resolve(null) });
  assertEquals((await (await handleRegister(post(good), t.deps)).json()).error, 'session_missing');
});

Deno.test('a failed attestation is a 400 with the reason code, consumes the session, and saves nothing', async () => {
  const t = fake({ verify: () => Promise.reject(new AttestError('nonce_mismatch')) });
  const res = await handleRegister(post(good), t.deps);
  assertEquals(res.status, 400);
  assertEquals(await res.json(), { error: 'attestation_rejected', code: 'nonce_mismatch' });
  assertEquals(t.log, [`consume ${SESSION} u1`]);
});

Deno.test('a key already owned by another account is a conflict', async () => {
  const res = await handleRegister(post(good), fake({ owner: 'u2' }).deps);
  assertEquals(res.status, 409);
  assertEquals((await res.json()).error, 'key_registered_to_another_account');
});

Deno.test('unexpected verifier errors surface as a crash, not a silent success', async () => {
  const t = fake({ verify: () => Promise.reject(new Error('boom')) });
  await assertRejects(() => handleRegister(post(good), t.deps));
});
