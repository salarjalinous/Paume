import { toCourtAccess, type CourtPriceRow } from '@/lib/courts/access';
import { SAMPLE_COURTS } from '@/lib/courts/sample-courts';
import { NYC_PARKS_SEASON } from '@/lib/courts/season';
import { isVisibleCourt, type Court } from '@/lib/courts/types';
import type { CourtHours } from '@/lib/hits/planner';
import { getSupabase } from '@/lib/supabase';

import type { GuideCourt } from './guides';

/** The most rows one guides read asks for. NYC has a few hundred lit, indoor or clay rows. */
export const GUIDE_ROW_LIMIT = 1000;

/**
 * Columns the guides read. Every one is granted to anon and authenticated, and the courts
 * RLS policy returns public rows only (no private, opted-out, removed or rejected court);
 * court_prices repeats that filter. No location column: guides never measure distance.
 */
export const GUIDE_SELECT =
  'id, name, court_count, surfaces, indoor, lit, access, status, review_status, borough, ' +
  'season_open_md, season_close_md, hours, source_name, source_license, venue_id, venues(name), ' +
  'court_prices(position, kind, label, amount_cents, max_cents, unit, note, url, source_url, checked_on)';

/** Only the rows a guide can list: indoor (bubbles too), lit, or clay. */
export const GUIDE_FILTER = 'indoor.is.true,lit.is.true,surfaces.ov.{clay,green_clay}';

export type GuideRow = {
  id: string;
  name: string;
  court_count: number | null;
  surfaces: Court['surfaces'] | null;
  indoor: boolean | null;
  lit: boolean | null;
  access: Court['access'];
  status: Court['status'];
  review_status: Court['reviewStatus'];
  borough: string | null;
  season_open_md: number | null;
  season_close_md: number | null;
  hours: CourtHours | null;
  source_name: string;
  source_license: string;
  venue_id: string | null;
  venues: { name: string } | { name: string }[] | null;
  court_prices: CourtPriceRow[] | null;
};

export function guideCourtFromRow(row: GuideRow): GuideCourt {
  const venue = Array.isArray(row.venues) ? row.venues[0] : row.venues;
  return {
    id: row.id,
    name: row.name,
    courtCount: row.court_count,
    surfaces: row.surfaces ?? ['unknown'],
    indoor: row.indoor,
    lit: row.lit,
    access: row.access,
    status: row.status,
    reviewStatus: row.review_status,
    borough: row.borough,
    seasonOpenMd: row.season_open_md,
    seasonCloseMd: row.season_close_md,
    hours: row.hours && typeof row.hours === 'object' ? row.hours : null,
    sourceName: row.source_name,
    sourceLicense: row.source_license,
    venueId: row.venue_id,
    venueName: venue?.name ?? null,
    prices: toCourtAccess({ court_prices: row.court_prices ?? [] })?.prices ?? [],
  };
}

/** The sample catalog as guide rows, for builds without a backend. */
export function sampleGuideCourts(): GuideCourt[] {
  return SAMPLE_COURTS.filter(isVisibleCourt).map((c) => {
    const parks = c.indoor === false && !c.sourceName.includes('curated');
    return {
      ...c,
      seasonOpenMd: parks ? NYC_PARKS_SEASON.open : null,
      seasonCloseMd: parks ? NYC_PARKS_SEASON.close : null,
      venueId: null,
      venueName: null,
      hours: null,
      prices: [],
    };
  });
}

export type GuideCourts = { courts: GuideCourt[]; source: 'supabase' | 'sample' };

/**
 * Every row a guide can list, read live from the catalog in one request. Throws on a
 * failed read so the screen can offer Try again; never caches across sessions.
 */
export async function loadGuideCourts(): Promise<GuideCourts> {
  const supabase = getSupabase();
  if (!supabase) return { courts: sampleGuideCourts(), source: 'sample' };
  const { data, error } = await supabase
    .from('courts')
    .select(GUIDE_SELECT)
    .or(GUIDE_FILTER)
    .order('name')
    .limit(GUIDE_ROW_LIMIT);
  if (error) throw new Error(`guides read failed: ${error.message}`);
  const rows = (Array.isArray(data) ? data : []) as unknown as GuideRow[];
  // Defense in depth: RLS already hides these, but never list a private court (Rule 1).
  return { courts: rows.map(guideCourtFromRow).filter(isVisibleCourt), source: 'supabase' };
}
