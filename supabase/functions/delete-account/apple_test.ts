import { assertEquals } from '@std/assert';

import {
  APPLE_REVOKE_URL,
  APPLE_TOKEN_URL,
  type AppleConfig,
  appleConfig,
  appleSelfCheck,
  clientSecret,
  parseAuthorizationCode,
  revokeAppleTokens,
} from './apple.ts';

const NOW = new Date('2027-01-05T15:00:00Z');
const CODE = 'c1a2b3.0.abcd.EFGH';

const b64 = (bytes: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(bytes)));
const unb64url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const fakeIdToken = (sub: string) => `x.${btoa(JSON.stringify({ iss: 'https://appleid.apple.com', sub }))}.y`;

/** A fresh P-256 key in .p8 form (PKCS #8 PEM), like the one Apple lets you download once. */
async function testKey(): Promise<{ cfg: AppleConfig; publicKey: CryptoKey }> {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const der = b64(await crypto.subtle.exportKey('pkcs8', pair.privateKey));
  const pem = `-----BEGIN PRIVATE KEY-----\n${der.match(/.{1,64}/g)!.join('\n')}\n-----END PRIVATE KEY-----`;
  return {
    cfg: { teamId: 'TEAM123456', keyId: 'KEY1234567', privateKeyPem: pem, clientId: 'app.paume.mobile' },
    publicKey: pair.publicKey,
  };
}

type Call = { url: string; form: Record<string, string> };

function fakeApple(answers: Array<Response | Error>): { fetch: typeof fetch; calls: Call[] } {
  const calls: Call[] = [];
  const f = (input: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(input), form: Object.fromEntries(new URLSearchParams(String(init?.body))) });
    const next = answers.shift();
    if (!next) throw new Error('unexpected Apple call');
    return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
  };
  return { fetch: f as typeof fetch, calls };
}

const tokens = (over: Record<string, unknown> = {}) =>
  Response.json({
    access_token: 'access-AAA',
    refresh_token: 'refresh-RRR',
    id_token: fakeIdToken('apple-sub-1'),
    token_type: 'Bearer',
    ...over,
  });

Deno.test('the client secret is an ES256 JWT Apple accepts: kid, iss, aud, sub, short exp, valid signature', async () => {
  const { cfg, publicKey } = await testKey();
  const jwt = await clientSecret(cfg, NOW);
  const [h, p, sig] = jwt.split('.');
  assertEquals(JSON.parse(new TextDecoder().decode(unb64url(h))), { alg: 'ES256', kid: 'KEY1234567' });
  const iat = Math.floor(NOW.getTime() / 1000);
  assertEquals(JSON.parse(new TextDecoder().decode(unb64url(p))), {
    iss: 'TEAM123456',
    iat,
    exp: iat + 300,
    aud: 'https://appleid.apple.com',
    sub: 'app.paume.mobile',
  });
  const ok = await crypto.subtle.verify(
    { name: 'ECDSA', hash: 'SHA-256' },
    publicKey,
    unb64url(sig),
    new TextEncoder().encode(`${h}.${p}`),
  );
  assertEquals(ok, true);
});

Deno.test('exchanges the code, then revokes the refresh token', async () => {
  const { cfg } = await testKey();
  const apple = fakeApple([tokens(), new Response(null, { status: 200 })]);
  const out = await revokeAppleTokens({ cfg, code: CODE, appleSub: 'apple-sub-1', now: NOW, fetch: apple.fetch });
  assertEquals(out, 'revoked');
  assertEquals(apple.calls.map((c) => c.url), [APPLE_TOKEN_URL, APPLE_REVOKE_URL]);
  const [exchange, revoke] = apple.calls.map((c) => c.form);
  assertEquals(
    [exchange.client_id, exchange.code, exchange.grant_type, exchange.client_secret.split('.').length],
    ['app.paume.mobile', CODE, 'authorization_code', 3],
  );
  assertEquals('redirect_uri' in exchange, false);
  assertEquals([revoke.client_id, revoke.token, revoke.token_type_hint], [
    'app.paume.mobile',
    'refresh-RRR',
    'refresh_token',
  ]);
});

