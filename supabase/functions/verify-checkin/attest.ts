// App Attest assertion check for verify-checkin (task K6). Storage is injected
// so the decision table is unit tested; index.ts wires it to device_attest_keys.

import { appIdHash, AttestError, b64ToBytes, verifyAssertion } from '../_shared/app-attest.ts';
import type { AttestConfig } from '../_shared/attest-config.ts';
import type { AttestState } from '../_shared/score.ts';

export interface AttestKeyStore {
  /** The key registered to this user, or null. Never returns another user's key. */
  find(keyId: string, userId: string): Promise<{ public_key: string; counter: number } | null>;
  /** Compare-and-set: stores `counter` only if the stored value is still lower. False when another request won. */
  advance(keyId: string, userId: string, counter: number): Promise<boolean>;
}

export function makeVerifyAttest(config: AttestConfig, store: AttestKeyStore, log: (msg: string) => void = () => {}) {
  return async (
    input: { userId: string; keyId: string; assertion: string; clientData: string },
  ): Promise<AttestState> => {
    // Without a Team ID nothing can be verified: score as unavailable (pending at best), never valid.
    if (!config.teamId) {
      log('app attest: APPLE_TEAM_ID is not set');
      return 'unavailable';
    }
    let key: { public_key: string; counter: number } | null;
    try {
      key = await store.find(input.keyId, input.userId);
    } catch (e) {
      // The check-in session is already consumed, so a 500 would cost the user this check-in. Pending instead.
      log(`app attest: key lookup failed (${e instanceof Error ? e.message : e})`);
      return 'unavailable';
    }
    if (!key) return 'unavailable';
    let counter: number;
    try {
      ({ counter } = await verifyAssertion(
        b64ToBytes(input.assertion),
        input.clientData,
        key.public_key,
        Number(key.counter),
        await appIdHash(config.teamId, config.bundleId),
      ));
    } catch (e) {
      if (e instanceof AttestError) {
        log(`app attest: assertion rejected (${e.code})`);
        return 'invalid';
      }
      // An unexpected error is our bug, not proof of tampering: pending at best, never valid.
      log(`app attest: verifier error (${e instanceof Error ? e.message : e})`);
      return 'unavailable';
    }
    try {
      // Losing the compare-and-set means the same counter was used twice: a replay.
      return (await store.advance(input.keyId, input.userId, counter)) ? 'valid' : 'invalid';
    } catch (e) {
      log(`app attest: counter update failed (${e instanceof Error ? e.message : e})`);
      return 'unavailable';
    }
  };
}
