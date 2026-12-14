// App Attest verification (docs/specs/checkin.md, task C6).
//
// Follows Apple's "Validating apps that connect to your server":
// https://developer.apple.com/documentation/devicecheck/validating-apps-that-connect-to-your-server
//
// A strict CBOR subset reader and a strict DER subset reader cover exactly the
// structures Apple sends. Certificate signatures are checked with
// @noble/curves (audited, no dependencies), because the Supabase Edge Runtime's
// WebCrypto refuses ECDSA P-384 with SHA-256, which is how Apple's intermediate
// signs the leaf. Digests and the device's P-256 assertion use WebCrypto.
// See docs/decisions.md (2026-12-14, App Attest).

import { p256, p384 } from '@noble/curves/nist';

/**
 * Apple App Attestation Root CA, published at
 * https://www.apple.com/certificateauthority/Apple_App_Attestation_Root_CA.pem
 * Subject: CN=Apple App Attestation Root CA, O=Apple Inc., ST=California.
 * Valid 2020-03-18 to 2045-03-15. SHA-256 of the DER: APPLE_ROOT_SHA256 below.
 * apple.com was not reachable from the build sandbox; this copy matched byte for byte in
 * two independent npm packages, and it verifies Apple's real chain in the tests. Compare the
 * fingerprint with Apple's file once: `openssl x509 -in <file> -noout -fingerprint -sha256`.
 */
export const APPLE_APP_ATTEST_ROOT_PEM = `-----BEGIN CERTIFICATE-----
MIICITCCAaegAwIBAgIQC/O+DvHN0uD7jG5yH2IXmDAKBggqhkjOPQQDAzBSMSYw
JAYDVQQDDB1BcHBsZSBBcHAgQXR0ZXN0YXRpb24gUm9vdCBDQTETMBEGA1UECgwK
QXBwbGUgSW5jLjETMBEGA1UECAwKQ2FsaWZvcm5pYTAeFw0yMDAzMTgxODMyNTNa
Fw00NTAzMTUwMDAwMDBaMFIxJjAkBgNVBAMMHUFwcGxlIEFwcCBBdHRlc3RhdGlv
biBSb290IENBMRMwEQYDVQQKDApBcHBsZSBJbmMuMRMwEQYDVQQIDApDYWxpZm9y
bmlhMHYwEAYHKoZIzj0CAQYFK4EEACIDYgAERTHhmLW07ATaFQIEVwTtT4dyctdh
NbJhFs/Ii2FdCgAHGbpphY3+d8qjuDngIN3WVhQUBHAoMeQ/cLiP1sOUtgjqK9au
Yen1mMEvRq9Sk3Jm5X8U62H+xTD3FE9TgS41o0IwQDAPBgNVHRMBAf8EBTADAQH/
MB0GA1UdDgQWBBSskRBTM72+aEH/pwyp5frq5eWKoTAOBgNVHQ8BAf8EBAMCAQYw
CgYIKoZIzj0EAwMDaAAwZQIwQgFGnByvsiVbpTKwSga0kP0e8EeDS4+sQmTvb7vn
53O5+FRXgeLhpJ06ysC5PrOyAjEAp5U4xDgEgllF7En3VcE3iexZZtKeYnpqtijV
oyFraWVIyd/dganmrduC1bmTBGwD
-----END CERTIFICATE-----`;
export const APPLE_ROOT_SHA256 = '1cb9823ba28ba6ad2d33a006941de2ae4f513ef1d4e831b9f7e0fa7b6242c932';

