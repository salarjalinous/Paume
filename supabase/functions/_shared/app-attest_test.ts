import { assert, assertEquals, assertRejects, assertThrows } from '@std/assert';

import {
  appIdHash,
  AttestError,
  b64ToBytes,
  bytesToB64,
  decodeCbor,
  derToRawEcdsa,
  rootFingerprint,
  sha256,
  verifyAssertion,
  verifyAttestation,
} from './app-attest.ts';
import fx from './testdata/app-attest-apple.json' with { type: 'json' };

const validAt = new Date(fx.validAt);
const opts = { teamId: fx.teamId, bundleId: fx.bundleId, now: validAt };
const text = (b64: string) => new TextDecoder().decode(b64ToBytes(b64));

async function code(p: Promise<unknown>): Promise<string> {
  const e = await assertRejects(() => p, AttestError);
  return (e as AttestError).code;
}

// Minimal CBOR encoder for building synthetic objects in tests.
function cbor(v: unknown): Uint8Array {
  const head = (major: number, n: number): number[] =>
    n < 24
      ? [(major << 5) | n]
      : n < 256
      ? [(major << 5) | 24, n]
      : n < 65536
      ? [(major << 5) | 25, n >> 8, n & 255]
      : [(major << 5) | 26, (n >>> 24) & 255, (n >> 16) & 255, (n >> 8) & 255, n & 255];
  const out: number[] = [];
  const walk = (x: unknown) => {
    if (typeof x === 'number') out.push(...head(0, x));
    else if (typeof x === 'string') {
      const b = new TextEncoder().encode(x);
      out.push(...head(3, b.length), ...b);
    } else if (x instanceof Uint8Array) out.push(...head(2, x.length), ...x);
    else if (Array.isArray(x)) {
      out.push(...head(4, x.length));
      x.forEach(walk);
    } else {
      const e = Object.entries(x as Record<string, unknown>);
      out.push(...head(5, e.length));
      for (const [k, val] of e) {
        walk(k);
        walk(val);
      }
    }
  };
  walk(v);
  return new Uint8Array(out);
}

// Raw r||s to DER, the way Apple encodes signatures.
function rawToDer(raw: Uint8Array): Uint8Array {
  const int = (b: Uint8Array) => {
    let i = 0;
    while (i < b.length - 1 && b[i] === 0) i++;
    const v = b.subarray(i);
    return v[0] & 0x80 ? [0x02, v.length + 1, 0, ...v] : [0x02, v.length, ...v];
  };
  const body = [...int(raw.subarray(0, 32)), ...int(raw.subarray(32))];
  return new Uint8Array([0x30, body.length, ...body]);
}

async function device() {
  const keys = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const spki = bytesToB64(new Uint8Array(await crypto.subtle.exportKey('spki', keys.publicKey)));
  const rp = await appIdHash('TEAM123456', 'app.paume.mobile');
  async function assertion(clientData: string, counter: number, rpHash: Uint8Array = rp) {
    const ad = new Uint8Array(37);
    ad.set(rpHash, 0);
    ad[32] = 0x40;
    new DataView(ad.buffer).setUint32(33, counter);
    const nonce = await sha256(ad, await sha256(new TextEncoder().encode(clientData)));
    const raw = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, keys.privateKey, nonce));
    return cbor({ signature: rawToDer(raw), authenticatorData: ad });
  }
  return { spki, rp, assertion };
}

Deno.test('pinned root matches the published Apple App Attestation Root CA fingerprint', async () => {
  assertEquals(await rootFingerprint(), '1cb9823ba28ba6ad2d33a006941de2ae4f513ef1d4e831b9f7e0fa7b6242c932');
});

Deno.test('DER signature to raw r||s: strips sign bytes and left pads short integers', () => {
  const r = new Uint8Array(32).fill(0x81);
  const s = new Uint8Array(32);
  s[31] = 7;
  const raw = derToRawEcdsa(rawToDer(new Uint8Array([...r, ...s])), 32);
  assertEquals(raw.length, 64);
  assertEquals(raw.subarray(0, 32), r);
  assertEquals(raw.subarray(32), s);
  assertThrows(() => derToRawEcdsa(new Uint8Array([0x30, 0x03, 0x02, 0x01, 0x80]), 32), AttestError); // one int, negative
  assertThrows(() => derToRawEcdsa(rawToDer(new Uint8Array(64).fill(1)).subarray(0, 10), 32), AttestError);
  const tooLong = new Uint8Array([0x30, 0x26, 0x02, 0x21, 0x01, ...new Uint8Array(32), 0x02, 0x01, 0x01]);
  assertThrows(() => derToRawEcdsa(tooLong, 32), AttestError);
});

