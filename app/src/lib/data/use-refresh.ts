import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef } from 'react';
import { AppState } from 'react-native';

import { getSupabase } from '@/lib/supabase';

import { ALL_TOPICS, invalidateAll, refreshIfStale, type Topic } from './refresh';

/**
 * Reloads `topics` when this screen comes back into view (a tab tapped again, a modal
 * closed above it), if they are older than STALE_AFTER_MS. The first focus is the mount,
 * which loads anyway, so it is skipped.
 */
export function useRefreshOnFocus(topics: readonly Topic[]): void {
  const first = useRef(true);
  const key = topics.join(',');
  useFocusEffect(
    useCallback(() => {
      if (first.current) {
        first.current = false;
        return;
      }
      refreshIfStale(key.split(',') as Topic[]);
    }, [key]),
  );
}

/** Mounted once at the root: reloads stale data when the app comes back to the foreground. */
export function useRefreshOnForeground(): void {
  useEffect(() => {
    let last = AppState.currentState;
    const sub = AppState.addEventListener('change', (next) => {
      if (next === 'active' && last !== 'active') refreshIfStale(ALL_TOPICS);
      last = next;
    });
    return () => sub.remove();
  }, []);
}


/**
 * Mounted once at the root: when the signed-in account changes (sign-in, sign-out, an
 * expired session), every screen reloads, so nothing from the last account stays on screen.
 */
export function useRefreshOnAccountChange(): void {
  useEffect(() => {
    const supabase = getSupabase();
    if (!supabase) return;
    let userId: string | null | undefined;
    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
      const next = session?.user.id ?? null;
      if (userId !== undefined && next !== userId) invalidateAll();
      userId = next;
    });
    return () => data.subscription.unsubscribe();
  }, []);
}
