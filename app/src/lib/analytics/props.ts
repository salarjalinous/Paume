/**
 * Small, pure property builders for analytics events, so the call sites stay one line and
 * tests can check exactly what goes out (docs/analytics.md).
 */

/** How many rating questions a saved payload answered (amenities count as one). Never the answers. */
export function answeredCount(payload: Record<string, unknown> | null | undefined): number {
  return payload ? Object.keys(payload).length : 0;
}

/** The parts of an expo-location permission answer the events read. */
export type LocationPermissionAnswer = {
  status: string;
  granted?: boolean;
  ios?: { accuracy?: string } | null;
  android?: { accuracy?: string } | null;
};

/**
 * True when location is granted at full accuracy (iOS "Precise" on, Android fine location).
 * A check-in needs it: with approximate location the geofence proves nothing.
 */
export function isPreciseLocation(perm: LocationPermissionAnswer): boolean {
  if (perm.ios) return perm.ios.accuracy === 'full';
  if (perm.android) return perm.android.accuracy === 'fine';
  return true;
}

/** `permission_location_result` from the prompt's answer: the status and precision, never a position. */
export function locationPermissionProps(
  perm: LocationPermissionAnswer,
  purpose: 'nearby' | 'checkin',
): { status: 'granted' | 'denied' | 'undetermined'; purpose: 'nearby' | 'checkin'; precise: boolean | null } {
  const status = perm.status === 'granted' || perm.status === 'denied' ? perm.status : 'undetermined';
  return { status, purpose, precise: status === 'granted' ? isPreciseLocation(perm) : null };
}
