import { useCallback, useEffect, useState } from 'react';

import { loadGuideCourts, type GuideCourts } from '@/lib/guides/api';

/** One catalog read serves Home, the guides list and each guide for this long. */
export const GUIDES_FRESH_MS = 15 * 60 * 1000;

let cached: { at: number; promise: Promise<GuideCourts> } | null = null;

/** The catalog rows guides are built from, read at most once per GUIDES_FRESH_MS. */
export function guideCourts(force = false): Promise<GuideCourts> {
  if (!force && cached && Date.now() - cached.at < GUIDES_FRESH_MS) return cached.promise;
  const promise = loadGuideCourts();
  cached = { at: Date.now(), promise };
  // A failed read is not kept, so Try again asks the server again.
  promise.catch(() => {
    if (cached?.promise === promise) cached = null;
  });
  return promise;
}

export function clearGuidesForTests(): void {
  cached = null;
}

export type GuideCourtsState = {
  data: GuideCourts | null;
  error: string | null;
  reload: () => void;
};

/** Catalog rows for the guides; the guides themselves are built on render, so "open now" is always now. */
export function useGuideCourts(): GuideCourtsState {
  const [data, setData] = useState<GuideCourts | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    guideCourts(attempt > 0).then(
      (d) => {
        if (!live) return;
        setData(d);
        setError(null);
      },
      (e: unknown) => live && setError(e instanceof Error ? e.message : String(e)),
    );
    return () => {
      live = false;
    };
  }, [attempt]);
  const reload = useCallback(() => {
    setError(null);
    setAttempt((a) => a + 1);
  }, []);
  return { data, error, reload };
}
