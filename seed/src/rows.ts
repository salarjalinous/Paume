import { hoursErrors } from './hours.ts';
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
  // The same rules as the courts_hours_valid check constraint, so a bad entry names its court.
  const hoursProblems = hoursErrors(c.hours ?? null);
  if (hoursProblems.length) throw new Error(`court ${c.sourceName}/${c.sourceId} has invalid hours: ${hoursProblems.join('; ')}`);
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
    website_url: c.websiteUrl ?? null,
    access_note: c.accessNote ?? null,
    access_checked_on: c.accessCheckedOn ?? null,
    hours: c.hours ?? null,
    source_record: c.sourceRecord,
  };
}

export type CourtRow = ReturnType<typeof courtRow>;

/** Columns a re-seed may refresh on a court that already exists. */
export const SOURCE_COLUMNS = ['source_url', 'source_license', 'court_count', 'surfaces', 'indoor', 'lit', 'address', 'source_record'] as const;
/** Refreshed only when the seed has a value, so a person's entry on a Parks or OSM row survives. */
export const OPTIONAL_SOURCE_COLUMNS = ['booking_url', 'operator', 'website_url', 'access_note', 'access_checked_on', 'hours'] as const;
/**
 * Curated venues (seed/data/nyc-indoor.json) are reviewed in the committed file, not in the
 * database, so a re-seed also refreshes what a person decided there (access, status, season)
 * and clears optional columns the file no longer has (hours set back to null included).
 */
export const CURATED_REVIEWED_COLUMNS = ['access', 'status', 'season_open_md', 'season_close_md'] as const;
export const CURATED_SOURCE_NAME = 'paume_curated';

/**
 * The update a re-seed applies to a court that already exists. Source fields always
 * refresh. A row no person has decided on yet (still 'needs_review') also takes the
 * seed's review decision and pin, so newly hidden OSM sites disappear and curated venues
 * become approved once their reviewed coordinates are committed. A person's 'approved'
 * or 'rejected' is never undone. Access, status and season are never touched, except on
 * curated venues, whose committed file is the reviewed record.
 */
export function refreshPatch(row: CourtRow, existingReview: ReviewStatus): Record<string, unknown> {
  const patch: Record<string, unknown> = Object.fromEntries(SOURCE_COLUMNS.map((c) => [c, row[c]]));
  for (const c of OPTIONAL_SOURCE_COLUMNS) if (row[c] != null) patch[c] = row[c];
  if (row.source_name === CURATED_SOURCE_NAME) {
    for (const c of [...OPTIONAL_SOURCE_COLUMNS, ...CURATED_REVIEWED_COLUMNS]) patch[c] = row[c];
  }
  if (existingReview === 'needs_review' && row.review_status !== 'needs_review') {
    patch.review_status = row.review_status;
    patch.location = row.location;
  }
  return patch;
}