const OID_NONCE = '1.2.840.113635.100.8.2';
const OID_BASIC_CONSTRAINTS = '2.5.29.19';
const OID_EC_PUBLIC_KEY = '1.2.840.10045.2.1';
const CURVES: Record<string, { name: 'P-256' | 'P-384'; size: number; ecdsa: typeof p256 }> = {
  '1.2.840.10045.3.1.7': { name: 'P-256', size: 32, ecdsa: p256 },
  '1.3.132.0.34': { name: 'P-384', size: 48, ecdsa: p384 },
};
const SIG_HASH: Record<string, 'SHA-256' | 'SHA-384'> = {
  '1.2.840.10045.4.3.2': 'SHA-256',
  '1.2.840.10045.4.3.3': 'SHA-384',
};
const AAGUID_PROD = new Uint8Array([...new TextEncoder().encode('appattest'), 0, 0, 0, 0, 0, 0, 0]);
const AAGUID_DEV = new TextEncoder().encode('appattestdevelop');
const MAX_ATTESTATION_BYTES = 16 * 1024;
const MAX_ASSERTION_BYTES = 1024;

/** A verification failure. `code` is stable and safe to log; never echo raw input back to clients. */
export class AttestError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}
const fail = (code: string): never => {
  throw new AttestError(code);
};

// Bytes helpers -------------------------------------------------------------

export function b64ToBytes(s: string): Uint8Array<ArrayBuffer> {
  let bin: string;
  try {
    bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
  } catch {
    return fail('bad_base64');
  }
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function bytesToB64(b: Uint8Array): string {
  let s = '';
  for (const x of b) s += String.fromCharCode(x);
  return btoa(s);
}

export async function sha256(...parts: Uint8Array[]): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', concat(...parts)));
}

function concat(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

function equal(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i];
  return d === 0;
}

const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
const utf8 = (s: string) => new TextEncoder().encode(s);

/** RP ID hash Apple puts in authenticator data: sha256 of the App ID ("TEAMID.bundle.id"). */
export function appIdHash(teamId: string, bundleId: string): Promise<Uint8Array<ArrayBuffer>> {
  return sha256(utf8(`${teamId}.${bundleId}`));
}

// Strict CBOR subset --------------------------------------------------------
// Unsigned ints, byte strings, text strings, arrays and maps with text keys,
// definite lengths only, no trailing bytes. That is all App Attest uses.

type Cbor = number | Uint8Array | string | Cbor[] | { [k: string]: Cbor };

export function decodeCbor(buf: Uint8Array): Cbor {
  let pos = 0;
  const need = (n: number) => {
    if (n < 0 || pos + n > buf.length) fail('cbor_truncated');
  };
  const readLen = (info: number): number => {
    if (info < 24) return info;
    const n = info === 24 ? 1 : info === 25 ? 2 : info === 26 ? 4 : 0;
    if (!n) return fail('cbor_unsupported');
    need(n);
    let v = 0;
    for (let i = 0; i < n; i++) v = v * 256 + buf[pos++];
    return v;
  };
  const item = (depth: number): Cbor => {
    if (depth > 8) fail('cbor_too_deep');
    need(1);
    const ib = buf[pos++];
    const major = ib >> 5;
    const len = readLen(ib & 0x1f);
    switch (major) {
      case 0:
        return len;
      case 2: {
        need(len);
        const v = buf.slice(pos, pos + len);
        pos += len;
        return v;
      }
      case 3: {
        need(len);
        let v: string;
        try {
          v = new TextDecoder('utf-8', { fatal: true }).decode(buf.subarray(pos, pos + len));
        } catch {
          return fail('cbor_bad_text');
        }
        pos += len;
        return v;
      }
      case 4: {
        if (len > 16) fail('cbor_too_long');
        const arr: Cbor[] = [];
        for (let i = 0; i < len; i++) arr.push(item(depth + 1));
        return arr;
      }
      case 5: {
        if (len > 16) fail('cbor_too_long');
        const obj: { [k: string]: Cbor } = Object.create(null);
        for (let i = 0; i < len; i++) {
          const k = item(depth + 1);
          if (typeof k !== 'string') fail('cbor_bad_key');
          if (Object.hasOwn(obj, k as string)) fail('cbor_duplicate_key');
          obj[k as string] = item(depth + 1);
        }
        return obj;
      }
      default:
        return fail('cbor_unsupported');
    }
  };
  const v = item(0);
  if (pos !== buf.length) fail('cbor_trailing');
  return v;
}

