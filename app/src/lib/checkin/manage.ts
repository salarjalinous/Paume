import { invalidate } from '@/lib/data/refresh';
import type { CourtSurface } from '@/lib/courts/types';
import { getSupabase } from '@/lib/supabase';

/**
 * The player's own changes to a check-in after it is recorded (docs/specs/checkin.md section 6):
 * delete a wrong one, and say which surface was played at a mixed venue. Both go through
 * database functions that act only on the caller's own check-ins; points and status are
 * never written by the app.
 */

export type DeleteResult = { pointsRemoved: number; ratingsWithdrawn: number; unranked: boolean };

function db() {
  const supabase = getSupabase();
  if (!supabase) throw new Error('Sign in first.');
  return supabase;
}

/** Server messages are written for players; anything else reads as a connection problem. */
export function manageError(message: string): string {
  if (/3 check-ins a week|not on your record|not played here|30 days after|a lot of changes/.test(message)) return message;
  return 'That did not go through. Check your connection and try again.';
}

/** Deletes one of the caller's check-ins (delete_checkin): its points come off, its rating is withdrawn. */
export async function deleteCheckin(checkinId: string): Promise<DeleteResult> {
  const { data, error } = await db().rpc('delete_checkin', { p_checkin_id: checkinId });
  if (error) throw new Error(manageError(error.message));
  const r = (data ?? {}) as { points_removed?: number; ratings_withdrawn?: number; unranked?: boolean };
  // Home, Stadium, the check-ins list, the court page and the ranked list all read it.
  invalidate('checkins', 'court-summary', 'ranking');
  return { pointsRemoved: r.points_removed ?? 0, ratingsWithdrawn: r.ratings_withdrawn ?? 0, unranked: !!r.unranked };
}

/** What the result screen asks: the venue's surfaces when it has more than one family, else none. */
export type SurfaceForm = { choices: CourtSurface[]; played: CourtSurface | null };

export async function loadSurfaceForm(checkinId: string): Promise<SurfaceForm | null> {
  const supabase = getSupabase();
  if (!supabase) return null;
  const { data, error } = await supabase.rpc('checkin_surface_form', { p_checkin_id: checkinId });
  if (error || !data) return null;
  const f = data as { choices?: CourtSurface[] | null; played?: CourtSurface | null };
  return { choices: f.choices ?? [], played: f.played ?? null };
}

export async function setCheckinSurface(checkinId: string, surface: CourtSurface): Promise<void> {
  const { error } = await db().rpc('set_checkin_surface', { p_checkin_id: checkinId, p_surface: surface });
  if (error) throw new Error(manageError(error.message));
  invalidate('checkins');
}
