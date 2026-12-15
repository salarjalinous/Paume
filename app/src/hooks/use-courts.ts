import { useEffect, useState, useSyncExternalStore } from 'react';

import { courtCacheVersion, ensureCourts, findCourt, isKnownAbsent, subscribeCourts } from '@/lib/courts/cache';
import type { Court } from '@/lib/courts/types';

export type CourtsLookup = {
  /** The court if it is loaded and public, else null. */
  get: (id: string) => Court | null;
  /** True while some requested court is still being fetched. */
  loading: boolean;
  /** True when the last fetch failed (offline, server error), so a missing court may still exist. */
  failed: boolean;
};

/**
 * Courts by id for screens that list courts the map may not have loaded (Ranked,
 * Stadium, the ranking modal, a deep-linked court page). Returns cached courts at once,
 * fetches the rest, and re-renders when they arrive. Only public courts ever come back.
 */
export function useCourts(ids: readonly (string | null | undefined)[]): CourtsLookup {
  useSyncExternalStore(subscribeCourts, courtCacheVersion, courtCacheVersion);
  const wanted = [...new Set(ids.filter((id): id is string => !!id))].sort();
  const missing = wanted.filter((id) => !findCourt(id) && !isKnownAbsent(id));
  const missingKey = missing.join(',');
  const [settled, setSettled] = useState<{ key: string; failed: boolean } | null>(null);

  useEffect(() => {
    if (!missingKey) return;
    let live = true;
    ensureCourts(missingKey.split(',')).then(
      () => live && setSettled({ key: missingKey, failed: false }),
      () => live && setSettled({ key: missingKey, failed: true }),
    );
    return () => {
      live = false;
    };
  }, [missingKey]);

  const done = settled?.key === missingKey;
  return {
    get: findCourt,
    loading: missing.length > 0 && !done,
    failed: missing.length > 0 && done && settled.failed,
  };
}

/** One court by id: `{ court, loading, failed }`. */
export function useCourt(id: string | null | undefined): { court: Court | null; loading: boolean; failed: boolean } {
  const { get, loading, failed } = useCourts([id]);
  return { court: id ? get(id) : null, loading, failed };
}
