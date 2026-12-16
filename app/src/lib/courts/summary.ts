import type { HourLevel } from '@/components/busyness/busy-histogram';
import type { LeadChoice, WaitChoice } from '@/lib/ratings/meters';
import type { CourtSurface } from '@/lib/courts/types';
import { formatRecency } from '@/lib/time/recency';

/** Aggregate opinions about one court, from server views. Every figure carries its count. */
export type MeterSummary = { id: string; label: string; mean: number; n: number };

/** The most common wait players reported, with its count out of everyone who answered. */
export type WaitSummary = { top: WaitChoice; count: number; n: number };

/** The most common booking lead time at a paid court, out of everyone who answered (3 or more). */
export type LeadSummary = { top: LeadChoice; count: number; n: number };

/** The surface meter for one surface played at a multi-surface venue (3 answers or more). */
export type SurfaceSummary = { surface: CourtSurface; mean: number; n: number };

export type CourtSummaryData = {
  score: number | null;
  scorePlayers: number;
  /** The score rests on 10 to 24 players: shown flagged new, kept off the citywide list. */
  scoreNew: boolean;
  lastRatedAt: string | null;
  yourRank: number | null;
  /** Counted ratings in the last 12 months. */
  ratings: number;
  meters: MeterSummary[];
  wait: WaitSummary | null;
  /** Typical lead time at paid courts, once 3 players answered. */
  leadTime: LeadSummary | null;
  /** Surface per surface played, where players said which one. */
  surfaces: SurfaceSummary[];
  /** Live reports in the last 45 minutes, or null when there are none. */
  live: { free: number; total: number; reports: number; minutes: number } | null;
  /** Typical busyness for today's weekday, hours withheld under the k threshold. */
  typical: { dayLabel: string; hours: HourLevel[] } | null;
};

export const EMPTY_SUMMARY: CourtSummaryData = {
  score: null,
  scorePlayers: 0,
  scoreNew: false,
  lastRatedAt: null,
  yourRank: null,
  ratings: 0,
  meters: [],
  wait: null,
  leadTime: null,
  surfaces: [],
  live: null,
  typical: null,
};

/** Meters with too few ratings are not shown at all (docs/specs/ratings.md section 5). */
export const MIN_METER_RATINGS = 3;

export function shownMeters(meters: readonly MeterSummary[]): MeterSummary[] {
  return meters.filter((m) => m.n >= MIN_METER_RATINGS);
}

/** "37 ratings in the last year, latest 3 days ago" (Rule 2: counts and recency, never fact). */
export function ratingsLine(ratings: number, lastRatedAt: string | null, now?: Date): string {
  const count = `${ratings} ${ratings === 1 ? 'rating' : 'ratings'} in the last year`;
  return lastRatedAt ? `${count}, latest ${formatRecency(lastRatedAt, now)}` : count;
}
