// register-attest: registers a device's App Attest key for the signed-in user (task C6).
//
// The app opens a check-in session (checkin-session) and uses its one-time
// nonce as the attestation challenge, so no new table is needed. This function
// consumes that session, verifies Apple's attestation, and stores the key's
// public key in device_attest_keys (service role only). All I/O goes through
// `RegisterDeps`, so the flow is tested without a network.

import { type AttestationOptions, type AttestationResult, AttestError, b64ToBytes } from '../_shared/app-attest.ts';
import type { AttestConfig } from '../_shared/attest-config.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_BODY = 32 * 1024;

export interface RegisterDeps {
  config: AttestConfig;
  userFromRequest(req: Request): Promise<{ id: string } | null>;
  sessionNonce(sessionId: string, userId: string): Promise<string | null>;
  /** consume_checkin_session: 'ok', 'missing', 'expired' or 'used'. */
  consumeSession(sessionId: string, userId: string): Promise<string>;
  verify(
    attestation: Uint8Array,
    challenge: string,
    keyId: string,
    opts: AttestationOptions,
  ): Promise<AttestationResult>;
  /** Inserts the key if new. Never overwrites an existing row (that would reset its counter). Returns the owner. */
  saveKey(row: { key_id: string; user_id: string; public_key: string }): Promise<{ user_id: string }>;
}

const json = (status: number, body: unknown) => Response.json(body, { status });

export async function handleRegister(req: Request, deps: RegisterDeps): Promise<Response> {
  if (req.method !== 'POST') return new Response(null, { status: 405 });
  const user = await deps.userFromRequest(req);
  if (!user) return json(401, { error: 'unauthorized' });
  // Fail closed: without the Team ID no attestation can be checked.
  if (!deps.config.teamId) {
    console.error('register-attest: APPLE_TEAM_ID function secret is missing or malformed');
    return json(500, { error: 'app_attest_not_configured' });
  }

  if (Number(req.headers.get('content-length') ?? '0') > MAX_BODY) return json(413, { error: 'too large' });
  let body: { key_id?: unknown; attestation?: unknown; session_id?: unknown };
  try {
    const text = await req.text();
    if (text.length > MAX_BODY) return json(413, { error: 'too large' });
    body = JSON.parse(text);
  } catch {
    return json(400, { error: 'expected json' });
  }
  const { key_id: keyId, attestation, session_id: sessionId } = body ?? {};
  if (typeof keyId !== 'string' || keyId.length === 0 || keyId.length > 64) {
    return json(400, { error: 'key_id invalid' });
  }
  if (typeof attestation !== 'string' || attestation.length === 0 || attestation.length > 24_000) {
    return json(400, { error: 'attestation invalid' });
  }
  if (typeof sessionId !== 'string' || !UUID.test(sessionId)) return json(400, { error: 'session_id invalid' });

  // The challenge is the session nonce. Consume it first, so each challenge gets one try.
  const nonce = await deps.sessionNonce(sessionId, user.id);
  const state = await deps.consumeSession(sessionId, user.id);
  if (!nonce || state !== 'ok') return json(409, { error: `session_${nonce ? state : 'missing'}` });

  let result: AttestationResult;
  try {
    result = await deps.verify(b64ToBytes(attestation), nonce, keyId, {
      teamId: deps.config.teamId,
      bundleId: deps.config.bundleId,
      allowDevelopment: deps.config.allowDevelopment,
    });
  } catch (e) {
    if (e instanceof AttestError) {
      console.warn(`register-attest: attestation rejected (${e.code})`);
      return json(400, { error: 'attestation_rejected', code: e.code });
    }
    throw e;
  }

  const owner = await deps.saveKey({ key_id: keyId, user_id: user.id, public_key: result.publicKey });
  // A key belongs to one account. Only the device holding it could attest it, so this is rare (shared device).
  if (owner.user_id !== user.id) return json(409, { error: 'key_registered_to_another_account' });
  return json(200, { key_id: keyId, environment: result.environment });
}
