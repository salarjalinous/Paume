import type { NearbyCourt } from '@/lib/courts/nearby';

/**
 * Client-side hint only: courts within this distance of the coarse fix are
 * listed as "in range". The server's geofence check decides a check-in; this
 * never awards anything.
 */
export const IN_RANGE_HINT_M = 150;

export function courtsInRange(courts: readonly NearbyCourt[]): NearbyCourt[] {
  return courts.filter((c) => c.distanceM <= IN_RANGE_HINT_M);
}
