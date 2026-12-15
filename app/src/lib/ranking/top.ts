import type { CourtSurface } from '@/lib/courts/types';
import { getSupabase } from '@/lib/supabase';

/** A court's players' score, as clients may read it: only with 10 players or more (RLS). */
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
  score: number | string;
  players: number;
  courts: { name: string; surfaces: CourtSurface[] | null; borough: string | null } | null;
};

/**
 * Highest scored public courts, best first (docs/specs/ranking.md section 3). Scores are
 * computed nightly from everyone's rankings; the server hides courts under 10 players and
 * private courts. Returns [] without a backend or when the call fails.
 */
export async function loadTopCourts(limit = 20): Promise<TopCourt[]> {
  const supabase = getSupabase();
  if (!supabase) return [];
  try {
    const { data, error } = await supabase
      .from('court_scores')
      .select('court_id, score, players, courts(name, surfaces, borough)')
      .order('score', { ascending: false })
      .limit(limit);
    if (error || !data) return [];
    return (data as unknown as Row[])
      .filter((r) => r.courts && r.players >= 10)
      .map((r) => ({
        courtId: r.court_id,
        name: r.courts!.name,
        surfaces: r.courts!.surfaces ?? ['unknown'],
        borough: r.courts!.borough,
        score: Number(r.score),
        players: r.players,
      }));
  } catch {
    return [];
  }
}
