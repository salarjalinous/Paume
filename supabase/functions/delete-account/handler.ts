// delete-account: in-app account deletion (App Store 5.1.1(v)).
// Removes the user's files in court-photos, then the auth user. Database rows cascade:
// profile, check-ins, precise locations, points, sessions, attest keys, follows, blocks,
// muted courts, photo rows. Court status review items keep their evidence with the
// check-in link cleared.
//
// Evidence hold (docs/specs/photos.md section 9 item 7 and section 17, S2): a photo that
// is held, has an open report, has an open review item, or was removed by moderation is
// kept. The database moves its row into photo_evidence when the cascade deletes it, and
// this function never removes its two original files. account_evidence_paths(user_id)
// names them before and after the user is deleted. Friends copies and every other file
// go. Gallery copies are queued by the database when their rows cascade and removed by
// photo-sweeper.
//
// Legal holds and the queue (docs/specs/social-safety.md, Holds, minors and deletion): every
// request is first recorded with account_deletion_begin, which answers 'held' while a legal hold
// runs. A held account is not deleted: the caller gets 409 and HELD_MESSAGE, and the queued
// request finishes after the hold. pg_cron also calls this function every 10 minutes with the
// x-cron-secret header (request_account_deletions); then it deletes the accounts
// account_deletions_due names: requests a hold delayed, runs that failed halfway, and accounts
// whose owner said they are under 13. Deployed with --no-verify-jwt: this handler checks the
// caller itself, a signed-in account (its own deletion only) or the cron secret.
//
// Sign in with Apple (apple.ts, Apple TN3194): for an account with an Apple identity, the app
// signs in with Apple again and sends the fresh authorization code as apple_authorization_code.
// The code is exchanged and the token revoked before the account is deleted, also when a hold
// delays the deletion (the code expires in minutes, so it cannot wait). Revocation never blocks
// a deletion: a missing secret, a missing code or an Apple error is counted in ops_counts
// (apple_revoke_<outcome>) and the deletion goes on. The answer says apple_revoked: false, so the
// app can tell the person how to remove Paume in their Apple ID settings. Queued deletions run
// by pg_cron have no code and skip revocation. An operator with the cron secret can check the
// Apple key with the body {"check":"apple"}; that deletes nothing (docs/setup.md).

import type { AppleSelfCheck, RevokeOutcome } from './apple.ts';
import { parseAuthorizationCode } from './apple.ts';

/** The Vault secret is 32+ characters; anything shorter is refused before a database call. */
const MIN_SECRET_LENGTH = 32;

/** The caller; `apple` when the account has a Sign in with Apple identity (its Apple user id). */
export interface Caller {
  id: string;
  apple?: { sub: string | null } | null;
}

export interface DeleteDeps {
  userFromRequest(req: Request): Promise<Caller | null>;
  /** Exchanges the code and revokes Apple's token; never throws on Apple's errors (apple.ts). */
  revokeApple(code: string | null, appleSub: string | null): Promise<RevokeOutcome>;
  /** Asks Apple whether the key works (body {"check":"apple"}); touches no account. */
  appleSelfCheck(): Promise<AppleSelfCheck>;
  /** Adds one to a daily ops counter (bump_ops_count). */
  count(name: string): Promise<void>;
  /** Records the request; 'held' while a legal hold runs (account_deletion_begin). */
  begin(userId: string): Promise<'ok' | 'held' | 'gone'>;
  /** Whether an x-cron-secret header matches the Vault secret (cron_secret_ok). */
  cronSecretOk(secret: string): Promise<boolean>;
  /** Queued accounts to delete now, claimed for 10 minutes (account_deletions_due). */
  due(limit: number): Promise<string[]>;
  // court-photos names to keep for this user (account_evidence_paths).
  evidencePaths(userId: string): Promise<string[]>;
  // One page of the user's folder, as full names (`<user_id>/<file>`).
  listPhotos(userId: string, offset: number, limit: number): Promise<string[]>;
  removePhotos(paths: string[]): Promise<void>;
  deleteUser(userId: string): Promise<void>;
}

// Storage list() returns at most this many names per call; remove() takes as many.
export const PAGE = 1000;
// Accounts one cron run deletes at most.
export const QUEUE_BATCH = 20;
// The request body holds at most an authorization code.
const MAX_BODY_BYTES = 4096;

