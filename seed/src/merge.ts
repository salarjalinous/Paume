import { haversineM } from './geo.ts';
import type { SeedCourt } from './types.ts';

/** An OSM site this close to a NYC Parks site is the same place. */
export const SAME_SITE_M = 150;

/**
 * NYC Parks first, OpenStreetMap fills the gaps. Records are not merged field by field:
 * an OSM site near a Parks site is dropped, so every row keeps one source and one license
 * (docs/decisions.md, courts catalog entry). Private OSM courts are never loaded.
 */
export function combine(parks: SeedCourt[], osm: SeedCourt[]): { courts: SeedCourt[]; dropped: number } {
  let dropped = 0;
  const kept = osm.filter((o) => {
    if (o.access === 'private') {
      dropped++;
      return false;
    }
    const dup = parks.some((p) => haversineM(p.latitude, p.longitude, o.latitude, o.longitude) <= SAME_SITE_M);
    if (dup) dropped++;
    return !dup;
  });
  return { courts: [...parks, ...kept], dropped };
}
