import { assertEquals } from '@std/assert';

import { appIdHash, bytesToB64, sha256 } from '../_shared/app-attest.ts';
import { makeVerifyAttest } from './attest.ts';

const config = { teamId: 'ABCDE12345', bundleId: 'app.paume.mobile', allowDevelopment: false };

async function setup() {
  const keys = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const spki = bytesToB64(new Uint8Array(await crypto.subtle.exportKey('spki', keys.publicKey)));
  const rp = await appIdHash(config.teamId, config.bundleId);
  // One stored key for u1 with counter 2. advance() is a compare-and-set like the SQL update.
  const rows = new Map([['k1', { user_id: 'u1', public_key: spki, counter: 2 }]]);
  const store = {
    find: (k: string, u: string) => {
      const r = rows.get(k);
      return Promise.resolve(r && r.user_id === u ? { public_key: r.public_key, counter: r.counter } : null);
    },
    advance: (k: string, u: string, c: number) => {
      const r = rows.get(k);
      if (!r || r.user_id !== u || !(r.counter < c)) return Promise.resolve(false);
      r.counter = c;
      return Promise.resolve(true);
    },
  };
  async function assertion(clientData: string, counter: number) {
    const ad = new Uint8Array(37);
    ad.set(rp);
    new DataView(ad.buffer).setUint32(33, counter);
    const nonce = await sha256(ad, await sha256(new TextEncoder().encode(clientData)));
    const raw = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, keys.privateKey, nonce));
    const der = (b: Uint8Array) => (b[0] & 0x80 ? [0x02, 33, 0, ...b] : [0x02, 32, ...b]);
    const body = [...der(raw.subarray(0, 32)), ...der(raw.subarray(32))];
    const sig = new Uint8Array([0x30, body.length, ...body]);
    // CBOR {"signature": bstr, "authenticatorData": bstr(37)}
    const enc = new TextEncoder();
    const cbor = new Uint8Array([
      0xa2,
      0x69,
      ...enc.encode('signature'),
      0x58,
      sig.length,
      ...sig,
      0x71,
      ...enc.encode('authenticatorData'),
      0x58,
      37,
      ...ad,
    ]);
    return bytesToB64(cbor);
  }
  return { rows, store, assertion };
}

const clientData = 'n'.repeat(64) + 'a'.repeat(64) + 'b'.repeat(64);

Deno.test('valid assertion: valid, and the stored counter advances', async () => {
  const s = await setup();
  const verify = makeVerifyAttest(config, s.store);
  const a = await s.assertion(clientData, 3);
  assertEquals(await verify({ userId: 'u1', keyId: 'k1', assertion: a, clientData }), 'valid');
  assertEquals(s.rows.get('k1')!.counter, 3);
});

Deno.test('replayed assertion (same counter) is invalid', async () => {
  const s = await setup();
  const verify = makeVerifyAttest(config, s.store);
  const a = await s.assertion(clientData, 3);
  assertEquals(await verify({ userId: 'u1', keyId: 'k1', assertion: a, clientData }), 'valid');
  assertEquals(await verify({ userId: 'u1', keyId: 'k1', assertion: a, clientData }), 'invalid');
});

Deno.test('a concurrent request that loses the counter compare-and-set is invalid', async () => {
  const s = await setup();
  const verify = makeVerifyAttest(config, { ...s.store, advance: () => Promise.resolve(false) });
  assertEquals(
    await verify({ userId: 'u1', keyId: 'k1', assertion: await s.assertion(clientData, 9), clientData }),
    'invalid',
  );
});

Deno.test('assertion over other client data (rewritten signals) is invalid', async () => {
  const s = await setup();
  const verify = makeVerifyAttest(config, s.store);
  const a = await s.assertion(clientData, 3);
  assertEquals(await verify({ userId: 'u1', keyId: 'k1', assertion: a, clientData: clientData + 'x' }), 'invalid');
  assertEquals(s.rows.get('k1')!.counter, 2);
});

Deno.test('unknown key, or a key registered to another user, is unavailable', async () => {
  const s = await setup();
  const verify = makeVerifyAttest(config, s.store);
  const a = await s.assertion(clientData, 3);
  assertEquals(await verify({ userId: 'u1', keyId: 'nope', assertion: a, clientData }), 'unavailable');
  assertEquals(await verify({ userId: 'u2', keyId: 'k1', assertion: a, clientData }), 'unavailable');
});

Deno.test('garbage assertion for a registered key is invalid', async () => {
  const s = await setup();
  const verify = makeVerifyAttest(config, s.store);
  assertEquals(await verify({ userId: 'u1', keyId: 'k1', assertion: '!!!', clientData }), 'invalid');
  assertEquals(await verify({ userId: 'u1', keyId: 'k1', assertion: 'AAAA', clientData }), 'invalid');
});

Deno.test('missing Team ID or a storage error never yields valid', async () => {
  const s = await setup();
  const a = await s.assertion(clientData, 3);
  const logs: string[] = [];
  const noTeam = makeVerifyAttest({ ...config, teamId: null }, s.store, (m) => logs.push(m));
  assertEquals(await noTeam({ userId: 'u1', keyId: 'k1', assertion: a, clientData }), 'unavailable');
  const broken = makeVerifyAttest(config, { ...s.store, find: () => Promise.reject(new Error('db down')) });
  assertEquals(await broken({ userId: 'u1', keyId: 'k1', assertion: a, clientData }), 'unavailable');
  const brokenWrite = makeVerifyAttest(config, { ...s.store, advance: () => Promise.reject(new Error('db down')) });
  assertEquals(await brokenWrite({ userId: 'u1', keyId: 'k1', assertion: a, clientData }), 'unavailable');
  assertEquals(logs, ['app attest: APPLE_TEAM_ID is not set']);
});