/** What the app shows when a hold stops a deletion. Plain, and true: the request is kept. */
export const HELD_MESSAGE =
  'This account is on hold, so it cannot be deleted yet. We saved your request, and the account will be deleted when the hold ends.';

export async function handleDelete(req: Request, deps: DeleteDeps): Promise<Response> {
  if (req.method !== 'POST') return new Response(null, { status: 405 });

  const secret = req.headers.get('x-cron-secret');
  if (secret) {
    // Too short to be the Vault secret (32+ characters): refuse before any database call.
    if (secret.length < MIN_SECRET_LENGTH) return Response.json({ error: 'unauthorized' }, { status: 401 });
    if (!(await deps.cronSecretOk(secret))) return Response.json({ error: 'unauthorized' }, { status: 401 });
    const body = await req.json().catch(() => null) as { check?: unknown } | null;
    if (body?.check === 'apple') return Response.json(await deps.appleSelfCheck());
    let deleted = 0;
    let failed = 0;
    for (const id of await deps.due(QUEUE_BATCH)) {
      try {
        await deleteAccount(id, deps);
        deleted++;
      } catch (e) {
        // The row stays queued and is tried again after 10 minutes.
        failed++;
        console.error('delete-account queue: one account failed', e instanceof Error ? e.message : e);
      }
    }
    return Response.json({ deleted, failed });
  }

  const user = await deps.userFromRequest(req);
  if (!user) return Response.json({ error: 'unauthorized' }, { status: 401 });
  const code = await authorizationCode(req);
  const held = (await deps.begin(user.id)) === 'held';
  const apple = user.apple ? { apple_revoked: await revokeApple(user.apple.sub, code, deps) } : {};
  if (held) {
    return Response.json({ error: 'held', message: HELD_MESSAGE, ...apple }, { status: 409 });
  }
  await deleteAccount(user.id, deps);
  return Response.json({ deleted: true, ...apple });
}

/**
 * apple_authorization_code from a JSON body, or null (older apps send no body). Reads at most
 * MAX_BODY_BYTES: a larger body (by content-length or as streamed) is dropped unread.
 */
async function authorizationCode(req: Request): Promise<string | null> {
  try {
    const declared = Number(req.headers.get('content-length') ?? '0');
    if (!Number.isFinite(declared) || declared > MAX_BODY_BYTES || !req.body) return null;
    const reader = req.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BODY_BYTES) {
        await reader.cancel().catch(() => undefined);
        return null;
      }
      chunks.push(value);
    }
    const bytes = new Uint8Array(size);
    let at = 0;
    for (const c of chunks) {
      bytes.set(c, at);
      at += c.byteLength;
    }
    const text = new TextDecoder().decode(bytes);
    if (!text) return null;
    return parseAuthorizationCode(JSON.parse(text)?.apple_authorization_code);
  } catch {
    return null;
  }
}

/** True when Apple confirmed the revocation. Never throws: deletion goes on whatever happens. */
async function revokeApple(sub: string | null, code: string | null, deps: DeleteDeps): Promise<boolean> {
  let outcome: RevokeOutcome;
  try {
    outcome = await deps.revokeApple(code, sub);
  } catch {
    outcome = 'failed';
  }
  if (outcome !== 'revoked') console.warn(`delete-account: Sign in with Apple not revoked (${outcome})`);
  try {
    await deps.count(`apple_revoke_${outcome}`);
  } catch {
    // A counter is never worth a failed deletion.
  }
  return outcome === 'revoked';
}

async function deleteAccount(userId: string, deps: DeleteDeps): Promise<void> {
  const user = { id: userId };
  const sweep = async () => {
    // Ask first: if this fails, nothing is removed.
    const keep = new Set(await deps.evidencePaths(user.id));
    // List every page before removing anything, so removals cannot shift the offsets.
    const all: string[] = [];
    for (let offset = 0;; offset += PAGE) {
      const page = await deps.listPhotos(user.id, offset, PAGE);
      all.push(...page);
      if (page.length < PAGE) break;
    }
    if (all.some((p) => !p.startsWith(`${user.id}/`))) {
      throw new Error('refusing to delete outside the user folder');
    }
    const doomed = all.filter((p) => !keep.has(p));
    for (let i = 0; i < doomed.length; i += PAGE) {
      await deps.removePhotos(doomed.slice(i, i + PAGE));
    }
  };
  // Files first, then the user, then once more for a file that landed meanwhile.
  await sweep();
  await deps.deleteUser(user.id);
  await sweep();
}
