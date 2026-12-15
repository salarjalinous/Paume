import { applyCourtFilters, matchesQuery, normalizeText } from '@/lib/courts/filters';
import { rowToCourt, type NearbyCourtRow } from '@/lib/courts/repository';
import { SAMPLE_COURTS } from '@/lib/courts/sample-courts';
import { isVisibleCourt, type Court, type LatLng } from '@/lib/courts/types';
import { coarsen } from '@/lib/geo/distance';
import { getSupabase } from '@/lib/supabase';

/** The search box asks the server from this many characters on. */
export const MIN_QUERY_LENGTH = 2;
/** Suggestions shown under the search box. */
export const MAX_SUGGESTIONS = 8;

/**
 * Finds public courts by name, borough or address across the whole catalog through
 * `search_courts` (supabase/migrations/20261219000000_search_courts.sql), so a court the
 * map has not loaded still turns up. `near` (the map center) only orders results and is
 * coarsened before it is sent. Falls back to the sample catalog without a backend.
 */
export async function searchCourts(query: string, near: LatLng | null): Promise<Court[]> {
  const q = query.trim();
  if (q.length < MIN_QUERY_LENGTH) return [];
  const supabase = getSupabase();
  if (!supabase) return SAMPLE_COURTS.filter((c) => isVisibleCourt(c) && matchesQuery(c, q));
  const at = near ? coarsen(near) : null;
  const { data, error } = await supabase.rpc('search_courts', {
    p_query: q.slice(0, 60),
    lat: at?.latitude ?? null,
    lng: at?.longitude ?? null,
  });
  if (error) throw new Error(`search_courts failed: ${error.message}`);
  // Defense in depth: the database already filters, but never render a private court.
  return ((data ?? []) as NearbyCourtRow[])
    .map((row) => {
      const { distanceM: _d, ...court } = rowToCourt({ ...row, distance_m: row.distance_m ?? 0 });
      return court;
    })
    .filter(isVisibleCourt);
}

/**
 * The suggestion list: loaded courts that match first (instant, and they honor the
 * filters), then the server's matches not already listed, at most MAX_SUGGESTIONS.
 * Loaded matches are ordered by the caller (nearest first).
 */
export function mergeSuggestions<T extends Court>(
  loaded: readonly T[],
  remote: readonly Court[],
  query: string,
  max: number = MAX_SUGGESTIONS,
): Court[] {
  if (!normalizeText(query)) return [];
  const local = applyCourtFilters(loaded, new Set(), query);
  const seen = new Set(local.map((c) => c.id));
  return [...local, ...remote.filter((c) => !seen.has(c.id))].slice(0, max);
}
