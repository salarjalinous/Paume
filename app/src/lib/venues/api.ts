import { courtFromRow, type CourtRow } from '@/lib/courts/repository';
import type { CourtSummaryData } from '@/lib/courts/summary';
import { toCourtSummary, type CourtSummaryRow } from '@/lib/courts/summary-api';
import { isVisibleCourt } from '@/lib/courts/types';
import { getSupabase } from '@/lib/supabase';

import { indexVenues, type Venue, type VenueIndex, type VenueRow } from './venues';

/** Row shape returned by `court_venues` (supabase/migrations/20261224100000_venues.sql). */
export type CourtVenueRow = CourtRow & {
  venue_id: string;
  venue_name: string;
  season_open_md: number | null;
  season_close_md: number | null;
};

/** The most ids `court_venues` reads per call. */
const MAX_IDS_PER_CALL = 200;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Groups `court_venues` rows into venues. Hidden rows are dropped again (Rule 1). */
export function venuesFromRows(rows: readonly CourtVenueRow[]): Venue[] {
  const byId = new Map<string, Venue>();
  for (const row of rows) {
    const court = courtFromRow(row);
    if (!isVisibleCourt(court)) continue;
    const r: VenueRow = { ...court, seasonOpenMd: row.season_open_md, seasonCloseMd: row.season_close_md };
    const v = byId.get(row.venue_id) ?? { id: row.venue_id, name: row.venue_name, rows: [] };
    v.rows.push(r);
    byId.set(row.venue_id, v);
  }
  return [...byId.values()];
}

/** Venue of each court id this session: a Venue, or null for "has none". */
const known = new Map<string, Venue | null>();

/**
 * The venues the given courts belong to, with every visible row of each. Remembered for
 * the session, so the court page and the check-in screen find a venue a list already
 * loaded. Without a backend there are no venues (the sample catalog has none).
 */
export async function loadVenues(courtIds: readonly string[]): Promise<VenueIndex> {
  const wanted = [...new Set(courtIds)].filter((id) => UUID.test(id));
  const missing = wanted.filter((id) => !known.has(id));
  const supabase = getSupabase();
  if (supabase && missing.length) {
    const rows: CourtVenueRow[] = [];
    for (let i = 0; i < missing.length; i += MAX_IDS_PER_CALL) {
      const { data, error } = await supabase.rpc('court_venues', { p_court_ids: missing.slice(i, i + MAX_IDS_PER_CALL) });
      if (error) throw new Error(`court_venues failed: ${error.message}`);
      rows.push(...((data ?? []) as CourtVenueRow[]));
    }
    rememberVenues(venuesFromRows(rows), missing);
  }
  return knownVenues(wanted);
}

/** Stores venues, and marks `asked` ids that came back without one. */
export function rememberVenues(venues: readonly Venue[], asked: readonly string[] = []): void {
  for (const id of asked) if (!known.has(id)) known.set(id, null);
  for (const v of venues) for (const r of v.rows) known.set(r.id, v);
}

/** The remembered venues of these court ids. */
export function knownVenues(courtIds: readonly string[]): VenueIndex {
  const venues = new Set<Venue>();
  for (const id of courtIds) {
    const v = known.get(id);
    if (v) venues.add(v);
  }
  return indexVenues([...venues]);
}

export function clearVenuesForTests(): void {
  known.clear();
}

/**
 * What players say about a venue (`venue_summary`): every visible row's ratings together,
 * each opinion with its count and recency (Rule 2). Null without a backend or on failure.
 */
export async function loadVenueSummary(venueId: string): Promise<CourtSummaryData | null> {
  const supabase = getSupabase();
  if (!supabase || !UUID.test(venueId)) return null;
  const { data, error } = await supabase.rpc('venue_summary', { p_venue_id: venueId });
  if (error) return null;
  return toCourtSummary(data as CourtSummaryRow | null);
}
