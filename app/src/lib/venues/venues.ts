import type { NearbyCourt } from '@/lib/courts/nearby';
import { scoresPointsToday, type Court } from '@/lib/courts/types';
import { distanceMeters } from '@/lib/geo/distance';

/**
 * Venues (docs/specs/courts-catalog.md section 5): one place for players, several court
 * rows underneath. A NYC Parks outdoor site and the winter bubble over it are one venue;
 * each row keeps its own season, surface, access and points rule. Lists show one entry per
 * venue, the court page shows the venue's rows as sections, and check-in prefers the row
 * that is open today. Pure functions; the server stays authoritative for check-ins.
 */

/** One court row of a venue, with its season for "closed until Apr 7". */
export type VenueRow = Court & { seasonOpenMd: number | null; seasonCloseMd: number | null };

export type Venue = { id: string; name: string; rows: VenueRow[] };

/** Which venue each court belongs to. Courts without a venue are absent (their own entry). */
export type VenueIndex = ReadonlyMap<string, Venue>;

export const EMPTY_VENUES: VenueIndex = new Map();

/** Builds the index from venues, keyed by every row's court id. */
export function indexVenues(venues: readonly Venue[]): VenueIndex {
  const index = new Map<string, Venue>();
  for (const v of venues) for (const r of v.rows) index.set(r.id, v);
  return index;
}

/** The venue a court belongs to when it has 2 rows or more; a lone row is just a court. */
export function venueOf(index: VenueIndex, courtId: string): Venue | null {
  const v = index.get(courtId);
  return v && v.rows.length > 1 ? v : null;
}

/** open, then hours not confirmed, then closed (same order as Home). */
function openRank(c: Pick<Court, 'status' | 'inSeason'>): number {
  if (c.status === 'closed' || !c.inSeason) return 2;
  return c.status === 'open' ? 0 : 1;
}

/**
 * One entry per venue: of the loaded rows of a venue, the one open today (then the
 * nearest, when the rows carry a distance), in the place of the venue's first row.
 * Courts without a venue pass through untouched.
 */
