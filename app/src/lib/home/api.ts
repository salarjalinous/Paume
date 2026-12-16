import { NYC_CENTER } from '@/lib/courts/discover';
import { MAX_RADIUS_M, type NearbyCourt } from '@/lib/courts/nearby';
import { getNearbyCourts, type NearbyResult } from '@/lib/courts/repository';
import type { LatLng } from '@/lib/courts/types';
import { withDistanceFrom } from '@/lib/courts/viewport';
import { rowToActivity, type ActivityRow } from '@/lib/social/api';
import type { ActivityItem } from '@/lib/social/activity';
import { getSupabase } from '@/lib/supabase';
import { loadVenues } from '@/lib/venues/api';
import { EMPTY_VENUES, type VenueIndex } from '@/lib/venues/venues';

import type { AreaWeather } from './briefs';
import type { CourtBusyness } from './courts';

/**
 * Home's reads. Courts go through `getNearbyCourts`, which rounds the point to 3 decimals
 * before it leaves the phone. Weather is asked by borough name, busyness by court id,
 * friends through `friends_activity`: none of them carries a coordinate.
 */

export type HomeCourts = {
  courts: NearbyCourt[];
  source: NearbyResult['source'];
  /** near: around the player (or the default center). city: nothing there, so New York. */
  scope: 'near' | 'city';
  radiusM: number;
  /** Venues of the listed courts, so twin rows show as one entry. Empty when the lookup fails. */
  venues: VenueIndex;
};

/**
 * Courts within 10 km, so the nearest open indoor courts turn up in winter when the
 * outdoor courts close. Distances are measured on the phone from `center`, which is
 * never sent as is.
 */
export async function loadHomeCourts(center: LatLng): Promise<HomeCourts> {
  let scope: HomeCourts['scope'] = 'near';
  let result = await getNearbyCourts(center, MAX_RADIUS_M);
  if (!result.courts.length) {
    scope = 'city';
    result = await getNearbyCourts(NYC_CENTER, MAX_RADIUS_M);
  }
  // Venues load with the list, so twin rows never flash as two entries first.
  const venues = await loadVenues(result.courts.map((c) => c.id)).catch(() => EMPTY_VENUES);
  return {
    courts: withDistanceFrom(result.courts, center),
    source: result.source,
    scope,
    radiusM: MAX_RADIUS_M,
    venues,
  };
}

/** The borough's latest weather row, or null (no row, no backend, table not there yet). */
export async function loadAreaWeather(area: string): Promise<AreaWeather | null> {
  const supabase = getSupabase();
  if (!supabase) return null;
  const { data, error } = await supabase.from('area_weather').select('*').eq('area', area).maybeSingle();
  if (error || !data) return null;
  return data as AreaWeather;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** `court_busyness` (POST, it is volatile and rate limited). Null on any failure. */
export async function loadCourtBusyness(courtId: string): Promise<CourtBusyness | null> {
  const supabase = getSupabase();
  if (!supabase || !UUID.test(courtId)) return null;
  const { data, error } = await supabase.rpc('court_busyness', { p_court_id: courtId });
  if (error || !data) return null;
  return data as CourtBusyness;
}

/** How many friends' check-ins Home asks for; it shows the latest few. */
export const FRIENDS_PREVIEW_LIMIT = 10;

/**
 * The same `friends_activity` feed the Friends tab reads: friends only, released two days
 * later, court and day only, never members clubs, schools, muted courts or hidden check-ins.
 */
export async function loadFriendsPreview(): Promise<ActivityItem[]> {
  const supabase = getSupabase();
  if (!supabase) return [];
  const { data, error } = await supabase.rpc('friends_activity', { p_limit: FRIENDS_PREVIEW_LIMIT });
  if (error) throw new Error(error.message);
  return ((data ?? []) as ActivityRow[]).map(rowToActivity);
}
