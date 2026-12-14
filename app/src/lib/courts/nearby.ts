import { isVisibleCourt, type Court, type LatLng } from '@/lib/courts/types';
import { distanceMeters, isValidLatLng } from '@/lib/geo/distance';

export const MAX_RADIUS_M = 10_000;
export const DEFAULT_RADIUS_M = 3_000;
export const MAX_RESULTS = 300;

export type NearbyCourt = Court & { distanceM: number };

/**
 * Client-side equivalent of the `nearby_courts` Postgres function, used for the
 * offline sample catalog and as the reference behavior in tests.
 * Never returns private, removed, or rejected courts (Rule 1).
 */
export function filterNearby(
  courts: readonly Court[],
  center: LatLng,
  radiusM: number = DEFAULT_RADIUS_M,
): NearbyCourt[] {
  if (!isValidLatLng(center)) return [];
  const radius = Math.min(Math.max(radiusM, 0), MAX_RADIUS_M);
  return courts
    .filter(isVisibleCourt)
    .map((c) => ({ ...c, distanceM: distanceMeters(center, c.location) }))
    .filter((c) => c.distanceM <= radius)
    .sort((a, b) => a.distanceM - b.distanceM || a.id.localeCompare(b.id))
    .slice(0, MAX_RESULTS);
}
