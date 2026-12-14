import { filterNearby, MAX_RADIUS_M, type NearbyCourt } from '@/lib/courts/nearby';
import { SAMPLE_COURTS } from '@/lib/courts/sample-courts';
import { isVisibleCourt, type Court, type LatLng } from '@/lib/courts/types';
import { coarsen } from '@/lib/geo/distance';
import { getSupabase } from '@/lib/supabase';

/** Row shape returned by the `nearby_courts` Postgres function. */
export type NearbyCourtRow = {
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
  distance_m: number;
};

export function rowToCourt(row: NearbyCourtRow): NearbyCourt {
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
    distanceM: row.distance_m,
  };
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
  return { courts, source: 'supabase' };
}
