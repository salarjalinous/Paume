import type { ReviewStatus, SeedCourt } from './types.ts';

/** EWKT accepted by PostGIS geography columns through PostgREST. */
export const ewktPoint = (lat: number, lng: number) => `SRID=4326;POINT(${lng} ${lat})`;

export function courtRow(c: SeedCourt) {
  if (!Number.isFinite(c.latitude) || !Number.isFinite(c.longitude)) {
    throw new Error(`court ${c.sourceName}/${c.sourceId} has no coordinates`);
  }
  if (!c.sourceLicense) throw new Error(`court ${c.sourceName}/${c.sourceId} has no source license`);
  if ((c.seasonOpenMd == null) !== (c.seasonCloseMd == null)) {
    throw new Error(`court ${c.sourceName}/${c.sourceId} has half a season`);
  }
  if (c.access === 'private') throw new Error(`court ${c.sourceName}/${c.sourceId} is private and must not be loaded`);
  return {
    source_name: c.sourceName,
    source_id: c.sourceId,
    source_url: c.sourceUrl,
    source_license: c.sourceLicense,
    name: c.name.slice(0, 120),
    location: ewktPoint(c.latitude, c.longitude),
    court_count: c.courtCount,
    surfaces: c.surfaces,
    indoor: c.indoor,
    lit: c.lit,
    access: c.access,
    status: c.status,
    review_status: c.reviewStatus,
    season_open_md: c.seasonOpenMd,
    season_close_md: c.seasonCloseMd,
    borough: c.borough,
    address: c.address,
    booking_url: c.bookingUrl ?? null,
    operator: c.operator ?? null,
    source_record: c.sourceRecord,
  };
}

export type CourtRow = ReturnType<typeof courtRow>;

/** Columns a re-seed may refresh on a court that already exists. */
export const SOURCE_COLUMNS = ['source_url', 'source_license', 'court_count', 'surfaces', 'indoor', 'lit', 'address', 'source_record'] as const;
/** Refreshed only when the seed has a value, so a person's entry on a Parks or OSM row survives. */
export const OPTIONAL_SOURCE_COLUMNS = ['booking_url', 'operator'] as const;

/**
 * The update a re-seed applies to a court that already exists. Source fields always
 * refresh. A row no person has decided on yet (still 'needs_review') also takes the
 * seed's review decision and pin, so newly hidden OSM sites disappear and curated venues
 * become approved once their reviewed coordinates are committed. A person's 'approved'
 * or 'rejected' is never undone, and access, status and season are never touched.
 */
export function refreshPatch(row: CourtRow, existingReview: ReviewStatus): Record<string, unknown> {
  const patch: Record<string, unknown> = Object.fromEntries(SOURCE_COLUMNS.map((c) => [c, row[c]]));
  for (const c of OPTIONAL_SOURCE_COLUMNS) if (row[c] != null) patch[c] = row[c];
  if (existingReview === 'needs_review' && row.review_status !== 'needs_review') {
    patch.review_status = row.review_status;
    patch.location = row.location;
  }
  return patch;
}
