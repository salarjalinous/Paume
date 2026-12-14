import { getLocales } from 'expo-localization';

/** Distance in the user's units: miles in the US, kilometres elsewhere. */
export function formatDistanceFor(m: number, system: 'us' | 'metric' | 'uk' | null | undefined): string {
  if (system === 'us' || system === 'uk') {
    const mi = m / 1609.344;
    if (mi < 0.1) return `${Math.max(1, Math.round(m * 3.28084 / 50) * 50)} ft`;
    return `${mi < 10 ? mi.toFixed(1) : Math.round(mi)} mi`;
  }
  return m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1)} km`;
}

export function formatDistance(m: number): string {
  let system: 'us' | 'metric' | 'uk' | null = null;
  try {
    system = getLocales()[0]?.measurementSystem ?? null;
  } catch {
    system = null;
  }
  return formatDistanceFor(m, system);
}
