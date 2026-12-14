import { DEFAULT_RADIUS_M, MAX_RADIUS_M, type NearbyCourt } from '@/lib/courts/nearby';
import type { NearbyResult } from '@/lib/courts/repository';
import type { LatLng } from '@/lib/courts/types';

/** Central Park, mid-park: launch city fallback. */
export const NYC_CENTER: LatLng = { latitude: 40.7812, longitude: -73.9665 };

/** How far the search had to go: near the user, a wider ring, or the launch city. */
export type DiscoverScope = 'nearby' | 'wider' | 'city';

export type DiscoverResult = {
  courts: NearbyCourt[];
  source: NearbyResult['source'];
  scope: DiscoverScope;
  /** Where the map should look. */
  focus: LatLng;
};

type Fetch = (center: LatLng, radiusM: number) => Promise<NearbyResult>;

/**
 * Finds courts to show: near the user first, then a 10 km ring, then NYC (the
 * launch city), so a user outside the seeded area still sees the catalog
 * instead of an empty map. Each request still sends only the coarsened center.
 */
export async function discoverCourts(center: LatLng, fetchNearby: Fetch): Promise<DiscoverResult> {
  const steps: { at: LatLng; radius: number; scope: DiscoverScope }[] = [
    { at: center, radius: DEFAULT_RADIUS_M, scope: 'nearby' },
    { at: center, radius: MAX_RADIUS_M, scope: 'wider' },
    { at: NYC_CENTER, radius: MAX_RADIUS_M, scope: 'city' },
  ];
  let last: NearbyResult = { courts: [], source: 'sample' };
  for (const step of steps) {
    last = await fetchNearby(step.at, step.radius);
    if (last.courts.length > 0) return { courts: last.courts, source: last.source, scope: step.scope, focus: step.at };
  }
  return { courts: [], source: last.source, scope: 'city', focus: center };
}
