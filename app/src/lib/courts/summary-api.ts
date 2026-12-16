import { EMPTY_SUMMARY, type CourtSummaryData, type MeterSummary, type WaitSummary } from '@/lib/courts/summary';
import { SCALE_METERS, WAIT_CHOICES, type WaitChoice } from '@/lib/ratings/meters';
import { getSupabase } from '@/lib/supabase';

/** Shape returned by the `court_summary` Postgres function (supabase/migrations/20261224200000_score_integrity.sql). */
export type CourtSummaryRow = {
  ratings?: number;
  last_rated_on?: string | null;
  meters?: { id: string; mean: number; n: number }[];
  wait?: Partial<Record<WaitChoice | 'n', number>> | null;
  score?: number | null;
  score_players?: number;
  score_new?: boolean;
  your_rank?: number | null;
};

const LABELS = new Map(SCALE_METERS.map((m) => [m.id as string, m.label]));

function toWait(w: CourtSummaryRow['wait']): WaitSummary | null {
  if (!w || !w.n) return null;
  let top: WaitChoice | null = null;
  for (const c of WAIT_CHOICES) {
    if ((w[c] ?? 0) > 0 && (top === null || (w[c] ?? 0) > (w[top] ?? 0))) top = c;
  }
  return top ? { top, count: w[top] ?? 0, n: w.n } : null;
}

/** Maps the server row to what the court page renders. Unknown meters are left out. */
export function toCourtSummary(row: CourtSummaryRow | null | undefined): CourtSummaryData | null {
  if (!row) return null;
  const meters: MeterSummary[] = (row.meters ?? [])
    .filter((m) => LABELS.has(m.id) && typeof m.mean === 'number' && typeof m.n === 'number')
    .map((m) => ({ id: m.id, label: LABELS.get(m.id)!, mean: Number(m.mean), n: m.n }));
  return {
    ...EMPTY_SUMMARY,
    score: row.score == null ? null : Number(row.score),
    scorePlayers: row.score_players ?? 0,
    scoreNew: row.score_new === true,
    // A New York day; noon local time keeps "today" and "yesterday" right.
    lastRatedAt: row.last_rated_on ? `${row.last_rated_on}T12:00:00` : null,
    yourRank: row.your_rank ?? null,
    ratings: row.ratings ?? 0,
    meters,
    wait: toWait(row.wait),
  };
}

/**
 * Loads a court page's opinions in one call. Works signed out (aggregates of public courts only).
 * Returns null without a backend or when the call fails; the page keeps its empty states.
 */
export async function loadCourtSummary(courtId: string): Promise<CourtSummaryData | null> {
  const supabase = getSupabase();
  if (!supabase) return null;
  const { data, error } = await supabase.rpc('court_summary', { p_court_id: courtId });
  if (error) return null;
  return toCourtSummary(data as CourtSummaryRow | null);
}
