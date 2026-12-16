import { invalidate } from '@/lib/data/refresh';
import { getSupabase } from '@/lib/supabase';

export type RateResult = { ok: true } | { ok: false; reason: 'unavailable' | 'rejected'; message: string };

/** Postgres and PostgREST codes for a function that does not exist yet. */
const MISSING_FUNCTION = new Set(['PGRST202', '42883']);

/**
 * Sends a rating through `rate_court` (docs/specs/ratings.md section 3). The server checks
 * that the check-in is the caller's, verified, and at most 48 hours old (Rule 3), and
 * applies the rate limits. The client never writes ratings directly.
 */
export async function rateCourt(checkinId: string, meters: Record<string, unknown>): Promise<RateResult> {
  const supabase = getSupabase();
  if (!supabase) return { ok: false, reason: 'unavailable', message: 'Ratings need an account and a connection.' };
  const { error } = await supabase.rpc('rate_court', { p_checkin_id: checkinId, p_meters: meters });
  if (!error) {
    // The court page's meters and counts include this rating now.
    invalidate('court-summary');
    return { ok: true };
  }
  if (error.code && MISSING_FUNCTION.has(error.code)) {
    return { ok: false, reason: 'unavailable', message: 'Ratings open soon. Thanks for trying.' };
  }
  return { ok: false, reason: 'rejected', message: error.message };
}
