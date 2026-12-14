import { Platform } from 'react-native';

/**
 * App Attest on iOS (docs/specs/checkin.md).
 *
 * Once per account on each device the app generates a Secure Enclave key,
 * asks Apple to attest it against a one-time check-in session nonce, and
 * registers it with the `register-attest` Edge Function. Each check-in then
 * carries an assertion over the same clientData string verify-checkin builds.
 *
 * Android, simulators, and binaries built before the native module was added
 * get null everywhere: the check-in still goes through, unattested (pending at
 * best unless the account is a field tester).
 */

export type AppAttestField = { key_id: string; assertion: string };

/** The subset of @expo/app-integrity used here (iOS functions only). */
export type Integrity = {
  isSupported: boolean;
  generateKeyAsync(): Promise<string>;
  attestKeyAsync(keyId: string, challenge: string): Promise<string>;
  generateAssertionAsync(keyId: string, challenge: string): Promise<string>;
};

let integrity: Integrity | null | undefined;

/** The App Attest module, or null when this device or build cannot attest. */
export function loadIntegrity(): Integrity | null {
  if (integrity !== undefined) return integrity;
  integrity = null;
  if (Platform.OS !== 'ios' || process.env.NODE_ENV === 'test') return null;
  try {
    // Lazy and guarded: an OTA update can reach a binary built before this native module existed,
    // and the package throws at import time when its native side is missing.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('@expo/app-integrity') as Integrity;
    if (mod.isSupported) integrity = mod;
  } catch {
    integrity = null;
  }
  return integrity;
}

/**
 * The exact string verify-checkin asks the assertion to cover: the session
 * nonce, then the sha256 hex of the raw signals JSON as uploaded. Native code
 * hashes its UTF-8 bytes once more into clientDataHash, and the server does the same.
 */
export function buildClientData(nonce: string, signalsSha256: string): string {
  return `${nonce}${signalsSha256}`;
}

export type Sha256Hex = (bytes: Uint8Array) => Promise<string>;

export async function checkinClientData(nonce: string, rawSignals: string, sha256Hex: Sha256Hex): Promise<string> {
  return buildClientData(nonce, await sha256Hex(new TextEncoder().encode(rawSignals)));
}

// Key registration ----------------------------------------------------------

type Stored = { keyId: string | null; registered: boolean; retryAfter?: number };

export type RegisterOutcome = 'ok' | 'rejected' | 'retry';

export type AttestDeps = {
  integrity: Integrity;
  store: { get(key: string): Promise<string | null>; set(key: string, value: string): Promise<void> };
  startSession(): Promise<{ session_id: string; nonce: string }>;
  register(body: { key_id: string; attestation: string; session_id: string }): Promise<RegisterOutcome>;
  now(): number;
};

const HOUR = 3600_000;
const storeKey = (userId: string) => `paume.attest.v1.${userId}`;
const inflight = new Map<string, Promise<string | null>>();

async function read(deps: AttestDeps, userId: string): Promise<Stored> {
  try {
    const raw = await deps.store.get(storeKey(userId));
    return raw ? (JSON.parse(raw) as Stored) : { keyId: null, registered: false };
  } catch {
    return { keyId: null, registered: false };
  }
}

const write = (deps: AttestDeps, userId: string, s: Stored) => deps.store.set(storeKey(userId), JSON.stringify(s));

/**
 * Returns this account's registered key id, registering one first if needed.
 * Never throws; null means "check-in unattested this time". Backs off after
 * failures so a misconfigured server does not make every check-in call Apple.
 */
export function ensureAttestKey(userId: string, deps: AttestDeps): Promise<string | null> {
  const running = inflight.get(userId);
  if (running) return running;
  const p = register(userId, deps)
    .catch(() => null)
    .finally(() => inflight.delete(userId));
  inflight.set(userId, p);
  return p;
}

async function register(userId: string, deps: AttestDeps): Promise<string | null> {
  const s = await read(deps, userId);
  if (s.keyId && s.registered) return s.keyId;
  if (s.retryAfter && deps.now() < s.retryAfter) return null;
  const keyId = s.keyId ?? (await deps.integrity.generateKeyAsync());
  await write(deps, userId, { keyId, registered: false });

  const session = await deps.startSession();
  let attestation: string;
  try {
    attestation = await deps.integrity.attestKeyAsync(keyId, session.nonce);
  } catch {
    // Invalid or already-attested key, or Apple unreachable: start over with a new key later.
    await write(deps, userId, { keyId: null, registered: false, retryAfter: deps.now() + HOUR });
    return null;
  }
  // Apple attests a key once, so a key whose registration did not land is spent: the next try needs a new one.
  await write(deps, userId, { keyId: null, registered: false });
  const outcome = await deps.register({ key_id: keyId, attestation, session_id: session.session_id });
  if (outcome === 'ok') {
    await write(deps, userId, { keyId, registered: true });
    return keyId;
  }
  await write(deps, userId, {
    keyId: null,
    registered: false,
    retryAfter: deps.now() + (outcome === 'rejected' ? 24 : 1) * HOUR,
  });
  return null;
}

/**
 * Signs one check-in. Uses only an already-registered key, so the tap never
 * waits on Apple; the check-in screen registers ahead of time.
 */
export async function assertCheckin(
  userId: string,
  clientData: () => Promise<string>,
  deps: AttestDeps,
): Promise<AppAttestField | null> {
  const s = await read(deps, userId);
  if (!s.keyId || !s.registered) return null;
  try {
    const assertion = await deps.integrity.generateAssertionAsync(s.keyId, await clientData());
    return { key_id: s.keyId, assertion };
  } catch {
    // The key is gone (for example a restore onto another device): register a new one next time.
    await write(deps, userId, { keyId: null, registered: false });
    return null;
  }
}