export function collapseByVenue<T extends Court>(courts: readonly T[], index: VenueIndex): T[] {
  const best = new Map<string, T>();
  const dist = (c: T) => (c as Partial<NearbyCourt>).distanceM ?? 0;
  for (const c of courts) {
    const v = venueOf(index, c.id);
    if (!v) continue;
    const cur = best.get(v.id);
    if (
      !cur ||
      openRank(c) - openRank(cur) < 0 ||
      (openRank(c) === openRank(cur) && (dist(c) - dist(cur) || c.id.localeCompare(cur.id)) < 0)
    ) {
      best.set(v.id, c);
    }
  }
  const placed = new Set<string>();
  const out: T[] = [];
  for (const c of courts) {
    const v = venueOf(index, c.id);
    if (!v) {
      out.push(c);
    } else if (!placed.has(v.id)) {
      placed.add(v.id);
      out.push(best.get(v.id)!);
    }
  }
  return out;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** 407 is "Apr 7". */
export function monthDayLabel(md: number): string {
  return `${MONTHS[Math.floor(md / 100) - 1] ?? ''} ${md % 100}`.trim();
}

/** What kind of row this is, as players say it: outdoor, bubble (seasonal indoor), indoor. */
export function rowKind(r: Pick<VenueRow, 'indoor' | 'seasonOpenMd'>): 'outdoor' | 'bubble' | 'indoor' | null {
  if (r.indoor === false) return 'outdoor';
  if (r.indoor === true) return r.seasonOpenMd != null ? 'bubble' : 'indoor';
  return null;
}

/** "open now", "closed until Apr 7", "closed", "hours not confirmed". */
export function rowState(r: Pick<VenueRow, 'status' | 'inSeason' | 'seasonOpenMd'>): string {
  if (r.status === 'closed') return 'closed';
  if (!r.inSeason) return r.seasonOpenMd != null ? `closed until ${monthDayLabel(r.seasonOpenMd)}` : 'out of season';
  return r.status === 'open' ? 'open now' : 'hours not confirmed';
}

const KIND_ORDER = { outdoor: 0, bubble: 1, indoor: 2 } as const;

/** The row's short label in a venue: its kind when that tells the rows apart, else its name. */
export function rowLabel(r: VenueRow, venue: Venue): string {
  const kind = rowKind(r);
  const unique = kind !== null && venue.rows.filter((x) => rowKind(x) === kind).length === 1;
  return unique ? kind : r.name;
}

/** Outdoor first, then the bubble, then indoor; then by name. */
export function orderedRows(venue: Venue): VenueRow[] {
  const k = (r: VenueRow) => {
    const kind = rowKind(r);
    return kind ? KIND_ORDER[kind] : 3;
  };
  return [...venue.rows].sort((a, b) => k(a) - k(b) || a.name.localeCompare(b.name));
}

/**
 * The sibling seasons in one line: "Outdoor closed until Apr 7, bubble open now".
 * Null for a court without a venue.
 */
export function venueSeasonLine(venue: Venue | null): string | null {
  if (!venue || venue.rows.length < 2) return null;
  const line = orderedRows(venue)
    .map((r) => `${rowLabel(r, venue)} ${rowState(r)}`)
    .join(', ');
  return line.charAt(0).toUpperCase() + line.slice(1);
}

/** The name a list shows for a court: its venue's name when it has one. */
export function listName(c: Pick<Court, 'id' | 'name'>, index: VenueIndex): string {
  return venueOf(index, c.id)?.name ?? c.name;
}

/**
 * Client mirror of pickCourt (supabase/functions/_shared/score.ts) for the "You're at"
 * hint on Home: the venue of the nearest court in range, then its row open today, then
 * the nearest. The server decides the check-in; this only names a court.
 */
export function pickInRange(inRange: readonly NearbyCourt[], index: VenueIndex): NearbyCourt | null {
  if (!inRange.length) return null;
  const byDistance = (a: NearbyCourt, b: NearbyCourt) => a.distanceM - b.distanceM || a.id.localeCompare(b.id);
  const anchor = [...inRange].sort(byDistance)[0];
  const v = venueOf(index, anchor.id);
  const siblings = v ? inRange.filter((c) => venueOf(index, c.id)?.id === v.id) : [anchor];
  return (
    [...siblings].sort((a, b) => Number(scoresPointsToday(b)) - Number(scoresPointsToday(a)) || byDistance(a, b))[0] ??
    anchor
  );
}

/**
 * The row a check-in at `tapped` will record when the player is at its venue: the tapped
 * row when it scores points today (or nothing at the venue does), else the venue's row
 * that does, nearest to the tapped one. Mirrors pickCourt for twin rows a few meters apart.
 */
export function expectedCheckinRow(tapped: Court, venue: Venue | null): Court {
  if (!venue || scoresPointsToday(tapped)) return tapped;
  const open = venue.rows
    .filter((r) => r.id !== tapped.id && scoresPointsToday(r))
    .sort(
      (a, b) =>
        distanceMeters(tapped.location, a.location) - distanceMeters(tapped.location, b.location) ||
        a.id.localeCompare(b.id),
    );
  return open[0] ?? tapped;
}

/**
 * Said on the check-in screen before the tap when the recorded court will not be the one
 * tapped, so the swap is never silent: "McCarren Park is closed until Apr 7. This check-in
 * records McCarren Tennis Center, open now."
 */
export function checkinSwapNotice(tapped: Court, chosen: Court, venue: Venue | null): string | null {
  if (chosen.id === tapped.id) return null;
  const row = venue?.rows.find((r) => r.id === tapped.id);
  const state = row ? rowState(row) : tapped.status === 'closed' ? 'closed' : 'not scoring points today';
  const why =
    state === 'open now' || state === 'hours not confirmed'
      ? `${tapped.name} earns no points today.`
      : `${tapped.name} is ${state}.`;
  return `${why} This check-in records ${chosen.name}, open now.`;
}

/**
 * Said under the stamp when the server recorded another court than the one tapped:
 * "Recorded at McCarren Tennis Center, not McCarren Park." Null when nothing was tapped
 * or the tapped court was the one recorded.
 */
export function recordedElsewhereLine(
  r: { court: { name: string } | null; hint_court_id?: string | null; hint_court_name?: string | null; hint_used?: boolean },
  tappedName: string | null,
): string | null {
  if (!r.court || !r.hint_court_id || r.hint_used !== false) return null;
  const tapped = r.hint_court_name ?? tappedName;
  return tapped && tapped !== r.court.name
    ? `Recorded at ${r.court.name}, not ${tapped}.`
    : `Recorded at ${r.court.name}, the court Paume placed you at.`;
}

/**
 * Farther than this from every row of the tapped court's venue, the server cannot record the
 * tapped court: its candidates sit within the geofence (500 m at most) plus up to 100 m of
 * fix uncertainty (checkin_candidates). Beyond it the screen says so before the tap.
 */
export const NOT_HERE_MAX_GEOFENCE_M = 500;

/**
 * How far the live fix is from the tapped court's place, or null when it could still be
 * recorded there (within any venue row's reach). Twin rows a few meters apart count as one
 * place, so standing at the bubble never reads as "not at" the Parks courts beside it.
 */
export function distanceFromTapped(
  fix: { latitude: number; longitude: number; accuracyM: number | null },
  tapped: Pick<Court, 'id' | 'location'>,
  venue: Venue | null,
): number | null {
  const rows = venue?.rows.length ? [tapped, ...venue.rows] : [tapped];
  const nearest = Math.min(...rows.map((r) => distanceMeters(fix, r.location)));
  const reach = NOT_HERE_MAX_GEOFENCE_M + Math.min(2 * Math.max(fix.accuracyM ?? 1000, 1), 100);
  return nearest > reach ? nearest : null;
}

/** "You're not at Central Park Tennis Center (3.2 km away). A check-in records the court you are on." */
export function notHereLine(name: string, distance: string): string {
  return `You're not at ${name} (${distance} away). A check-in records the court you are on.`;
}
