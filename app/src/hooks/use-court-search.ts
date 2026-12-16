import { useEffect, useState } from 'react';

import { track } from '@/lib/analytics';
import { rememberCourts } from '@/lib/courts/cache';
import { MIN_QUERY_LENGTH, searchCourts } from '@/lib/courts/search';
import type { Court, LatLng } from '@/lib/courts/types';

/** Wait for a pause in typing before asking the server. */
export const SEARCH_DELAY_MS = 250;

/**
 * Server matches for the search box, debounced. Keeps the last results while a new
 * query is in flight and drops answers to queries the player has typed past.
 */
export function useCourtSearch(query: string, near: LatLng | null, search = searchCourts) {
  const [results, setResults] = useState<{ query: string; courts: Court[] }>({ query: '', courts: [] });
  const [failed, setFailed] = useState(false);
  const q = query.trim();
  const lat = near?.latitude ?? null;
  const lng = near?.longitude ?? null;

  useEffect(() => {
    if (q.length < MIN_QUERY_LENGTH) return;
    let live = true;
    const t = setTimeout(() => {
      search(q, lat != null && lng != null ? { latitude: lat, longitude: lng } : null).then(
        (courts) => {
          if (!live) return;
          rememberCourts(courts);
          setResults({ query: q, courts });
          // Only the length of what was typed: a park or neighborhood name is a place.
          if (!courts.length) track('search_no_results', { query_length: q.length });
          setFailed(false);
        },
        () => live && setFailed(true),
      );
    }, SEARCH_DELAY_MS);
    return () => {
      live = false;
      clearTimeout(t);
    };
    // Re-search when the query changes, not on every small map move.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, search]);

  return {
    courts: q.length >= MIN_QUERY_LENGTH ? results.courts : [],
    searching: q.length >= MIN_QUERY_LENGTH && results.query !== q && !failed,
    failed,
  };
}
