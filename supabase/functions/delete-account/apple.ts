// Sign in with Apple token revocation on account deletion (Apple TN3194 and the Sign in with
// Apple REST API: "Token validation" and "Token revocation"; docs/specs/auth.md, Deletion).
//
// The app signs in with Apple once more when an Apple account taps Delete account and sends the
// fresh authorization code (valid for minutes, single use). Here it is exchanged at
// https://appleid.apple.com/auth/token for a refresh token, which is revoked at
// https://appleid.apple.com/auth/revoke. That ends Paume's authorization on the Apple ID, as if
// the person had removed Paume under Sign in with Apple in their Apple ID settings. Nothing is
// stored: the tokens live only in this request. Codes, tokens and the client secret are never
// logged; only the outcome and Apple's error code (such as invalid_grant) are.
//
// Revocation never blocks a deletion: every failure comes back as an outcome, never a throw.

export const APPLE_TOKEN_URL = 'https://appleid.apple.com/auth/token';
export const APPLE_REVOKE_URL = 'https://appleid.apple.com/auth/revoke';
const APPLE_ISSUER = 'https://appleid.apple.com';
/** Each Apple call gets this long, so a slow Apple cannot hold the deletion. */
export const APPLE_TIMEOUT_MS = 8000;
/** The client secret lives 5 minutes (Apple allows up to six months). */
const SECRET_TTL_S = 300;
/** Apple's authorization codes are short base64url-ish strings; anything long is not one. */
const MAX_CODE_LENGTH = 1024;

export interface AppleConfig {
  /** APPLE_TEAM_ID: the 10-character Team ID. */
  teamId: string;
  /** APPLE_SIGNIN_KEY_ID: the 10-character id of a key with Sign in with Apple enabled. */
  keyId: string;
  /** APPLE_SIGNIN_PRIVATE_KEY: that key's .p8 file (PKCS #8 PEM). */
  privateKeyPem: string;
  /** APPLE_SIGNIN_CLIENT_ID: the app's bundle id, the client_id of native sign-in. */
  clientId: string;
}

export type RevokeOutcome = 'revoked' | 'failed' | 'not_configured' | 'no_code' | 'mismatch';

/** The four secrets, or null when any is missing. A p8 pasted with literal "\n" works too. */
export function appleConfig(env: (k: string) => string | undefined): AppleConfig | null {
  const teamId = env('APPLE_TEAM_ID')?.trim();
  const keyId = env('APPLE_SIGNIN_KEY_ID')?.trim();
  const privateKeyPem = env('APPLE_SIGNIN_PRIVATE_KEY')?.replace(/\\n/g, '\n').trim();
  const clientId = env('APPLE_SIGNIN_CLIENT_ID')?.trim();
  if (!teamId || !keyId || !privateKeyPem || !clientId) return null;
  return { teamId, keyId, privateKeyPem, clientId };
}

/** A string the app sent as the authorization code, or null when it is absent or implausible. */
export function parseAuthorizationCode(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const code = raw.trim();
  return code.length > 0 && code.length <= MAX_CODE_LENGTH && /^[A-Za-z0-9._-]+$/.test(code) ? code : null;
}

const b64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const b64urlJson = (v: unknown) => b64url(new TextEncoder().encode(JSON.stringify(v)));

function pemToDer(pem: string): Uint8Array<ArrayBuffer> {
  const body = pem.replace(/-----(BEGIN|END) PRIVATE KEY-----/g, '').replace(/\s+/g, '');
  const bin = atob(body);
  const der = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) der[i] = bin.charCodeAt(i);
  return der;
}

/**
 * The client_secret: a JWT signed ES256 with the Sign in with Apple key. Header alg and kid;
 * claims iss (Team ID), iat, exp, aud https://appleid.apple.com, sub (the client_id).
 * WebCrypto's ECDSA signature is already the raw r || s form JWS wants.
 */
export async function clientSecret(cfg: AppleConfig, now: Date): Promise<string> {
  const key = await crypto.subtle.importKey(
    'pkcs8',
    pemToDer(cfg.privateKeyPem),
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign'],
  );
  const iat = Math.floor(now.getTime() / 1000);
  const input = `${b64urlJson({ alg: 'ES256', kid: cfg.keyId })}.${
    b64urlJson({ iss: cfg.teamId, iat, exp: iat + SECRET_TTL_S, aud: APPLE_ISSUER, sub: cfg.clientId })
  }`;
  const sig = new Uint8Array(
    await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(input)),
  );
  return `${input}.${b64url(sig)}`;
}

/** The payload of a JWT that came straight from Apple over TLS (not verified again here). */
function jwtPayload(jwt: unknown): Record<string, unknown> | null {
  if (typeof jwt !== 'string') return null;
  const part = jwt.split('.')[1];
  if (!part) return null;
  try {
    return JSON.parse(atob(part.replace(/-/g, '+').replace(/_/g, '/')));
  } catch {
    return null;
  }
}

async function appleError(res: Response): Promise<string> {
  try {
    const body = await res.json();
    return typeof body?.error === 'string' ? body.error.slice(0, 40) : 'unknown';
  } catch {
    return 'unknown';
  }
}

