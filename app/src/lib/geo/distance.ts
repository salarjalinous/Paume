import type { LatLng } from '@/lib/courts/types';

const EARTH_RADIUS_M = 6_371_008.8;

const toRad = (deg: number) => (deg * Math.PI) / 180;

/** Great-circle distance in meters (haversine). Good to well under 1 m at city scale. */
export function distanceMeters(a: LatLng, b: LatLng): number {
  const dLat = toRad(b.latitude - a.latitude);
  const dLng = toRad(b.longitude - a.longitude);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.latitude)) * Math.cos(toRad(b.latitude)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Coarsen a coordinate before it leaves the device for a map query.
 * 3 decimal places is roughly 110 m of latitude: enough to load nearby courts,
 * not enough to pinpoint the user. Check-in verification uses precise
 * location separately, under its own consent and retention rules.
 */
export function coarsen(point: LatLng, decimals = 3): LatLng {
  const f = 10 ** decimals;
  return {
    latitude: Math.round(point.latitude * f) / f,
    longitude: Math.round(point.longitude * f) / f,
  };
}

export function isValidLatLng(p: LatLng): boolean {
  return (
    Number.isFinite(p.latitude) &&
    Number.isFinite(p.longitude) &&
    Math.abs(p.latitude) <= 90 &&
    Math.abs(p.longitude) <= 180
  );
}