// Strict DER subset ---------------------------------------------------------

interface Tlv {
  tag: number;
  /** Offset of the first content byte. */
  start: number;
  /** Offset just past the last content byte. */
  end: number;
  /** Offset of the tag byte. */
  at: number;
}

function readTlv(b: Uint8Array, at: number, limit = b.length): Tlv {
  if (at + 2 > limit) fail('der_truncated');
  const tag = b[at];
  if ((tag & 0x1f) === 0x1f) fail('der_unsupported_tag');
  let len = b[at + 1];
  let start = at + 2;
  if (len & 0x80) {
    const n = len & 0x7f;
    if (n === 0 || n > 3 || start + n > limit) fail('der_bad_length');
    len = 0;
    for (let i = 0; i < n; i++) len = len * 256 + b[start + i];
    start += n;
  }
  if (start + len > limit) fail('der_truncated');
  return { tag, start, end: start + len, at };
}

function children(b: Uint8Array, parent: Tlv): Tlv[] {
  const out: Tlv[] = [];
  let p = parent.start;
  while (p < parent.end) {
    const t = readTlv(b, p, parent.end);
    out.push(t);
    p = t.end;
  }
  return out;
}

function expectTag(t: Tlv | undefined, tag: number): Tlv {
  if (!t || t.tag !== tag) fail('der_unexpected');
  return t as Tlv;
}

function oid(b: Uint8Array, t: Tlv): string {
  expectTag(t, 0x06);
  const parts: number[] = [];
  let v = 0;
  for (let i = t.start; i < t.end; i++) {
    v = v * 128 + (b[i] & 0x7f);
    if (!(b[i] & 0x80)) {
      if (parts.length === 0) parts.push(v < 80 ? Math.floor(v / 40) : 2, v < 80 ? v % 40 : v - 80);
      else parts.push(v);
      v = 0;
    }
  }
  return parts.join('.');
}

function derTime(b: Uint8Array, t: Tlv): Date {
  const s = new TextDecoder().decode(b.subarray(t.start, t.end));
  const m = t.tag === 0x17
    ? /^(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})Z$/.exec(s)
    : t.tag === 0x18
    ? /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})Z$/.exec(s)
    : null;
  if (!m) return fail('der_bad_time');
  let year = Number(m[1]);
  if (t.tag === 0x17) year += year < 50 ? 2000 : 1900;
  return new Date(Date.UTC(year, Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6])));
}

interface Cert {
  tbs: Uint8Array;
  sigAlg: string;
  signature: Uint8Array;
  issuer: Uint8Array;
  subject: Uint8Array;
  notBefore: Date;
  notAfter: Date;
  spki: Uint8Array<ArrayBuffer>;
  curve: string;
  /** The raw public key (uncompressed EC point) from the SPKI bit string. */
  publicKey: Uint8Array;
  extensions: Map<string, Uint8Array>;
}

/** Parses one certificate. Any malformed input is an AttestError (a 400), never a crash. */
function parseCert(der: Uint8Array): Cert {
  try {
    return parseCertStrict(der);
  } catch (e) {
    if (e instanceof AttestError) throw e;
    return fail('cert_bad');
  }
}