Deno.test('with no refresh token, the access token is revoked', async () => {
  const { cfg } = await testKey();
  const apple = fakeApple([tokens({ refresh_token: undefined }), new Response(null, { status: 200 })]);
  assertEquals(
    await revokeAppleTokens({ cfg, code: CODE, appleSub: 'apple-sub-1', now: NOW, fetch: apple.fetch }),
    'revoked',
  );
  assertEquals([apple.calls[1].form.token, apple.calls[1].form.token_type_hint], ['access-AAA', 'access_token']);
});

Deno.test('without the account Apple user id, or without an id_token, nothing is revoked', async () => {
  const { cfg } = await testKey();
  const noSub = fakeApple([tokens()]);
  assertEquals(
    await revokeAppleTokens({ cfg, code: CODE, appleSub: null, now: NOW, fetch: noSub.fetch, log: () => {} }),
    'mismatch',
  );
  assertEquals(noSub.calls.length, 1);
  const noIdToken = fakeApple([tokens({ id_token: undefined })]);
  assertEquals(
    await revokeAppleTokens({
      cfg,
      code: CODE,
      appleSub: 'apple-sub-1',
      now: NOW,
      fetch: noIdToken.fetch,
      log: () => {},
    }),
    'mismatch',
  );
  assertEquals(noIdToken.calls.length, 1);
});

Deno.test('a code for another Apple ID is not revoked', async () => {
  const { cfg } = await testKey();
  const apple = fakeApple([tokens({ id_token: fakeIdToken('someone-else') })]);
  assertEquals(
    await revokeAppleTokens({ cfg, code: CODE, appleSub: 'apple-sub-1', now: NOW, fetch: apple.fetch, log: () => {} }),
    'mismatch',
  );
  assertEquals(apple.calls.length, 1);
});

Deno.test('Apple errors and network failures come back as failed, and the log never holds a code or token', async () => {
  const { cfg } = await testKey();
  const cases: Array<Array<Response | Error>> = [
    [Response.json({ error: 'invalid_grant' }, { status: 400 })],
    [tokens(), Response.json({ error: 'invalid_client' }, { status: 400 })],
    [new TypeError(`network down near ${CODE}`)],
    [Response.json({ token_type: 'Bearer' })],
  ];
  for (const answers of cases) {
    const lines: string[] = [];
    const apple = fakeApple(answers);
    const out = await revokeAppleTokens({
      cfg,
      code: CODE,
      appleSub: 'apple-sub-1',
      now: NOW,
      fetch: apple.fetch,
      log: (m) => lines.push(m),
    });
    assertEquals(out, 'failed');
    const text = lines.join('\n');
    for (const secret of [CODE, 'refresh-RRR', 'access-AAA', apple.calls[0].form.client_secret]) {
      assertEquals(text.includes(secret), false, `logged ${secret}`);
    }
  }
});

Deno.test('a bad key is a failure, not a crash', async () => {
  const { cfg } = await testKey();
  const apple = fakeApple([]);
  const out = await revokeAppleTokens({
    cfg: { ...cfg, privateKeyPem: '-----BEGIN PRIVATE KEY-----\nAAAA\n-----END PRIVATE KEY-----' },
    code: CODE,
    appleSub: null,
    now: NOW,
    fetch: apple.fetch,
    log: () => {},
  });
  assertEquals([out, apple.calls.length], ['failed', 0]);
});

Deno.test('missing secrets or a missing code never call Apple', async () => {
  const { cfg } = await testKey();
  const apple = fakeApple([]);
  assertEquals(
    await revokeAppleTokens({ cfg: null, code: CODE, appleSub: null, now: NOW, fetch: apple.fetch }),
    'not_configured',
  );
  assertEquals(await revokeAppleTokens({ cfg, code: null, appleSub: null, now: NOW, fetch: apple.fetch }), 'no_code');
  assertEquals(apple.calls.length, 0);
});

