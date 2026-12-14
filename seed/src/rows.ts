import type { SeedCourt } from './types.ts';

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
    source_record: c.sourceRecord,
  };
}
