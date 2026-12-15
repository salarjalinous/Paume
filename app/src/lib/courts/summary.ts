import type { HourLevel } from '@/components/busyness/busy-histogram';

/** Aggregate opinions about one court, from server views. Every figure carries its count. */
export type MeterSummary = { id: string; label: string; mean: number; n: number };

export type CourtSummaryData = {
  score: number | null;
  scorePlayers: number;
  lastRatedAt: string | null;
  yourRank: number | null;
  meters: MeterSummary[];
  /** Live reports in the last 45 minutes, or null when there are none. */
  live: { free: number; total: number; reports: number; minutes: number } | null;
  /** Typical busyness for today's weekday, hours withheld under the k threshold. */
  typical: { dayLabel: string; hours: HourLevel[] } | null;
};

export const EMPTY_SUMMARY: CourtSummaryData = {
  score: null,
  scorePlayers: 0,
  lastRatedAt: null,
  yourRank: null,
  meters: [],
  live: null,
  typical: null,
};

/** Meters with too few ratings are not shown at all (docs/specs/ratings.md section 5). */
export const MIN_METER_RATINGS = 3;

export function shownMeters(meters: readonly MeterSummary[]): MeterSummary[] {
  return meters.filter((m) => m.n >= MIN_METER_RATINGS);
}