Deno.test('appleConfig needs all four secrets and accepts a p8 pasted with literal newlines', () => {
  const env: Record<string, string> = {
    APPLE_TEAM_ID: 'TEAM123456',
    APPLE_SIGNIN_KEY_ID: 'KEY1234567',
    APPLE_SIGNIN_PRIVATE_KEY: '-----BEGIN PRIVATE KEY-----\\nAAAA\\n-----END PRIVATE KEY-----',
    APPLE_SIGNIN_CLIENT_ID: 'app.paume.mobile',
  };
  assertEquals(
    appleConfig((k) => env[k])?.privateKeyPem,
    '-----BEGIN PRIVATE KEY-----\nAAAA\n-----END PRIVATE KEY-----',
  );
  for (const k of Object.keys(env)) {
    assertEquals(appleConfig((x) => (x === k ? undefined : env[x])), null, k);
  }
});

Deno.test('only a plausible code is passed on', () => {
  assertEquals(parseAuthorizationCode(` ${CODE} `), CODE);
  for (const bad of [null, 42, '', 'a b', 'x'.repeat(1025), 'code;drop']) {
    assertEquals(parseAuthorizationCode(bad), null);
  }
});

Deno.test('the self check passes only when Apple accepts the key and refuses a throwaway one', async () => {
  const { cfg, publicKey } = await testKey();
  const err = (error: string) => Response.json({ error }, { status: 400 });
  const ok = () => new Response(null, { status: 200 });
  const signedByCfg = async (jwt: string) => {
    const [h, p, sig] = jwt.split('.');
    const input = new TextEncoder().encode(`${h}.${p}`);
    return await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, publicKey, unb64url(sig), input);
  };

  // The throwaway key goes first, then the saved one, both on a token that never existed.
  const good = fakeApple([err('invalid_client'), ok()]);
  assertEquals(await appleSelfCheck(cfg, NOW, good.fetch), { ok: true, result: 'accepted', apple: 'ok' });
  assertEquals(good.calls.map((c) => [c.url, c.form.token]), [
    [APPLE_REVOKE_URL, 'paume-self-check'],
    [APPLE_REVOKE_URL, 'paume-self-check'],
  ]);
  assertEquals(await Promise.all(good.calls.map((c) => signedByCfg(c.form.client_secret))), [false, true]);

  assertEquals(await appleSelfCheck(cfg, NOW, fakeApple([err('invalid_client'), err('invalid_client')]).fetch), {
    ok: false,
    result: 'refused',
    apple: 'invalid_client',
  });

  // Revoking says ok to anyone, so it proves nothing: the client credentials grant decides.
  const second = fakeApple([ok(), err('invalid_client'), Response.json({ access_token: 'secret-token' })]);
  const answer = await appleSelfCheck(cfg, NOW, second.fetch);
  assertEquals(answer, { ok: true, result: 'accepted', apple: 'ok' });
  assertEquals(second.calls.map((c) => c.url), [APPLE_REVOKE_URL, APPLE_TOKEN_URL, APPLE_TOKEN_URL]);
  assertEquals(second.calls[2].form.grant_type, 'client_credentials');

  // Neither request tells the keys apart, or Apple says something else: never a pass.
  assertEquals((await appleSelfCheck(cfg, NOW, fakeApple([ok(), ok()]).fetch)).result, 'inconclusive');
  assertEquals(
    (await appleSelfCheck(cfg, NOW, fakeApple([err('invalid_client'), new Response('', { status: 503 })]).fetch))
      .result,
    'inconclusive',
  );
});

Deno.test('the self check names a missing or unreadable key without calling Apple, and an unreachable Apple', async () => {
  const { cfg } = await testKey();
  const none = fakeApple([]);
  assertEquals(await appleSelfCheck(null, NOW, none.fetch), { ok: false, result: 'not_configured' });
  // Another service's API key pasted in its place.
  const swapped = { ...cfg, privateKeyPem: 'not-a-p8_key-0123456789' };
  assertEquals(await appleSelfCheck(swapped, NOW, none.fetch), { ok: false, result: 'unreadable_key' });
  assertEquals(none.calls, []);
  assertEquals(await appleSelfCheck(cfg, NOW, fakeApple([new TypeError('network')]).fetch), {
    ok: false,
    result: 'unreachable',
  });
});
