import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';

import { courtCacheSnapshot, ensureCourts, subscribeCourts } from '@/lib/courts/cache';
import type { Court } from '@/lib/courts/types';

export type CourtsLookup = {
  /** The court if it is loaded and public, else null. */
  get: (id: string) => Court | null;
  /** True while some requested court is still being fetched. */
  loading: boolean;
  /** True when the last fetch failed (offline, server error), so a missing court may still exist. */
  failed: boolean;
  /** Asks the server again for the courts that failed to load. */
  retry: () => void;
};

/**
 * Courts by id for screens that list courts the map may not have loaded (Ranked,
 * Stadium, the ranking modal, a deep-linked court page). Returns cached courts at once,
 * fetches the rest by id (`courts_by_id`), and re-renders when they arrive. Only public
 * courts ever come back.
 *
 * Every read goes through the cache snapshot that useSyncExternalStore returns. The React
 * Compiler memoizes on what a value is computed from, so a lookup that read the module
 * cache directly stayed null after the fetch landed (the "not in the public catalog" dead end).
 */
export function useCourts(ids: readonly (string | null | undefined)[]): CourtsLookup {
  const cache = useSyncExternalStore(subscribeCourts, courtCacheSnapshot, courtCacheSnapshot);
  const wanted = [...new Set(ids.filter((id): id is string => !!id))].sort();
  const missing = wanted.filter((id) => !cache.find(id) && !cache.isAbsent(id));
  const missingKey = missing.join(',');
  const [attempt, setAttempt] = useState(0);
  const [settled, setSettled] = useState<{ key: string; failed: boolean } | null>(null);
  const requestKey = `${attempt}:${missingKey}`;

  useEffect(() => {
    if (!missingKey) return;
    let live = true;
    ensureCourts(missingKey.split(',')).then(
      () => live && setSettled({ key: requestKey, failed: false }),
      () => live && setSettled({ key: requestKey, failed: true }),
    );
    return () => {
      live = false;
    };
  }, [missingKey, requestKey]);

  const done = settled?.key === requestKey;
  return {
    get: cache.find,
    loading: missing.length > 0 && !done,
    failed: missing.length > 0 && done && settled.failed,
    retry: useCallback(() => setAttempt((a) => a + 1), []),
  };
}

/** One court by id: `{ court, loading, failed, retry }`. */
export function useCourt(id: string | null | undefined): {
  court: Court | null;
  loading: boolean;
  failed: boolean;
  retry: () => void;
} {
  const { get, loading, failed, retry } = useCourts([id]);
  return { court: id ? get(id) : null, loading, failed, retry };
}
