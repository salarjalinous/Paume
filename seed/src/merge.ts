import { haversineM } from './geo.ts';
import type { SeedCourt } from './types.ts';

/** An OSM site this close to a NYC Parks site is the same place. */
export const SAME_SITE_M = 150;
/** An OSM site this close to a curated venue is the same place (indoor clubs sit among other buildings). */
export const SAME_VENUE_M = 60;

/**
 * NYC Parks first, curated venues beside them, OpenStreetMap fills the gaps. Records are
 * not merged field by field, so every row keeps one source and one license
 * (docs/decisions.md, courts catalog entry).
 *
 * Private OSM sites are never loaded. OSM duplicates of a Parks site (150 m) or a curated
 * venue (60 m) are kept as review_status 'rejected': hidden from players, and a re-seed
 * also hides a duplicate that an earlier run loaded as needs_review.
 */
export function combine(
  parks: SeedCourt[],
  osm: SeedCourt[],
  curated: SeedCourt[] = [],
): { courts: SeedCourt[]; dropped: number; duplicates: number } {
  let dropped = 0;
  let duplicates = 0;
  const near = (a: SeedCourt, b: SeedCourt, m: number) => haversineM(a.latitude, a.longitude, b.latitude, b.longitude) <= m;
  const kept: SeedCourt[] = [];
  for (const o of osm) {
    if (o.access === 'private') {
      dropped++;
      continue;
    }
    const twin = parks.find((p) => near(p, o, SAME_SITE_M)) ?? curated.find((c) => near(c, o, SAME_VENUE_M));
    if (!twin) {
      kept.push(o);
      continue;
    }
    duplicates++;
    const reason = `hidden: duplicate of ${twin.sourceName}/${twin.sourceId}`;
    kept.push({ ...o, reviewStatus: 'rejected', reviewReason: [reason, o.reviewReason].filter(Boolean).join('; ') });
  }
  return { courts: [...parks, ...curated, ...kept], dropped, duplicates };
}
