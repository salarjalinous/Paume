import AsyncStorage from '@react-native-async-storage/async-storage';
import { useCallback, useEffect, useState } from 'react';

import { invalidate, invalidateAll, useTopicVersion } from '@/lib/data/refresh';
import { forgetThisDevice } from '@/lib/notifications/api';
import { clearRanking } from '@/lib/ranking/store';
import { track } from '@/lib/analytics';
import { getSupabase } from '@/lib/supabase';

import { appleCodeForDeletion, hasAppleIdentity } from './apple';
import { useSession } from './session';
import { normalizeUsername } from './username';

export type Profile = { id: string; username: string | null; memberSince: string };

// The last profile loaded, so the app still knows who is signed in without a
// connection (the check-in stamp needs the username). Public fields only.
const CACHE_KEY = 'paume.profile.v1';

async function cachedProfile(userId: string): Promise<Profile | null> {
  try {
    const raw = await AsyncStorage.getItem(CACHE_KEY);
    const p = raw ? (JSON.parse(raw) as Profile) : null;
    return p && p.id === userId ? p : null;
  } catch {
    return null;
  }
}

/** Loads the signed-in user's profile; on a network error, falls back to the cached copy for the same user. */
export async function loadProfile(userId: string): Promise<Profile | null> {
  const { data, error } = await getSupabase()!
    .from('profiles')
    .select('id, username, created_at')
    .eq('id', userId)
    .maybeSingle();
  if (error) return cachedProfile(userId);
  const p = data ? { id: data.id, username: data.username, memberSince: data.created_at } : null;
  await (p ? AsyncStorage.setItem(CACHE_KEY, JSON.stringify(p)) : AsyncStorage.removeItem(CACHE_KEY)).catch(
    () => undefined,
  );
  return p;
}

/** The signed-in user's own profile. `undefined` while loading, null when signed out. */
export function useProfile(): { profile: Profile | null | undefined; reload(): void } {
  const session = useSession();
  const userId = session?.user.id ?? null;
  const version = useTopicVersion('profile');
  const [loaded, setLoaded] = useState<{ userId: string; profile: Profile | null } | null>(null);
  useEffect(() => {
    if (!userId) return;
    let alive = true;
    loadProfile(userId).then(
      (profile) => alive && setLoaded({ userId, profile }),
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, [userId, version]);
  const reload = useCallback(() => invalidate('profile'), []);
  if (session === undefined) return { profile: undefined, reload };
  // Gated on the session: signed out is null at once, and one account's profile never shows for another.
  if (!userId) return { profile: null, reload };
  return { profile: loaded?.userId === userId ? loaded.profile : undefined, reload };
}

export async function usernameAvailable(name: string): Promise<boolean> {
  const { data, error } = await getSupabase()!.rpc('username_available', { p_username: normalizeUsername(name) });
  if (error) throw new Error(error.message);
  return data === true;
}

export async function saveUsername(userId: string, name: string): Promise<'ok' | 'taken'> {
  const { error } = await getSupabase()!
    .from('profiles')
    .update({ username: normalizeUsername(name) })
    .eq('id', userId);
  if (!error) {
    // Stadium's title, Settings and the check-in stamp all read the username.
    invalidate('profile');
    return 'ok';
  }
  if (error.code === '23505' || error.code === '23514') return 'taken';
  throw new Error(error.message);
}

/** Removes what the account keeps on this phone (cached profile, ranked list), so the next person starts clean. */
async function clearLocalAccountData(): Promise<void> {
  await Promise.all([AsyncStorage.removeItem(CACHE_KEY).catch(() => undefined), clearRanking()]);
}

/** Signs out and clears this phone's copy of the account. */
export async function signOut(): Promise<void> {
  // While still signed in, so this phone stops getting the account's notifications.
  await forgetThisDevice();
  await clearLocalAccountData();
  await getSupabase()?.auth.signOut();
  // Mounted tabs drop what they showed for this account.
  invalidateAll();
}

/**
 * A legal hold stopped the deletion. The request is saved on the server and finishes when the
 * hold ends; `message` is the server's plain explanation, shown as it is.
 */
export class AccountDeletionHeld extends Error {}

/** The JSON body of a failed Edge Function call (FunctionsHttpError keeps the Response as `context`). */
async function errorBody(error: unknown): Promise<{ error?: string; message?: string } | null> {
  const context = (error as { context?: { json?: () => Promise<unknown> } } | null)?.context;
  if (!context || typeof context.json !== 'function') return null;
  try {
    return (await context.json()) as { error?: string; message?: string };
  } catch {
    return null;
  }
}

/** What a finished deletion reports: whether Sign in with Apple was revoked (null: not an Apple account). */
export type DeletionResult = { appleRevoked: boolean | null };

/** What the app says when Paume could not leave the person's Apple ID by itself (Apple TN3194). */
export const APPLE_MANUAL_REVOKE =
  'To also remove Paume from your Apple Account, open Settings on your iPhone, tap your name, tap Sign in with Apple, choose Paume, then tap Delete.';

/**
 * Deletes the account and everything tied to it (docs/privacy/data-map.md, Deletion), then signs
 * out (which clears this phone's copy). Throws AccountDeletionHeld, without signing out, when a
 * legal hold stops it. With `revokeApple`, an Apple account signs in with Apple once more and
 * sends the fresh authorization code, so the server can revoke Paume's Apple tokens; canceling
 * that sheet still deletes the account.
 */
export async function deleteAccount(options: { revokeApple?: boolean } = {}): Promise<DeletionResult> {
  const user = (await getSupabase()!.auth.getSession()).data.session?.user ?? null;
  const apple = hasAppleIdentity(user);
  const code = apple && options.revokeApple ? await appleCodeForDeletion() : null;
  const { data, error } = await getSupabase()!.functions.invoke('delete-account', {
    method: 'POST',
    ...(code ? { body: { apple_authorization_code: code } } : {}),
  });
  if (error) {
    const body = await errorBody(error);
    if (body?.error === 'held') {
      throw new AccountDeletionHeld(
        body.message ?? 'This account is on hold, so it cannot be deleted yet. We saved your request.',
      );
    }
    throw new Error(error.message);
  }
  // From the anonymous install id, like every event; no account id goes to PostHog.
  track('account_deleted', {});
  await signOut();
  const revoked = (data as { apple_revoked?: unknown } | null)?.apple_revoked;
  return { appleRevoked: apple ? revoked === true : null };
}
