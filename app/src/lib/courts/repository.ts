import { withHours } from '@/lib/courts/hours-api';
import { filterNearby, MAX_RADIUS_M, type NearbyCourt } from '@/lib/courts/nearby';
import { SAMPLE_COURTS } from '@/lib/courts/sample-courts';
import { isVisibleCourt, type Court, type LatLng } from '@/lib/courts/types';
import { coarsen } from '@/lib/geo/distance';
import { getSupabase } from '@/lib/supabase';

/** Row shape returned by the `courts_by_id` Postgres function. */
export type CourtRow = {
  id: string;
  name: string;
  latitude: number;
  longitude: number;
  court_count: number | null;
  surfaces: Court['surfaces'] | null;
  indoor: boolean | null;
  lit: boolean | null;
  access: Court['access'];
  status: Court['status'];
  review_status: Court['reviewStatus'];
  in_season: boolean | null;
  borough: string | null;
  booking_url: string | null;
  source_name: string;
  source_url: string | null;
  source_license: string;
  /** Only from find_courts and search_courts. */
  season_open_md?: number | null;
  season_close_md?: number | null;
};

/** Row shape returned by the `nearby_courts` Postgres function. */
export type NearbyCourtRow = CourtRow & { distance_m: number };

export function courtFromRow(row: CourtRow): Court {
  return {
    id: row.id,
    name: row.name,
    location: { latitude: row.latitude, longitude: row.longitude },
    courtCount: row.court_count,
    surfaces: row.surfaces ?? ['unknown'],
    indoor: row.indoor,
    lit: row.lit,
    access: row.access,
    status: row.status,
    reviewStatus: row.review_status,
    inSeason: row.in_season ?? true,
    borough: row.borough,
    bookingUrl: row.booking_url,
    sourceName: row.source_name,
    sourceUrl: row.source_url,
    sourceLicense: row.source_license,
    ...(row.season_open_md !== undefined ? { seasonOpenMd: row.season_open_md, seasonCloseMd: row.season_close_md ?? null } : {}),
  };
}

export function rowToCourt(row: NearbyCourtRow): NearbyCourt {
  return { ...courtFromRow(row), distanceM: row.distance_m };
}

export type NearbyResult = { courts: NearbyCourt[]; source: 'supabase' | 'sample' };

/**
 * Loads public courts near `center`. The center is coarsened to about 110 m
 * before it is sent anywhere. Falls back to the sample catalog when Supabase is
 * not configured.
 */
export async function getNearbyCourts(center: LatLng, radiusM: number): Promise<NearbyResult> {
  const supabase = getSupabase();
  if (!supabase) {
    return { courts: filterNearby(SAMPLE_COURTS, center, radiusM), source: 'sample' };
  }
  const q = coarsen(center);
  const { data, error } = await supabase.rpc('nearby_courts', {
    lat: q.latitude,
    lng: q.longitude,
    radius_m: Math.min(radiusM, MAX_RADIUS_M),
  });
  if (error) throw new Error(`nearby_courts failed: ${error.message}`);
  // Defense in depth: the database already filters, but never render a private court.
  const courts = ((data ?? []) as NearbyCourtRow[]).map(rowToCourt).filter(isVisibleCourt);
  return { courts: await withHours(courts), source: 'supabase' };
}

/** The most ids `courts_by_id` reads per call; longer lists are sent in chunks. */
export const MAX_IDS_PER_CALL = 200;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Loads public courts by id, for court pages and lists the map has not loaded. The
 * database returns only public courts (RLS); private, removed, rejected and opted-out
 * ids come back as nothing. Ids that are not UUIDs (sample ids, bad deep links) are never
 * sent. Falls back to the sample catalog when Supabase is not configured.
 */
export async function getCourtsByIds(ids: readonly string[]): Promise<Court[]> {
  const unique = [...new Set(ids)].filter(Boolean);
  const supabase = getSupabase();
  if (!supabase) {
    return SAMPLE_COURTS.filter((c) => unique.includes(c.id) && isVisibleCourt(c));
  }
  const valid = unique.filter((id) => UUID.test(id));
  const courts: Court[] = [];
  for (let i = 0; i < valid.length; i += MAX_IDS_PER_CALL) {
    const { data, error } = await supabase.rpc('courts_by_id', { p_ids: valid.slice(i, i + MAX_IDS_PER_CALL) });
    if (error) throw new Error(`courts_by_id failed: ${error.message}`);
    // Defense in depth: the database already filters, but never render a private court.
    courts.push(...((data ?? []) as CourtRow[]).map(courtFromRow).filter(isVisibleCourt));
  }
  return withHours(courts);
}
