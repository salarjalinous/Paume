import { useEffect, useState } from 'react';

import { rememberCourts } from '@/lib/courts/cache';
import { discoverCourts, type DiscoverResult } from '@/lib/courts/discover';
import { getNearbyCourts } from '@/lib/courts/repository';
import type { LatLng } from '@/lib/courts/types';

export function useNearbyCourts(center: LatLng) {
  const [result, setResult] = useState<DiscoverResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { latitude, longitude } = center;

  useEffect(() => {
    let cancelled = false;
    discoverCourts({ latitude, longitude }, getNearbyCourts)
      .then((r) => {
        if (cancelled) return;
        rememberCourts(r.courts);
        setResult(r);
        setError(null);
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      });
    return () => {
      cancelled = true;
    };
  }, [latitude, longitude]);

  return {
    courts: result?.courts ?? [],
    source: result?.source ?? null,
    scope: result?.scope ?? null,
    focus: result?.focus ?? center,
    error,
  };
}
