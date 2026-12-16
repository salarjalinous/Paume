import {
  EMPTY_SUMMARY,
  type CourtSummaryData,
  type LeadSummary,
  type MeterSummary,
  type SurfaceSummary,
  type WaitSummary,
} from '@/lib/courts/summary';
import { SURFACE_LABELS, type CourtSurface } from '@/lib/courts/types';
import { LEAD_CHOICES, SCALE_METERS, WAIT_CHOICES, type LeadChoice, type WaitChoice } from '@/lib/ratings/meters';
import { getSupabase } from '@/lib/supabase';

/** Shape returned by `court_summary` and `venue_summary` (supabase/migrations/20261225000000_ratings_v2.sql). */
export type CourtSummaryRow = {
  ratings?: number;
  last_rated_on?: string | null;
  meters?: { id: string; mean: number; n: number }[];
  wait?: Partial<Record<WaitChoice | 'n', number>> | null;
  lead_time?: Partial<Record<LeadChoice | 'n', number>> | null;
  surfaces?: { surface: string; mean: number; n: number }[];
  score?: number | null;
  score_players?: number;
  score_new?: boolean;
  your_rank?: number | null;
};

const LABELS = new Map(SCALE_METERS.map((m) => [m.id as string, m.label]));

/** The most common answer and its count; ties go to the earlier choice. */
function topChoice<T extends string>(
  w: Partial<Record<T | 'n', number>> | null | undefined,
  choices: readonly T[],
): { top: T; count: number; n: number } | null {
  if (!w || !w.n) return null;
  let top: T | null = null;
  for (const c of choices) {
    if ((w[c] ?? 0) > 0 && (top === null || (w[c] ?? 0) > (w[top] ?? 0))) top = c;
  }
  return top ? { top, count: w[top] ?? 0, n: w.n } : null;
}

function toWait(w: CourtSummaryRow['wait']): WaitSummary | null {
  return topChoice(w, WAIT_CHOICES);
}

/** Typical lead time, shown once 3 players answered (the server withholds fewer). */
function toLead(w: CourtSummaryRow['lead_time']): LeadSummary | null {
  const t = topChoice(w, LEAD_CHOICES);
  return t && t.n >= 3 ? t : null;
}

function toSurfaces(rows: CourtSummaryRow['surfaces']): SurfaceSummary[] {
  return (rows ?? [])
    .filter((r) => r.surface in SURFACE_LABELS && r.surface !== 'unknown' && typeof r.mean === 'number' && r.n >= 3)
    .map((r) => ({ surface: r.surface as CourtSurface, mean: Number(r.mean), n: r.n }));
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
    leadTime: toLead(row.lead_time),
    surfaces: toSurfaces(row.surfaces),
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
