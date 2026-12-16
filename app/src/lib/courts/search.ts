import { applyCourtFilters, matchesQuery, normalizeText } from '@/lib/courts/filters';
import { withHours } from '@/lib/courts/hours-api';
import { rowToCourt, type NearbyCourtRow } from '@/lib/courts/repository';
import { SAMPLE_COURTS } from '@/lib/courts/sample-courts';
import { isVisibleCourt, type Court, type LatLng } from '@/lib/courts/types';
import { coarsen } from '@/lib/geo/distance';
import { getSupabase } from '@/lib/supabase';

/** The search box asks the server from this many characters on. */
export const MIN_QUERY_LENGTH = 2;
/** Suggestions shown under the search box. */
export const MAX_SUGGESTIONS = 8;

/** A search result: a court, and the place it was found near when the query named one. */
export type SearchCourt = Court & { placeName?: string | null };

/**
 * Finds public courts across the whole catalog through `search_courts`
 * (supabase/migrations/20261224000000_discovery_search.sql): by name (typos allowed),
 * borough or address, and near a neighborhood, park or borough the query names ("Park
 * Slope", "LES", "Queens"); those rows carry `placeName`. A court the map has not loaded
 * still turns up. `near` (the map center) only orders results and is coarsened before it
 * is sent. Falls back to the sample catalog without a backend.
 */
export async function searchCourts(query: string, near: LatLng | null): Promise<SearchCourt[]> {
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
  const courts = ((data ?? []) as (NearbyCourtRow & { place_name?: string | null })[])
    .map((row): SearchCourt => {
      const { distanceM: _d, ...court } = rowToCourt({ ...row, distance_m: row.distance_m ?? 0 });
      return { ...court, placeName: row.place_name ?? null };
    })
    .filter(isVisibleCourt);
  return withHours(courts);
}

/** The place a search found courts near ("Park Slope"), from the first result that names one. */
export function searchPlace(results: readonly SearchCourt[]): string | null {
  return results.find((c) => c.placeName)?.placeName ?? null;
}

/**
 * The suggestion list: the server's answer to this query first, in its order (whole-word
 * names, then courts near a place the query names, then the rest), then loaded courts that
 * match and are not listed yet. Before the server answers, pass no remote rows and the
 * loaded matches show at once. At most `max`.
 */
export function mergeSuggestions<T extends Court>(
  loaded: readonly T[],
  remote: readonly SearchCourt[],
  query: string,
  max: number = MAX_SUGGESTIONS,
): SearchCourt[] {
  if (!normalizeText(query)) return [];
  const seen = new Set(remote.map((c) => c.id));
  const local = applyCourtFilters(loaded, new Set(), query).filter((c) => !seen.has(c.id));
  return [...remote, ...local].slice(0, max);
}
