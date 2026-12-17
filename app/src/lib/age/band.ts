import { useEffect, useSyncExternalStore } from 'react';

import { useSession } from '@/lib/auth/session';
import type { AgeBand } from '@/lib/social/api';
import { getSupabase } from '@/lib/supabase';

/**
 * The signed-in account's age band, read once from the profile and shared by every screen
 * (founder decision 2026-12-17: 13+ app, 18+ for Friends, hits and tips; docs/specs/auth.md, Age).
 * The server enforces every rule on its own (social_eligible, notification_wanted); the app uses
 * this to hide what a teen cannot use and to keep analytics off for teens and for an account
 * whose age is not answered yet.
 *
 * - `signed_out`: no account on this phone.
 * - `loading`: signed in, the band not read yet (or the read failed offline).
 * - `pending`: signed in, the age not answered yet.
 * - `minor`: 13 to 17, or under 13 (an account on its way out).
 * - `adult`: 18 or over.
 */
export type AgeStatus = 'signed_out' | 'loading' | 'pending' | 'minor' | 'adult';

type Entry = { userId: string; band: AgeBand | null };

let entry: Entry | null = null;
const inflight = new Map<string, Promise<AgeBand | null | undefined>>();
const listeners = new Set<() => void>();

function emit() {
  for (const l of listeners) l();
}

export function isMinorBand(band: AgeBand | null | undefined): boolean {
  return band === '13_17' || band === 'under_13';
}

export function ageStatusFor(signedIn: boolean | undefined, band: AgeBand | null | undefined): AgeStatus {
  if (signedIn === undefined) return 'loading';
  if (!signedIn) return 'signed_out';
  if (band === undefined) return 'loading';
  if (band === null) return 'pending';
  return isMinorBand(band) ? 'minor' : 'adult';
}

/**
 * The account's band from its profile: null when not answered, undefined when it could not be
 * read (no backend, no profile row, offline). Shared: one read per account, however many ask.
 */
export function loadAgeBand(userId: string, opts: { force?: boolean } = {}): Promise<AgeBand | null | undefined> {
  if (!opts.force && entry?.userId === userId) return Promise.resolve(entry.band);
  const running = inflight.get(userId);
  if (running) return running;
  const p = (async () => {
    try {
      const supabase = getSupabase();
      if (!supabase) return undefined;
      const { data, error } = await supabase.from('profiles').select('age_band').eq('id', userId).maybeSingle();
      if (error || !data) return undefined;
      const band = ((data as { age_band?: AgeBand | null }).age_band ?? null) as AgeBand | null;
      entry = { userId, band };
      emit();
      return band;
    } catch {
      return undefined;
    } finally {
      inflight.delete(userId);
    }
  })();
  inflight.set(userId, p);
  return p;
}

/** After set_age_band: every screen sees the new band at once. */
export function noteAgeBand(userId: string, band: AgeBand | null): void {
  entry = { userId, band };
  emit();
}

/** The band this phone knows for `userId`: undefined when not read yet. */
export function knownAgeBand(userId: string): AgeBand | null | undefined {
  return entry?.userId === userId ? entry.band : undefined;
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

const snapshot = () => entry;

/** The signed-in account's age status, loaded on first use. */
export function useAgeStatus(): AgeStatus {
  const session = useSession();
  const current = useSyncExternalStore(subscribe, snapshot, snapshot);
  const userId = session?.user.id;
  useEffect(() => {
    if (userId && current?.userId !== userId) loadAgeBand(userId);
  }, [userId, current]);
  const band = userId && current?.userId === userId ? current.band : undefined;
  return ageStatusFor(session === undefined ? undefined : !!session, band);
}

/** True only for an account known to be under 18. Signed out, loading and unanswered read false. */
export function useIsMinor(): boolean {
  return useAgeStatus() === 'minor';
}

/** For tests: forget the cached band. */
export function resetAgeBandForTests(): void {
  entry = null;
  inflight.clear();
  emit();
}
