import { createHash } from 'node:crypto';

import {
  type AttestDeps,
  assertCheckin,
  buildClientData,
  checkinClientData,
  ensureAttestKey,
  type RegisterOutcome,
} from '@/lib/checkin/attest';

const sha256Hex = async (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

describe('App Attest clientData', () => {
  // verify-checkin builds nonce + sha256hex(raw signals string); see supabase/functions/verify-checkin/handler.ts.
  const rawSignals =
    '{"session_id":"s1","court_id":null,"checked_in_at":"2027-01-14T15:00:00Z","fix":{"lat":40.7208,"lng":-73.9507,"accuracy_m":8,"at":"2027-01-14T14:59:58Z","mocked":false}}';

  it('builds nonce followed by the hex sha256 of the exact signals string', async () => {
    const sha = createHash('sha256').update(rawSignals, 'utf8').digest('hex');
    expect(await checkinClientData('nonce123', rawSignals, sha256Hex)).toBe(`nonce123${sha}`);
    expect(buildClientData('nonce123', sha)).toBe(`nonce123${sha}`);
  });

  it('hashes the signals as UTF-8', async () => {
    const withAccent = rawSignals.replace('null', '"café"');
    const sha = createHash('sha256').update(Buffer.from(withAccent, 'utf8')).digest('hex');
    expect(await checkinClientData('n', withAccent, sha256Hex)).toBe(`n${sha}`);
  });
});

function fakeDeps(outcome: RegisterOutcome = 'ok') {
  const kv = new Map<string, string>();
  const calls: string[] = [];
  let t = 1_000;
  const deps: AttestDeps = {
    integrity: {
      isSupported: true,
      generateKeyAsync: async () => {
        calls.push('generate');
        return `key${calls.filter((c) => c === 'generate').length}`;
      },
      attestKeyAsync: async (keyId, challenge) => {
        calls.push(`attest ${keyId} ${challenge}`);
        return 'ATT';
      },
      generateAssertionAsync: async (keyId, challenge) => {
        calls.push(`assert ${keyId} ${challenge}`);
        return 'ASSERTION';
      },
    },
    store: { get: async (k) => kv.get(k) ?? null, set: async (k, v) => void kv.set(k, v) },
    startSession: async () => ({ session_id: 's1', nonce: 'n1' }),
    register: async (body) => {
      calls.push(`register ${body.key_id} ${body.session_id}`);
      return outcome;
    },
    now: () => t,
  };
  return { deps, calls, kv, advance: (ms: number) => (t += ms) };
}

describe('App Attest key flow', () => {
  it('registers once with the session nonce as the challenge, then signs check-ins', async () => {
    const f = fakeDeps();
    expect(await ensureAttestKey('u1', f.deps)).toBe('key1');
    expect(await ensureAttestKey('u1', f.deps)).toBe('key1');
    expect(f.calls).toEqual(['generate', 'attest key1 n1', 'register key1 s1']);
    const a = await assertCheckin('u1', async () => 'CLIENTDATA', f.deps);
    expect(a).toEqual({ key_id: 'key1', assertion: 'ASSERTION' });
    expect(f.calls.at(-1)).toBe('assert key1 CLIENTDATA');
  });

  it('keeps keys per account', async () => {
    const f = fakeDeps();
    await ensureAttestKey('u1', f.deps);
    expect(await assertCheckin('u2', async () => 'x', f.deps)).toBeNull();
  });

  it('does not sign before the key is registered', async () => {
    const f = fakeDeps('retry');
    expect(await ensureAttestKey('u1', f.deps)).toBeNull();
    expect(await assertCheckin('u1', async () => 'x', f.deps)).toBeNull();
  });

  it('backs off after a server rejection, then starts over with a new key', async () => {
    const f = fakeDeps('rejected');
    expect(await ensureAttestKey('u1', f.deps)).toBeNull();
    expect(await ensureAttestKey('u1', f.deps)).toBeNull();
    expect(f.calls.filter((c) => c === 'generate')).toHaveLength(1);
    f.advance(25 * 3600_000);
    await ensureAttestKey('u1', f.deps);
    expect(f.calls).toContain('attest key2 n1');
  });

  it('a key that can no longer sign is dropped', async () => {
    const f = fakeDeps();
    await ensureAttestKey('u1', f.deps);
    f.deps.integrity.generateAssertionAsync = async () => {
      throw new Error('ERR_APP_INTEGRITY_INVALID_KEY');
    };
    expect(await assertCheckin('u1', async () => 'x', f.deps)).toBeNull();
    expect(JSON.parse(f.kv.get('paume.attest.v1.u1')!)).toEqual({ keyId: null, registered: false });
  });

  it('after a failed registration, retries later with a new key, never the attested one', async () => {
    const f = fakeDeps('retry');
    expect(await ensureAttestKey('u1', f.deps)).toBeNull();
    expect(await ensureAttestKey('u1', f.deps)).toBeNull();
    expect(f.calls.filter((c) => c === 'generate')).toHaveLength(1);
    f.advance(3600_000 + 1);
    await ensureAttestKey('u1', f.deps);
    expect(f.calls.filter((c) => c.startsWith('attest '))).toEqual(['attest key1 n1', 'attest key2 n1']);
  });

  it('drops the attested key when the network fails during registration', async () => {
    const f = fakeDeps();
    f.deps.register = async () => {
      throw new Error('offline');
    };
    await expect(ensureAttestKey('u1', f.deps)).resolves.toBeNull();
    expect(JSON.parse(f.kv.get('paume.attest.v1.u1')!)).toEqual({ keyId: null, registered: false });
  });

  it('never throws when Apple or the network fails', async () => {
    const f = fakeDeps();
    f.deps.startSession = async () => {
      throw new Error('offline');
    };
    await expect(ensureAttestKey('u1', f.deps)).resolves.toBeNull();
  });
});