Deno.test('strict CBOR: rejects truncation, trailing bytes, duplicate keys and unsupported types', () => {
  assertEquals(decodeCbor(cbor({ a: 1, b: new Uint8Array([9]) })), { a: 1, b: new Uint8Array([9]) });
  const bad = (bytes: number[], c: string) =>
    assertEquals((assertThrows(() => decodeCbor(new Uint8Array(bytes)), AttestError) as AttestError).code, c);
  bad([0x5a, 0xff, 0xff, 0xff, 0xff], 'cbor_truncated');
  bad([0x45, 1, 2], 'cbor_truncated');
  bad([0x01, 0x02], 'cbor_trailing');
  bad([0xa2, 0x61, 0x61, 1, 0x61, 0x61, 2], 'cbor_duplicate_key');
  bad([0x5f, 0x41, 1, 0xff], 'cbor_unsupported');
  bad([0x20], 'cbor_unsupported');
  bad([0xa1, 0x01, 0x01], 'cbor_bad_key');
});

Deno.test('assertion: accepts a valid signature and returns the new counter', async () => {
  const d = await device();
  const a = await d.assertion('nonce-and-hashes', 5);
  assertEquals(await verifyAssertion(a, 'nonce-and-hashes', d.spki, 4, d.rp), { counter: 5 });
});

Deno.test('assertion: rejects different client data (wrong challenge)', async () => {
  const d = await device();
  const a = await d.assertion('the-real-challenge', 1);
  assertEquals(await code(verifyAssertion(a, 'another-challenge', d.spki, 0, d.rp)), 'signature_invalid');
});

Deno.test('assertion: rejects a counter that does not increase (replay)', async () => {
  const d = await device();
  const a = await d.assertion('x', 3);
  assertEquals(await code(verifyAssertion(a, 'x', d.spki, 3, d.rp)), 'counter_not_increasing');
  assertEquals(await code(verifyAssertion(a, 'x', d.spki, 9, d.rp)), 'counter_not_increasing');
});

Deno.test('assertion: rejects another app id (rpIdHash)', async () => {
  const d = await device();
  const other = await appIdHash('TEAM123456', 'com.example.other');
  const a = await d.assertion('x', 1, other);
  assertEquals(await code(verifyAssertion(a, 'x', d.spki, 0, d.rp)), 'rp_id_mismatch');
});

Deno.test('assertion: rejects a signature from another key', async () => {
  const d = await device();
  const attacker = await device();
  const a = await attacker.assertion('x', 1, d.rp);
  assertEquals(await code(verifyAssertion(a, 'x', d.spki, 0, d.rp)), 'signature_invalid');
});

Deno.test('assertion: rejects malformed input', async () => {
  const d = await device();
  assertEquals(await code(verifyAssertion(new Uint8Array(0), 'x', d.spki, 0, d.rp)), 'assertion_size');
  assertEquals(await code(verifyAssertion(cbor({ signature: 1 }), 'x', d.spki, 0, d.rp)), 'assertion_bad');
  assertEquals(await code(verifyAssertion(cbor([1]), 'x', d.spki, 0, d.rp)), 'assertion_bad');
  const short = cbor({ signature: new Uint8Array(8), authenticatorData: new Uint8Array(10) });
  assertEquals(await code(verifyAssertion(short, 'x', d.spki, 0, d.rp)), 'auth_data_short');
  const a = await d.assertion('x', 1);
  assertEquals(await code(verifyAssertion(a, 'x', bytesToB64(new Uint8Array(5)), 0, d.rp)), 'stored_key_bad');
});

Deno.test('assertion: verifies a real assertion from an iPhone (third-party fixture)', async () => {
  const rp = await appIdHash(fx.teamId, fx.bundleId);
  const a = b64ToBytes(fx.assertion.assertion);
  const res = await verifyAssertion(a, fx.assertion.clientData, fx.assertion.publicKeySpki, 0, rp);
  assertEquals(res.counter, 1);
  assertEquals(
    await code(verifyAssertion(a, fx.assertion.clientData + ' ', fx.assertion.publicKeySpki, 0, rp)),
    'signature_invalid',
  );
});