function parseCertStrict(der: Uint8Array): Cert {
  const top = readTlv(der, 0);
  if (top.tag !== 0x30 || top.end !== der.length) fail('cert_bad');
  const [tbsT, algT, sigT, ...rest] = children(der, top);
  if (rest.length) fail('cert_bad');
  expectTag(tbsT, 0x30);
  const sigAlg = oid(der, children(der, expectTag(algT, 0x30))[0]);
  expectTag(sigT, 0x03);
  if (der[sigT.start] !== 0) fail('cert_bad_signature');

  const f = children(der, tbsT);
  let i = 0;
  if (f[i]?.tag === 0xa0) i++; // version
  expectTag(f[i++], 0x02); // serial
  const innerAlg = oid(der, children(der, expectTag(f[i++], 0x30))[0]);
  if (innerAlg !== sigAlg) fail('cert_alg_mismatch');
  const issuerT = expectTag(f[i++], 0x30);
  const [nb, na] = children(der, expectTag(f[i++], 0x30));
  const subjectT = expectTag(f[i++], 0x30);
  const spkiT = expectTag(f[i++], 0x30);
  const [spkiAlg, spkiBits] = children(der, spkiT);
  const [keyAlg, curveT] = children(der, expectTag(spkiAlg, 0x30));
  if (oid(der, keyAlg) !== OID_EC_PUBLIC_KEY) fail('cert_not_ec');
  expectTag(spkiBits, 0x03);
  if (der[spkiBits.start] !== 0) fail('cert_bad_key');

  const extensions = new Map<string, Uint8Array>();
  for (; i < f.length; i++) {
    if (f[i].tag !== 0xa3) continue;
    for (const ext of children(der, expectTag(children(der, f[i])[0], 0x30))) {
      const parts = children(der, expectTag(ext, 0x30));
      const id = oid(der, parts[0]);
      const value = expectTag(parts[parts.length - 1], 0x04);
      if (extensions.has(id)) fail('cert_duplicate_extension');
      extensions.set(id, der.slice(value.start, value.end));
    }
  }

  return {
    tbs: der.subarray(tbsT.at, tbsT.end),
    sigAlg,
    signature: der.subarray(sigT.start + 1, sigT.end),
    issuer: der.subarray(issuerT.at, issuerT.end),
    subject: der.subarray(subjectT.at, subjectT.end),
    notBefore: derTime(der, nb),
    notAfter: derTime(der, na),
    spki: der.slice(spkiT.at, spkiT.end),
    curve: oid(der, curveT),
    publicKey: der.subarray(spkiBits.start + 1, spkiBits.end),
    extensions,
  };
}

function isCa(cert: Cert): boolean {
  const bc = cert.extensions.get(OID_BASIC_CONSTRAINTS);
  if (!bc) return false;
  const seq = readTlv(bc, 0);
  const first = children(bc, expectTag(seq, 0x30))[0];
  return !!first && first.tag === 0x01 && bc[first.start] !== 0;
}

function pemToDer(pem: string): Uint8Array<ArrayBuffer> {
  return b64ToBytes(pem.replace(/-----[^-]+-----/g, '').replace(/\s+/g, ''));
}

/**
 * Converts an ASN.1 DER ECDSA signature (SEQUENCE { r INTEGER, s INTEGER }),
 * which Apple and X.509 use, to the raw r||s form WebCrypto expects.
 */
export function derToRawEcdsa(sig: Uint8Array, size: number): Uint8Array<ArrayBuffer> {
  const seq = readTlv(sig, 0);
  if (seq.tag !== 0x30 || seq.end !== sig.length) fail('sig_bad_der');
  const ints = children(sig, seq);
  if (ints.length !== 2) fail('sig_bad_der');
  const out = new Uint8Array(size * 2);
  ints.forEach((t, k) => {
    expectTag(t, 0x02);
    let v = sig.subarray(t.start, t.end);
    if (v.length === 0 || v[0] & 0x80) fail('sig_bad_der'); // negative or empty
    while (v.length > 1 && v[0] === 0) v = v.subarray(1);
    if (v.length > size) fail('sig_bad_der');
    out.set(v, k * size + size - v.length);
  });
  return out;
}

async function verifySignedBy(child: Cert, issuer: Cert): Promise<boolean> {
  const hash = SIG_HASH[child.sigAlg];
  const curve = CURVES[issuer.curve];
  if (!hash || !curve) return false;
  if (!equal(child.issuer, issuer.subject)) return false;
  // Not crypto.subtle.verify: the Edge Runtime only pairs P-256 with SHA-256 and P-384 with SHA-384.
  const digest = new Uint8Array(await crypto.subtle.digest(hash, new Uint8Array(child.tbs)));
  return curve.ecdsa.verify(derToRawEcdsa(child.signature, curve.size), digest, issuer.publicKey, {
    prehash: false,
    format: 'compact',
    lowS: false,
  });
}

