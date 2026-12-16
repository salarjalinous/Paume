import { matchesFilters, type CourtFilter, toFindFilters } from '@/lib/courts/filters';
import { withHours } from '@/lib/courts/hours-api';
import { MAX_RADIUS_M, type NearbyCourt } from '@/lib/courts/nearby';
import { rowToCourt, type NearbyCourtRow } from '@/lib/courts/repository';
import { SAMPLE_COURTS } from '@/lib/courts/sample-courts';
import { isVisibleCourt, type Court, type LatLng } from '@/lib/courts/types';
import { coarsen, distanceMeters, isValidLatLng } from '@/lib/geo/distance';
import { getSupabase } from '@/lib/supabase';

/** Rows the list asks for; the server caps it at 300. */
export const FIND_LIMIT = 100;
/** Nearest matches returned when nothing matches inside the radius. */
export const FALLBACK_ROWS = 3;

export type FindResult = {
  /** Matches inside the radius, nearest first; or, when there are none, the nearest matches anywhere. */
  courts: NearbyCourt[];
  /** True when `courts` are the nearest matches beyond the radius (nothing matched inside it). */
  beyond: boolean;
  source: 'supabase' | 'sample';
};

type FindRow = NearbyCourtRow & { beyond_radius: boolean };

/**
 * Courts around `center` that pass the filters, through `find_courts`
 * (supabase/migrations/20261224000000_discovery_search.sql): up to 10 km, nearest first.
 * When nothing matches inside the radius it returns the nearest matches anywhere, marked
 * `beyond`, so the list can name them instead of going blank. The center is coarsened to
 * about 110 m before it is sent. Falls back to the sample catalog without a backend.
 */
export async function findCourts(
  center: LatLng,
  filters: ReadonlySet<CourtFilter>,
  radiusM: number = MAX_RADIUS_M,
): Promise<FindResult> {
  const supabase = getSupabase();
  if (!supabase) return { ...findLocal(SAMPLE_COURTS, center, filters, radiusM), source: 'sample' };
  const at = coarsen(center);
  const f = toFindFilters(filters);
  const { data, error } = await supabase.rpc('find_courts', {
    lat: at.latitude,
    lng: at.longitude,
    radius_m: Math.min(radiusM, MAX_RADIUS_M),
    p_surfaces: f.surfaces,
    p_indoor: f.indoor,
    p_lit: f.lit,
    p_access: f.access,
    p_open_today: f.openToday,
    p_limit: FIND_LIMIT,
  });
  if (error) throw new Error(`find_courts failed: ${error.message}`);
  const rows = (data ?? []) as FindRow[];
  // Defense in depth: the database already filters, but never render a private court.
  const courts = await withHours(rows.map(rowToCourt).filter(isVisibleCourt));
  return { courts, beyond: rows.length > 0 && rows.every((r) => r.beyond_radius), source: 'supabase' };
}

/** Client mirror of `find_courts`, for the sample catalog and as the reference in tests. */
export function findLocal(
  courts: readonly Court[],
  center: LatLng,
  filters: ReadonlySet<CourtFilter>,
  radiusM: number = MAX_RADIUS_M,
): Omit<FindResult, 'source'> {
  if (!isValidLatLng(center)) return { courts: [], beyond: false };
  const radius = Math.min(Math.max(radiusM, 0), MAX_RADIUS_M);
  const matches = courts
    .filter((c) => isVisibleCourt(c) && matchesFilters(c, filters))
    .map((c) => ({ ...c, distanceM: distanceMeters(center, c.location) }))
    .sort((a, b) => a.distanceM - b.distanceM || a.id.localeCompare(b.id));
  const near = matches.filter((c) => c.distanceM <= radius).slice(0, FIND_LIMIT);
  if (near.length) return { courts: near, beyond: false };
  return { courts: matches.slice(0, FALLBACK_ROWS), beyond: matches.length > 0 };
}

/**
 * What the list says when nothing matches near the center: "Nothing within 6.2 mi.
 * Nearest: West Side Tennis Club, 7.8 mi". Distances are from the list's center, the same
 * point the server measured from. Null when there are matches nearby.
 */
export function nothingNearbyLine(
  result: Pick<FindResult, 'courts' | 'beyond'> | null,
  formatDistance: (m: number) => string,
  filtered: boolean,
  radiusM: number = MAX_RADIUS_M,
): string | null {
  if (!result) return null;
  const within = `Nothing${filtered ? ' that matches' : ''} within ${formatDistance(radiusM)}`;
  if (result.beyond && result.courts.length) {
    const first = result.courts[0];
    return `${within}. Nearest: ${first.name}, ${formatDistance(first.distanceM)}`;
  }
  if (!result.courts.length) {
    return filtered ? 'No court in the catalog matches these filters. Try fewer filters.' : null;
  }
  return null;
}
