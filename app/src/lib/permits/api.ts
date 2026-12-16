import { getSupabase } from '@/lib/supabase';

import type { PermitEntry } from './permits';

/**
 * permit_wallet reads and writes (supabase/migrations/20261228400000_alerts_permits.sql). Own
 * row only (RLS). Only the expiry date is ever sent: no permit number, no photo.
 */

function client() {
  const supabase = getSupabase();
  if (!supabase) throw new Error('Accounts are not set up in this build.');
  return supabase;
}

export async function loadPermit(): Promise<PermitEntry | null> {
  const { data, error } = await client().from('permit_wallet').select('expires_on, reminded_for').maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;
  const row = data as { expires_on: string; reminded_for: string | null };
  return { expiresOn: row.expires_on, remindedFor: row.reminded_for };
}

/** Saves the expiry: updates the player's row, or makes it. */
export async function savePermit(userId: string, expiresOn: string): Promise<void> {
  const supabase = client();
  const updated = await supabase
    .from('permit_wallet')
    .update({ expires_on: expiresOn })
    .eq('user_id', userId)
    .select('user_id');
  if (updated.error) throw new Error(updated.error.message);
  if ((updated.data ?? []).length > 0) return;
  const inserted = await supabase.from('permit_wallet').insert({ user_id: userId, expires_on: expiresOn });
  if (inserted.error) throw new Error(inserted.error.message);
}

export async function removePermit(userId: string): Promise<void> {
  const { error } = await client().from('permit_wallet').delete().eq('user_id', userId);
  if (error) throw new Error(error.message);
}
