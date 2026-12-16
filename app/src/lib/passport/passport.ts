import type { MyCheckin } from '@/lib/checkin/mine';
import { NYC_BOROUGHS, normalizeBorough, venueKey, type Borough } from '@/lib/goals/goals';
import { inSeasonOn } from '@/lib/guides/guides';
import { getSupabase } from '@/lib/supabase';

/**
 * The NYC Court Passport (docs/specs/hit-log.md, "Court Passport"): a page per borough, one
 * stamp per place played, the first day it was played. The NYC goals at full size, with the
 * same privacy: worked out on the phone from the player's own verified check-ins, seen by
 * nobody else, worth no points.
 *
 * Only visits the city would call fair count (court rule 4): a public, permit or pay and play
 * court, open and in season that day. Members clubs and schools never count, and neither does
 * a visit the server marked closed or out of season (`court_not_scoring`) or outside opening
 * hours (`outside_hours`). A place is a venue (a Parks site and its bubble are one) or a court.
 */

export type PassportStamp = {
  /** Venue or court key (`venueKey`). */
  key: string;
  courtId: string;
  name: string;
  /** New York date of the first visit that counts. */
  firstOn: string;
  /** Distinct days with a visit that counts. */
  days: number;
};

export type PassportPage = {
  borough: Borough;
  stamps: PassportStamp[];
  /** How many places in the borough can be stamped (passport_places), or null before it loads. */
  places: number | null;
};

const PASSPORT_ACCESS = new Set(['public', 'permit', 'pay_and_play']);
const NOT_FAIR = new Set(['court_not_scoring', 'outside_hours']);

const mdOf = (iso: string): number => Number(iso.slice(5, 7)) * 100 + Number(iso.slice(8, 10));

/** Whether a check-in earns a passport stamp. */
export function countsForPassport(c: MyCheckin): boolean {
  if (c.status !== 'verified' || !c.courtId) return false;
  if (!c.access || !PASSPORT_ACCESS.has(c.access)) return false;
  if (!normalizeBorough(c.borough)) return false;
  if ((c.reasons ?? []).some((r) => NOT_FAIR.has(r))) return false;
  if (!/^\d{4}-\d{2}-\d{2}/.test(c.playedOn)) return false;
  return inSeasonOn({ seasonOpenMd: c.seasonOpenMd ?? null, seasonCloseMd: c.seasonCloseMd ?? null }, mdOf(c.playedOn));
}

/** Every borough's page, in the usual order, stamps oldest first. */
export function passportPages(
  checkins: readonly MyCheckin[],
  places: Partial<Record<Borough, number>> | null = null,
): PassportPage[] {
  const byBorough = new Map<Borough, Map<string, PassportStamp & { dayset: Set<string> }>>();
  for (const c of checkins) {
    if (!countsForPassport(c)) continue;
    const b = normalizeBorough(c.borough)!;
    const key = venueKey(c)!;
    const page = byBorough.get(b) ?? new Map();
    const s = page.get(key) ?? {
      key,
      courtId: c.courtId!,
      name: c.venueId && c.venueName ? c.venueName : c.courtName,
      firstOn: c.playedOn,
      days: 0,
      dayset: new Set<string>(),
    };
    s.dayset.add(c.playedOn);
    if (c.playedOn < s.firstOn) {
      s.firstOn = c.playedOn;
      s.courtId = c.courtId!;
    }
    page.set(key, s);
    byBorough.set(b, page);
  }
  return NYC_BOROUGHS.map((borough) => ({
    borough,
    stamps: [...(byBorough.get(borough)?.values() ?? [])]
      .map(({ dayset, ...s }) => ({ ...s, days: dayset.size }))
      .sort((a, b) => a.firstOn.localeCompare(b.firstOn) || a.name.localeCompare(b.name)),
    places: places ? (places[borough] ?? 0) : null,
  }));
}

/** "7 stamps in 3 boroughs", or the invitation before the first. */
export function passportSummary(pages: readonly PassportPage[]): string {
  const stamps = pages.reduce((n, p) => n + p.stamps.length, 0);
  const boroughs = pages.filter((p) => p.stamps.length).length;
  if (!stamps) return 'No stamps yet. Every public court you play adds one.';
  return `${stamps} ${stamps === 1 ? 'stamp' : 'stamps'} in ${boroughs} ${boroughs === 1 ? 'borough' : 'boroughs'}`;
}

/** "3 of 41 places" or "3 places" while the size is unknown. */
export function pageCountLine(p: PassportPage): string {
  const n = p.stamps.length;
  if (p.places === null || p.places < n) return `${n} ${n === 1 ? 'place' : 'places'}`;
  return `${n} of ${p.places} ${p.places === 1 ? 'place' : 'places'}`;
}

/** How many places each borough has to stamp (public catalog facts, no player data). */
export async function loadPassportPlaces(): Promise<Partial<Record<Borough, number>>> {
  const supabase = getSupabase();
  if (!supabase) return {};
  const { data, error } = await supabase.rpc('passport_places');
  if (error) throw new Error(error.message);
  const out: Partial<Record<Borough, number>> = {};
  for (const r of (data ?? []) as { borough: string; places: number }[]) {
    const b = normalizeBorough(r.borough);
    if (b) out[b] = r.places;
  }
  return out;
}