const within = (c: Cert, now: Date) => c.notBefore <= now && now <= c.notAfter;

// Attestation ---------------------------------------------------------------

export interface AttestationOptions {
  teamId: string;
  bundleId: string;
  /** Accept the development environment ("appattestdevelop"). Off in production. */
  allowDevelopment?: boolean;
  /** Clock for certificate validity. Defaults to now. */
  now?: Date;
  /** Trust anchor override, for tests only. */
  rootPem?: string;
}

export interface AttestationResult {
  /** The credential public key as SubjectPublicKeyInfo DER, base64. Store this. */
  publicKey: string;
  environment: 'production' | 'development';
  /** Apple's receipt, for fraud-metric checks later. */
  receipt: Uint8Array;
}

/**
 * Verifies an attestation object from `DCAppAttestService.attestKey`.
 * `challenge` is the one-time server challenge exactly as the app passed it to
 * attestKey (the app hashes its UTF-8 bytes into clientDataHash). Throws AttestError.
 */
export async function verifyAttestation(
  attestationObject: Uint8Array,
  challenge: string,
  keyId: string,
  opts: AttestationOptions,
): Promise<AttestationResult> {
  if (!opts.teamId || !opts.bundleId) fail('config_missing');
  if (!challenge) fail('challenge_missing');
  if (attestationObject.length === 0 || attestationObject.length > MAX_ATTESTATION_BYTES) fail('attestation_size');
  const keyIdBytes = b64ToBytes(keyId);
  // One spelling per key (Apple's: standard base64 with padding). atob also accepts missing
  // padding, url-safe letters and whitespace, which would let one key sit under several key_id rows.
  if (keyIdBytes.length !== 32 || bytesToB64(keyIdBytes) !== keyId) fail('key_id_bad');

  const obj = decodeCbor(attestationObject) as { [k: string]: Cbor };
  if (!obj || typeof obj !== 'object' || Array.isArray(obj) || obj instanceof Uint8Array) fail('attestation_bad');
  if (obj.fmt !== 'apple-appattest') fail('attestation_format');
  const stmt = obj.attStmt as { [k: string]: Cbor };
  const authData = obj.authData;
  if (!stmt || typeof stmt !== 'object' || !(authData instanceof Uint8Array)) fail('attestation_bad');
  const x5c = stmt.x5c;
  const receipt = stmt.receipt;
  if (!Array.isArray(x5c) || x5c.length < 2 || !x5c.every((c) => c instanceof Uint8Array)) fail('x5c_bad');
  if (!(receipt instanceof Uint8Array)) fail('receipt_missing');

  // 1. Chain: credCert <- intermediate <- Apple App Attestation Root CA (pinned).
  const now = opts.now ?? new Date();
  const root = parseCert(pemToDer(opts.rootPem ?? APPLE_APP_ATTEST_ROOT_PEM));
  const leaf = parseCert((x5c as Uint8Array[])[0]);
  const inter = parseCert((x5c as Uint8Array[])[1]);
  if (!within(leaf, now) || !within(inter, now) || !within(root, now)) fail('cert_expired');
  if (!isCa(inter)) fail('chain_not_ca');
  if (!(await verifySignedBy(inter, root))) fail('chain_root');
  if (!(await verifySignedBy(leaf, inter))) fail('chain_leaf');

  // 2 to 4. nonce = sha256(authData || sha256(challenge)) must equal the credCert extension.
  const nonce = await sha256(authData as Uint8Array, await sha256(utf8(challenge)));
  const ext = leaf.extensions.get(OID_NONCE) ?? fail('nonce_missing');
  let embedded: Uint8Array;
  try {
    const seq = expectTag(readTlv(ext, 0), 0x30);
    const tagged = expectTag(children(ext, seq)[0], 0xa1);
    const octets = expectTag(children(ext, tagged)[0], 0x04);
    embedded = ext.subarray(octets.start, octets.end);
  } catch {
    return fail('nonce_missing');
  }
  if (!equal(embedded, nonce)) fail('nonce_mismatch');

  // 5. keyId is the sha256 of the credential public key (the raw EC point).
  if (CURVES[leaf.curve]?.name !== 'P-256') fail('key_not_p256');
  if (!equal(await sha256(leaf.publicKey), keyIdBytes)) fail('key_id_mismatch');

  // 6 to 9. Authenticator data: rpIdHash | flags | counter | aaguid | credIdLen | credId | ...
  const ad = authData as Uint8Array;
  if (ad.length < 55) fail('auth_data_short');
  if (!equal(ad.subarray(0, 32), await appIdHash(opts.teamId, opts.bundleId))) fail('rp_id_mismatch');
  const counter = new DataView(ad.buffer, ad.byteOffset + 33, 4).getUint32(0);
  if (counter !== 0) fail('counter_not_zero');
  const aaguid = ad.subarray(37, 53);
  let environment: AttestationResult['environment'];
  if (equal(aaguid, AAGUID_PROD)) environment = 'production';
  else if (equal(aaguid, AAGUID_DEV)) {
    if (!opts.allowDevelopment) fail('development_not_allowed');
    environment = 'development';
  } else return fail('aaguid_bad');
  const credLen = (ad[53] << 8) | ad[54];
  if (ad.length < 55 + credLen || !equal(ad.subarray(55, 55 + credLen), keyIdBytes)) fail('credential_id_mismatch');

  return { publicKey: bytesToB64(leaf.spki), environment, receipt: receipt as Uint8Array };
}

