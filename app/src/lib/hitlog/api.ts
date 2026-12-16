import { getSupabase } from '@/lib/supabase';

import { rowToHitLog, type HitLog, type HitLogDraft, type HitLogRow } from './hitlog';

/**
 * Reads and writes the hit log (supabase/migrations/20261228300000_hit_log.sql). Every call
 * acts as the signed-in player on their own check-ins only. Nothing here goes to analytics.
 */

/** Why a save did not go through, in words for the player. */
export class HitLogError extends Error {}

export function hitLogErrorMessage(message: string): string {
  if (/friends who follow you back/.test(message)) return 'Only friends who follow you back can be tagged.';
  if (/18\+ and accepted terms/.test(message)) return 'Tagging friends needs a confirmed age and the community terms.';
  if (/singles has one partner/.test(message)) return 'Singles has one partner.';
  if (/at most 3 partners/.test(message)) return 'Doubles has three other players at most.';
  if (/first names/.test(message)) return 'Names are first names only.';
  if (/too many hit_log attempts/.test(message)) return 'That is a lot of saves for now. Try again later.';
  if (/verified or pending/.test(message)) return 'Only a confirmed or pending check-in takes a hit log.';
  return 'Could not save it. Check your connection and try again.';
}

/** The signed-in player's hit logs, newest check-in first. Empty without a backend. */
export async function loadMyHitLogs(): Promise<HitLog[]> {
  const supabase = getSupabase();
  if (!supabase) return [];
  const { data, error } = await supabase.rpc('my_hit_logs');
  if (error) throw new Error(error.message);
  return ((data ?? []) as HitLogRow[]).map(rowToHitLog);
}

/** Saves the log on one of the player's check-ins. An empty draft removes it. */
export async function saveHitLog(checkinId: string, d: HitLogDraft): Promise<void> {
  const supabase = getSupabase();
  if (!supabase) throw new HitLogError('The hit log needs an account.');
  const { error } = await supabase.rpc('save_hit_log', {
    p_checkin_id: checkinId,
    p_format: d.format,
    p_score: d.score.trim() || null,
    p_notes: d.notes.trim() || null,
    p_partners: d.partners,
    p_names: d.names.map((n) => n.trim()).filter(Boolean),
  });
  if (error) throw new HitLogError(hitLogErrorMessage(error.message));
}

/** Removes the log on one check-in (RLS: own rows only). */
export async function deleteHitLog(checkinId: string): Promise<void> {
  const supabase = getSupabase();
  if (!supabase) return;
  const { error } = await supabase.from('hit_logs').delete().eq('checkin_id', checkinId);
  if (error) throw new HitLogError(hitLogErrorMessage(error.message));
}