Deno.test('attestation: verifies a real production attestation against the pinned Apple root', async () => {
  const p = fx.production;
  const res = await verifyAttestation(b64ToBytes(p.attestation), text(p.challengeBase64), p.keyId, opts);
  assertEquals(res.environment, 'production');
  assert(res.receipt.length > 0);
  // The stored key verifies assertions: the SPKI imports as P-256.
  await crypto.subtle.importKey('spki', b64ToBytes(res.publicKey), { name: 'ECDSA', namedCurve: 'P-256' }, false, [
    'verify',
  ]);
});

Deno.test('attestation: verifies under the Edge Runtime WebCrypto limits (P-256/SHA-256 and P-384/SHA-384 only)', async () => {
  // Supabase's Edge Runtime throws NotSupportedError for any other ECDSA curve and hash pairing.
  // Apple's intermediate (P-384) signs the leaf with SHA-256, which failed in production on 2026-12-14.
  const subtle = crypto.subtle as unknown as { verify: SubtleCrypto['verify'] };
  const original = subtle.verify.bind(crypto.subtle);
  subtle.verify = ((alg: EcdsaParams, key: CryptoKey, sig: BufferSource, data: BufferSource) => {
    const curve = (key.algorithm as EcKeyAlgorithm).namedCurve;
    const hash = typeof alg.hash === 'string' ? alg.hash : alg.hash.name;
    if ((curve === 'P-256' && hash !== 'SHA-256') || (curve === 'P-384' && hash !== 'SHA-384')) {
      return Promise.reject(new DOMException('Not implemented', 'NotSupportedError'));
    }
    return original(alg, key, sig, data);
  }) as SubtleCrypto['verify'];
  try {
    const p = fx.production;
    const res = await verifyAttestation(b64ToBytes(p.attestation), text(p.challengeBase64), p.keyId, opts);
    assertEquals(res.environment, 'production');
  } finally {
    subtle.verify = original;
  }
});

Deno.test('attestation: development environment only when allowed', async () => {
  const d = fx.development;
  const args = [b64ToBytes(d.attestation), text(d.challengeBase64), d.keyId] as const;
  assertEquals(await code(verifyAttestation(...args, opts)), 'development_not_allowed');
  assertEquals((await verifyAttestation(...args, { ...opts, allowDevelopment: true })).environment, 'development');
});

Deno.test('attestation: rejects the wrong challenge, key id, app id, and expired certificates', async () => {
  const p = fx.production;
  const att = b64ToBytes(p.attestation);
  const ch = text(p.challengeBase64);
  assertEquals(await code(verifyAttestation(att, ch + 'x', p.keyId, opts)), 'nonce_mismatch');
  assertEquals(await code(verifyAttestation(att, ch, fx.development.keyId, opts)), 'key_id_mismatch');
  assertEquals(
    await code(verifyAttestation(att, ch, p.keyId, { ...opts, bundleId: 'app.paume.mobile' })),
    'rp_id_mismatch',
  );
  assertEquals(
    await code(verifyAttestation(att, ch, p.keyId, { ...opts, now: new Date('2026-12-14') })),
    'cert_expired',
  );
  assertEquals(await code(verifyAttestation(att, ch, p.keyId, { ...opts, teamId: '' })), 'config_missing');
});

Deno.test('attestation: rejects a chain that does not end at the pinned root', async () => {
  // An impostor root: Apple's exact subject name and a fresh P-384 key (generated for this test).
  const p = fx.production;
  const fake = `-----BEGIN CERTIFICATE-----
MIIB9TCCAXygAwIBAgIUdhQDOJb0Vamf/g313tCXTYZ5o38wCgYIKoZIzj0EAwMw
UjEmMCQGA1UEAwwdQXBwbGUgQXBwIEF0dGVzdGF0aW9uIFJvb3QgQ0ExEzARBgNV
BAoMCkFwcGxlIEluYy4xEzARBgNVBAgMCkNhbGlmb3JuaWEwHhcNMjAwMTAxMDAw
MDAwWhcNNDUwMTAxMDAwMDAwWjBSMSYwJAYDVQQDDB1BcHBsZSBBcHAgQXR0ZXN0
YXRpb24gUm9vdCBDQTETMBEGA1UECgwKQXBwbGUgSW5jLjETMBEGA1UECAwKQ2Fs
aWZvcm5pYTB2MBAGByqGSM49AgEGBSuBBAAiA2IABAIKN3R51XthZjxCnFuwcObB
R8C4en5e8MqxjxQ/zjtqQJf7YtfxcxEYXbWGmanE+giMeqcAhvNmvZzF+E+u5en5
1yE2V09ZMZ6AQJcL2zexH8rj7z+HIUiwX0p4F2zJWaMTMBEwDwYDVR0TAQH/BAUw
AwEB/zAKBggqhkjOPQQDAwNnADBkAjBj2VVyAHzmmuUgtzg7ik05oLeOv5o47Gzw
QqEatuXonF3dX0z/kCnXS4JiwXkN69gCMHUC/kQICzImBbcLk/N1xYBdK9ceblAd
SvbatZrilxWOLVW9NJW2AamvHy+tkEyIQg==
-----END CERTIFICATE-----`;
  const c = await code(
    verifyAttestation(b64ToBytes(p.attestation), text(p.challengeBase64), p.keyId, { ...opts, rootPem: fake }),
  );
  assertEquals(c, 'chain_root');
});

