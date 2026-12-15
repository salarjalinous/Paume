import { useEffect, useState } from 'react';

import { loadGooglePlace, type GooglePlace } from '@/lib/google/places';

/**
 * Live Google content for a court page, fetched once per page view when `wanted`, kept
 * only in memory for that view (Google's terms forbid caching it).
 */
export function useGooglePlace(courtId: string | null, wanted: boolean, load = loadGooglePlace) {
  const [state, setState] = useState<{ id: string; place: GooglePlace | null } | null>(null);
  useEffect(() => {
    if (!courtId || !wanted) return;
    let live = true;
    load(courtId).then(
      (place) => live && setState({ id: courtId, place }),
      () => live && setState({ id: courtId, place: null }),
    );
    return () => {
      live = false;
    };
  }, [courtId, wanted, load]);
  const done = state?.id === courtId;
  return { place: done ? state.place : null, loading: !!courtId && wanted && !done };
}
