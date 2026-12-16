import type { MyCheckin } from '@/lib/checkin/mine';
import { surfaceFamily, type CourtAccess, type SurfaceFamily } from '@/lib/courts/types';
import { NYC_BOROUGHS, normalizeBorough, venueKey, type Borough } from '@/lib/goals/goals';
import type { HitLog } from '@/lib/hitlog/hitlog';

/**
 * Year in review (docs/specs/hit-log.md, "Year in review"): one calendar year of the player's
 * own verified check-ins, in New York dates. Computed on the phone, shown only to the player,
 * and shared only as the card they choose to send (counts, no times, no coordinates). A venue
 * counts once, as everywhere in Stadium. Pure functions.
 */

export type YearReview = {
  year: number;
  checkins: number;
  /** Distinct days with a verified check-in. */
  days: number;
  courts: number;
  /** Places first played this year (never before, on this account). */
  newCourts: number;
  surfaces: SurfaceFamily[];
  boroughs: Borough[];
  /** The longest run of consecutive weeks (Monday to Sunday) with a check-in, inside the year. */
  longestStreak: number;
  mostPlayed: { name: string; days: number; access: CourtAccess | null } | null;
  /** Distinct friends tagged in the hit log this year. */
  partners: number;
  doubles: number;
};

const FAMILY_ORDER: SurfaceFamily[] = ['hard', 'clay', 'grass', 'carpet'];

const yearOf = (playedOn: string): number | null => {
  const m = /^(\d{4})-\d{2}-\d{2}/.exec(playedOn);
  return m ? Number(m[1]) : null;
};

/** Years with at least one verified check-in, newest first. */
export function reviewYears(checkins: readonly MyCheckin[]): number[] {
  const ys = new Set<number>();
  for (const c of checkins) {
    if (c.status !== 'verified' || !c.courtId) continue;
    const y = yearOf(c.playedOn);
    if (y !== null) ys.add(y);
  }
  return [...ys].sort((a, b) => b - a);
}

/** Days since 1970-01-01 for a "YYYY-MM-DD" date, in UTC so no zone or DST shifts it. */
function dayNumber(iso: string): number {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return Math.floor(Date.UTC(y, m - 1, d) / 86_400_000);
}

/** The Monday-based week number of a date (1970-01-01 was a Thursday). */
function weekNumber(iso: string): number {
  return Math.floor((dayNumber(iso) + 3) / 7);
}

/** Longest run of consecutive weeks among the given dates. */
export function longestWeekRun(dates: readonly string[]): number {
  const weeks = [...new Set(dates.map(weekNumber))].sort((a, b) => a - b);
  let best = 0;
  let run = 0;
  let prev: number | null = null;
  for (const w of weeks) {
    run = prev !== null && w === prev + 1 ? run + 1 : 1;
    best = Math.max(best, run);
    prev = w;
  }
  return best;
}

export function yearReview(checkins: readonly MyCheckin[], logs: readonly HitLog[], year: number): YearReview {
  const verified = checkins.filter((c) => c.status === 'verified' && c.courtId);
  const firstPlayed = new Map<string, string>();
  for (const c of verified) {
    const k = venueKey(c);
    if (!k) continue;
    const prev = firstPlayed.get(k);
    if (!prev || c.playedOn < prev) firstPlayed.set(k, c.playedOn);
  }

  const inYear = verified.filter((c) => yearOf(c.playedOn) === year);
  const days = new Set<string>();
  const places = new Map<string, { name: string; days: Set<string>; access: CourtAccess | null; last: string }>();
  const families = new Set<SurfaceFamily>();
  const boroughs = new Set<Borough>();
  for (const c of inYear) {
    days.add(c.playedOn);
    const k = venueKey(c)!;
    const p = places.get(k) ?? {
      name: c.venueId && c.venueName ? c.venueName : c.courtName,
      days: new Set<string>(),
      access: c.access ?? null,
      last: c.playedOn,
    };
    p.days.add(c.playedOn);
    if (c.playedOn >= p.last) {
      p.last = c.playedOn;
      // The row played most recently speaks for the place's access (a bubble over a park).
      p.access = c.access ?? p.access;
    }
    places.set(k, p);
    for (const s of c.surfaces) {
      const f = surfaceFamily(s);
      if (f) families.add(f);
    }
    const b = normalizeBorough(c.borough);
    if (b) boroughs.add(b);
  }

  let newCourts = 0;
  for (const k of places.keys()) {
    const first = firstPlayed.get(k);
    if (first && yearOf(first) === year) newCourts++;
  }

  const top = [...places.values()].sort(
    (a, b) => b.days.size - a.days.size || b.last.localeCompare(a.last) || a.name.localeCompare(b.name),
  )[0];

  const ids = new Set(inYear.map((c) => c.id));
  const partners = new Set<string>();
  let doubles = 0;
  for (const l of logs) {
    if (!ids.has(l.checkinId)) continue;
    for (const p of l.partners) partners.add(p);
    if (l.format === 'doubles') doubles++;
  }

  return {
    year,
    checkins: inYear.length,
    days: days.size,
    courts: places.size,
    newCourts,
    surfaces: FAMILY_ORDER.filter((f) => families.has(f)),
    boroughs: NYC_BOROUGHS.filter((b) => boroughs.has(b)),
    longestStreak: longestWeekRun([...days]),
    mostPlayed: top ? { name: top.name, days: top.days.size, access: top.access } : null,
    partners: partners.size,
    doubles,
  };
}

/**
 * Whether the share card may name the most played court, when the player asks it to. Only
 * a public, permit or pay and play place: a members club or a school never goes on an image
 * that travels (court rule 1).
 */
export function canShareMostPlayed(r: Pick<YearReview, 'mostPlayed'>): boolean {
  const a = r.mostPlayed?.access;
  return a === 'public' || a === 'permit' || a === 'pay_and_play';
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The figures, in the order the screen and the card show them. */
export function reviewFigures(r: YearReview): { label: string; value: string }[] {
  const rows = [
    { label: 'Courts', value: plural(r.courts, 'court') },
    { label: 'New courts', value: r.newCourts ? plural(r.newCourts, 'new court') : 'None new' },
    { label: 'Days on court', value: plural(r.days, 'day') },
    { label: 'Boroughs', value: r.boroughs.length ? r.boroughs.join(', ') : 'Outside the five' },
    {
      label: 'Surfaces',
      value: r.surfaces.length ? r.surfaces.map((s, i) => (i ? s : s[0].toUpperCase() + s.slice(1))).join(', ') : 'None yet',
    },
    { label: 'Longest streak', value: plural(r.longestStreak, 'week') },
  ];
  if (r.partners) rows.push({ label: 'Played with', value: plural(r.partners, 'friend') });
  if (r.doubles) rows.push({ label: 'Doubles', value: plural(r.doubles, 'doubles session') });
  return rows;
}
