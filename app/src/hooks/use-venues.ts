import { useEffect, useState } from 'react';

import { knownVenues, loadVenues } from '@/lib/venues/api';
import type { VenueIndex } from '@/lib/venues/venues';

/**
 * The venues of the given courts (docs/specs/courts-catalog.md section 5). Returns what is
 * already remembered at once, then loads the rest. A failed load leaves courts as their
 * own entries, which is how the app behaved before venues.
 */
export function useVenues(courtIds: readonly string[]): VenueIndex {
  const key = [...new Set(courtIds)].sort().join(',');
  const [state, setState] = useState<{ key: string; index: VenueIndex } | null>(null);
  useEffect(() => {
    if (!key) return;
    let live = true;
    loadVenues(key.split(','))
      .then((index) => live && setState({ key, index }))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [key]);
  return state?.key === key ? state.index : knownVenues(key ? key.split(',') : []);
}
