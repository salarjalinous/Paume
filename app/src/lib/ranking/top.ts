import type { CourtSurface } from '@/lib/courts/types';
import { getSupabase } from '@/lib/supabase';

/** A court on the citywide list: a players' score from 25 players or more. */
export type TopCourt = {
  courtId: string;
  name: string;
  surfaces: CourtSurface[];
  borough: string | null;
  score: number;
  players: number;
};

type Row = {
  court_id: string;
  name: string;
  surfaces: CourtSurface[] | null;
  borough: string | null;
  score: number | string;
  players: number;
};

/** Players needed for the citywide list (docs/specs/ranking.md section 3). The server enforces it. */
export const MIN_TOP_PLAYERS = 25;

/**
 * Highest scored public courts, best first (docs/specs/ranking.md section 3). Scores are
 * computed nightly from everyone's rankings; `top_courts` lists only courts with 25
 * players or more, and never private courts. Returns [] without a backend or when the
 * call fails.
 */
export async function loadTopCourts(limit = 20): Promise<TopCourt[]> {
  const supabase = getSupabase();
  if (!supabase) return [];
  try {
    const { data, error } = await supabase.rpc('top_courts', { p_limit: limit });
    if (error || !data) return [];
    return (data as Row[])
      .filter((r) => r.players >= MIN_TOP_PLAYERS)
      .map((r) => ({
        courtId: r.court_id,
        name: r.name,
        surfaces: r.surfaces ?? ['unknown'],
        borough: r.borough,
        score: Number(r.score),
        players: r.players,
      }));
  } catch {
    return [];
  }
}
