import AsyncStorage from '@react-native-async-storage/async-storage';
import { useCallback, useEffect, useState } from 'react';

import { clearRanking } from '@/lib/ranking/store';
import { getSupabase } from '@/lib/supabase';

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
  const [profile, setProfile] = useState<Profile | null | undefined>(undefined);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (session === undefined) return;
    let alive = true;
    const load = async (): Promise<Profile | null> => (session ? loadProfile(session.user.id) : null);
    load().then((p) => alive && setProfile(p));
    return () => {
      alive = false;
    };
  }, [session, tick]);
  return { profile, reload: useCallback(() => setTick((t) => t + 1), []) };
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
  if (!error) return 'ok';
  if (error.code === '23505' || error.code === '23514') return 'taken';
  throw new Error(error.message);
}

/** Removes what the account keeps on this phone (cached profile, ranked list), so the next person starts clean. */
async function clearLocalAccountData(): Promise<void> {
  await Promise.all([AsyncStorage.removeItem(CACHE_KEY).catch(() => undefined), clearRanking()]);
}

/** Signs out and clears this phone's copy of the account. */
export async function signOut(): Promise<void> {
  await clearLocalAccountData();
  await getSupabase()?.auth.signOut();
}

/** Deletes the account, check-ins, points, and photos, then signs out (which clears this phone's copy). */
export async function deleteAccount(): Promise<void> {
  const { error } = await getSupabase()!.functions.invoke('delete-account', { method: 'POST' });
  if (error) throw new Error(error.message);
  await signOut();
}