Deno.test('attestation: rejects wrong format, missing chain and garbage', async () => {
  const kid = fx.production.keyId;
  assertEquals(await code(verifyAttestation(new Uint8Array(0), 'c', kid, opts)), 'attestation_size');
  assertEquals(await code(verifyAttestation(cbor({ fmt: 'packed' }), 'c', kid, opts)), 'attestation_format');
  const noChain = cbor({
    fmt: 'apple-appattest',
    attStmt: { x5c: [], receipt: new Uint8Array(1) },
    authData: new Uint8Array(60),
  });
  assertEquals(await code(verifyAttestation(noChain, 'c', kid, opts)), 'x5c_bad');
  const junkCerts = cbor({
    fmt: 'apple-appattest',
    attStmt: { x5c: [new Uint8Array([1, 2]), new Uint8Array([3])], receipt: new Uint8Array(1) },
    authData: new Uint8Array(60),
  });
  await assertRejects(() => verifyAttestation(junkCerts, 'c', kid, opts), AttestError);
  assertEquals(await code(verifyAttestation(cbor({ fmt: 'apple-appattest' }), 'c', 'AAAA', opts)), 'key_id_bad');
  assertEquals(await code(verifyAttestation(new Uint8Array([0xff]), 'c', kid, opts)), 'cbor_unsupported');
});

Deno.test('attestation: a key id has one spelling (no unpadded, url-safe or whitespace variants)', async () => {
  const p = fx.production;
  const att = b64ToBytes(p.attestation);
  const ch = text(p.challengeBase64);
  const variants = [
    p.keyId.replace(/=+$/, ''),
    p.keyId.replace(/\+/g, '-').replace(/\//g, '_'),
    ` ${p.keyId}`,
    `${p.keyId.slice(0, 10)}\n${p.keyId.slice(10)}`,
  ];
  for (const v of variants) assertEquals(await code(verifyAttestation(att, ch, v, opts)), 'key_id_bad');
});

Deno.test('attestation: a structurally broken certificate is an AttestError, not a crash', async () => {
  // DER with an empty validity SEQUENCE and a well-formed EC key, so parsing reaches the dates.
  const tlv = (tag: number, body: number[]) => [tag, body.length, ...body];
  const alg = tlv(0x30, [0x06, 8, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x04, 0x03, 0x02]);
  const spki = tlv(0x30, [
    ...tlv(0x30, [
      0x06,
      7,
      0x2a,
      0x86,
      0x48,
      0xce,
      0x3d,
      0x02,
      0x01,
      0x06,
      8,
      0x2a,
      0x86,
      0x48,
      0xce,
      0x3d,
      0x03,
      0x01,
      0x07,
    ]),
    ...tlv(0x03, [0, 4, 1, 2]),
  ]);
  const tbs = tlv(0x30, [...tlv(0x02, [1]), ...alg, ...tlv(0x30, []), ...tlv(0x30, []), ...tlv(0x30, []), ...spki]);
  const cert = new Uint8Array(tlv(0x30, [...tbs, ...alg, ...tlv(0x03, [0, 1])]));
  const att = cbor({
    fmt: 'apple-appattest',
    attStmt: { x5c: [cert, cert], receipt: new Uint8Array(1) },
    authData: new Uint8Array(60),
  });
  assertEquals(await code(verifyAttestation(att, 'c', fx.production.keyId, opts)), 'cert_bad');
});