// Assertion -----------------------------------------------------------------

/**
 * Verifies an assertion from `DCAppAttestService.generateAssertion`.
 * `clientData` is the exact string the app passed to generateAssertion (the
 * app hashes its UTF-8 bytes). Returns the new counter, which the caller must
 * store with a compare-and-set (counter < new) to stop concurrent replays.
 * Throws AttestError.
 */
export async function verifyAssertion(
  assertion: Uint8Array,
  clientData: string,
  storedPublicKey: string,
  storedCounter: number,
  rpIdHash: Uint8Array,
): Promise<{ counter: number }> {
  if (assertion.length === 0 || assertion.length > MAX_ASSERTION_BYTES) fail('assertion_size');
  const obj = decodeCbor(assertion) as { [k: string]: Cbor };
  if (!obj || typeof obj !== 'object' || Array.isArray(obj) || obj instanceof Uint8Array) fail('assertion_bad');
  const { signature, authenticatorData } = obj;
  if (!(signature instanceof Uint8Array) || !(authenticatorData instanceof Uint8Array)) fail('assertion_bad');
  const ad = authenticatorData as Uint8Array;
  if (ad.length < 37) fail('auth_data_short');

  const key = await crypto.subtle.importKey(
    'spki',
    b64ToBytes(storedPublicKey),
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['verify'],
  ).catch(() => fail('stored_key_bad'));
  // The device signs nonce = sha256(authenticatorData || sha256(clientData)) with ECDSA P-256 SHA-256.
  const nonce = await sha256(ad, await sha256(utf8(clientData)));
  const ok = await crypto.subtle.verify(
    { name: 'ECDSA', hash: 'SHA-256' },
    key,
    derToRawEcdsa(signature as Uint8Array, 32),
    nonce,
  );
  if (!ok) fail('signature_invalid');
  if (!equal(ad.subarray(0, 32), rpIdHash)) fail('rp_id_mismatch');
  const counter = new DataView(ad.buffer, ad.byteOffset + 33, 4).getUint32(0);
  if (!(counter > storedCounter)) fail('counter_not_increasing');
  return { counter };
}

/** Hex of the pinned root, for the self-check test. */
export async function rootFingerprint(): Promise<string> {
  return hex(await sha256(pemToDer(APPLE_APP_ATTEST_ROOT_PEM)));
}