/** `ok` is true only when Apple accepted the key and refused a throwaway one. */
export type AppleSelfCheck = {
  ok: boolean;
  result: 'accepted' | 'not_configured' | 'unreadable_key' | 'refused' | 'inconclusive' | 'unreachable';
  /** What Apple said to the saved key: 'ok', or its error code, such as invalid_client. */
  apple?: string;
};

/**
 * Requests that need a valid client secret and no account. The first revokes a token that never
 * existed. The second is the client credentials grant Apple documents for moving an app between
 * teams; the token it answers with is dropped unread. An authorization code exchange is no use
 * here: Apple refuses a made-up code before it looks at the key (seen live on 2026-12-28).
 */
const SELF_CHECKS: Array<{ url: string; form: Record<string, string> }> = [
  { url: APPLE_REVOKE_URL, form: { token: 'paume-self-check', token_type_hint: 'refresh_token' } },
  { url: APPLE_TOKEN_URL, form: { grant_type: 'client_credentials', scope: 'user.migration' } },
];

/** A throwaway key in .p8 form, which Apple has never seen. */
async function strangerKey(): Promise<string> {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  return btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey))));
}

/**
 * Checks the four secrets with nobody's account. invalid_client means the key, its id, the team or
 * the client id is wrong (Apple TN3107). Each request is first made with a throwaway key: only one
 * that Apple refuses that way can say anything about the saved key.
 */
export async function appleSelfCheck(cfg: AppleConfig | null, now: Date, f: typeof fetch): Promise<AppleSelfCheck> {
  if (!cfg) return { ok: false, result: 'not_configured' };
  let saved: string;
  try {
    saved = await clientSecret(cfg, now);
  } catch {
    return { ok: false, result: 'unreadable_key' };
  }
  try {
    const stranger = await clientSecret({ ...cfg, privateKeyPem: await strangerKey() }, now);
    for (const { url, form } of SELF_CHECKS) {
      const ask = async (secret: string) => {
        const res = await f(url, {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ client_id: cfg.clientId, client_secret: secret, ...form }),
          signal: AbortSignal.timeout(APPLE_TIMEOUT_MS),
        });
        if (!res.ok) return await appleError(res);
        await res.body?.cancel();
        return 'ok';
      };
      if (await ask(stranger) !== 'invalid_client') continue;
      const apple = await ask(saved);
      if (apple === 'ok') return { ok: true, result: 'accepted', apple };
      return { ok: false, result: apple === 'invalid_client' ? 'refused' : 'inconclusive', apple };
    }
    return { ok: false, result: 'inconclusive' };
  } catch {
    return { ok: false, result: 'unreachable' };
  }
}

export interface RevokeInput {
  cfg: AppleConfig | null;
  code: string | null;
  /** The account's Apple user id (its Supabase apple identity), when known. */
  appleSub: string | null;
  now: Date;
  fetch: typeof fetch;
  log?: (msg: string) => void;
}

/**
 * Exchanges the code and revokes the refresh token (or the access token when Apple sends no
 * refresh token). A code for a different Apple ID than the account's, or any code when the
 * account's Apple user id is unknown, is not revoked.
 */
export async function revokeAppleTokens(input: RevokeInput): Promise<RevokeOutcome> {
  const log = input.log ?? ((m: string) => console.warn(m));
  if (!input.cfg) return 'not_configured';
  if (!input.code) return 'no_code';
  try {
    const secret = await clientSecret(input.cfg, input.now);
    const tokenRes = await input.fetch(APPLE_TOKEN_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: input.cfg.clientId,
        client_secret: secret,
        code: input.code,
        grant_type: 'authorization_code',
      }),
      signal: AbortSignal.timeout(APPLE_TIMEOUT_MS),
    });
    if (!tokenRes.ok) {
      log(`apple revoke: token exchange refused (${tokenRes.status} ${await appleError(tokenRes)})`);
      return 'failed';
    }
    const tokens = await tokenRes.json() as { refresh_token?: unknown; access_token?: unknown; id_token?: unknown };
    const [token, hint] = typeof tokens.refresh_token === 'string'
      ? [tokens.refresh_token, 'refresh_token']
      : typeof tokens.access_token === 'string'
      ? [tokens.access_token, 'access_token']
      : [null, null];
    if (!token || !hint) {
      log('apple revoke: no token in the exchange');
      return 'failed';
    }
    // Fail closed: without the account's Apple user id there is nothing to match, so nothing is
    // revoked. Otherwise a code for any Apple ID would be revoked under this account.
    const claims = jwtPayload(tokens.id_token);
    if (!input.appleSub || typeof claims?.sub !== 'string' || claims.sub !== input.appleSub) {
      log('apple revoke: the code belongs to a different Apple ID; not revoked');
      return 'mismatch';
    }
    const revokeRes = await input.fetch(APPLE_REVOKE_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: input.cfg.clientId,
        client_secret: secret,
        token,
        token_type_hint: hint,
      }),
      signal: AbortSignal.timeout(APPLE_TIMEOUT_MS),
    });
    if (!revokeRes.ok) {
      log(`apple revoke: revoke refused (${revokeRes.status} ${await appleError(revokeRes)})`);
      return 'failed';
    }
    return 'revoked';
  } catch (e) {
    // A network error, a timeout or a bad key. The message names no token.
    log(`apple revoke: ${e instanceof Error ? e.name : 'error'}`);
    return 'failed';
  }
}
