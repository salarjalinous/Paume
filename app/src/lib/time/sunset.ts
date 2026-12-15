import type { LatLng } from '@/lib/courts/types';

/**
 * Sunrise and sunset from the sunrise equation (NOAA's simplified form), accurate to a
 * few minutes, which is enough to decide whether a session was played under lights.
 * Uses the court's location from the catalog, never the player's.
 */
const RAD = Math.PI / 180;
const J2000 = 2451545.0;
const UNIX_EPOCH_JD = 2440587.5;
const DAY_MS = 86_400_000;

const toJulian = (ms: number) => ms / DAY_MS + UNIX_EPOCH_JD;
const fromJulian = (jd: number) => new Date((jd - UNIX_EPOCH_JD) * DAY_MS);

/** Sunrise and sunset on the local solar day containing `at`, or null in polar day or night. */
export function sunTimes(at: Date, { latitude, longitude }: LatLng): { sunrise: Date; sunset: Date } | null {
  // Local solar day: shift by longitude so a late evening in New York stays on its own date.
  const localMs = at.getTime() + (longitude / 360) * DAY_MS;
  const localMidnightUtc = Math.floor(localMs / DAY_MS) * DAY_MS;
  const n = Math.round(toJulian(localMidnightUtc + DAY_MS / 2) - J2000 + 0.0008);
  const jStar = n - longitude / 360;
  const m = (357.5291 + 0.98560028 * jStar) % 360;
  const c = 1.9148 * Math.sin(m * RAD) + 0.02 * Math.sin(2 * m * RAD) + 0.0003 * Math.sin(3 * m * RAD);
  const lambda = (m + c + 180 + 102.9372) % 360;
  const transit = J2000 + jStar + 0.0053 * Math.sin(m * RAD) - 0.0069 * Math.sin(2 * lambda * RAD);
  const sinDec = Math.sin(lambda * RAD) * Math.sin(23.4397 * RAD);
  const cosDec = Math.cos(Math.asin(sinDec));
  const cosW = (Math.sin(-0.833 * RAD) - Math.sin(latitude * RAD) * sinDec) / (Math.cos(latitude * RAD) * cosDec);
  if (cosW < -1 || cosW > 1) return null;
  const w = Math.acos(cosW) / RAD;
  return { sunrise: fromJulian(transit - w / 360), sunset: fromJulian(transit + w / 360) };
}

/** True when `at` is before sunrise or after sunset at the court. Polar cases count as day. */
export function isNightAt(at: Date, location: LatLng): boolean {
  const t = sunTimes(at, location);
  if (!t) return false;
  return at < t.sunrise || at > t.sunset;
}
