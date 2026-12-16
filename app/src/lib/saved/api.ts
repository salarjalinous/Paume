import { getSupabase } from '@/lib/supabase';

import { cleanNote, type SavedCourt, type SavedKind } from './saved';

/**
 * Reads and writes `saved_courts` (supabase/migrations/20261225100000_saved_courts.sql).
 * RLS returns and changes only the signed-in player's own rows. Nothing here goes to
 * analytics: a list of courts a player cares about can reveal their home courts.
 */

type Row = {
  court_id: string;
  kind: SavedKind;
  note: string | null;
  created_at: string;
  courts: { venue_id: string | null } | null;
};

export function rowToSaved(r: Row): SavedCourt {
  return {
    courtId: r.court_id,
    kind: r.kind,
    note: r.note,
    createdAt: r.created_at,
    venueId: r.courts?.venue_id ?? null,
  };
}

function client() {
  const supabase = getSupabase();
  if (!supabase) throw new Error('Saving courts needs an account.');
  return supabase;
}

/** The signed-in player's saved courts. Empty without a backend. */
export async function loadSaved(): Promise<SavedCourt[]> {
  const supabase = getSupabase();
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('saved_courts')
    .select('court_id, kind, note, created_at, courts(venue_id)')
    .order('created_at', { ascending: false })
    .limit(500);
  if (error) throw new Error(error.message);
  return ((data ?? []) as unknown as Row[]).map(rowToSaved);
}

/** Saves one court row to a list. Saving it again is a no-op. */
export async function addSaved(courtId: string, kind: SavedKind, note: string | null = null): Promise<void> {
  const { error } = await client().from('saved_courts').insert({ court_id: courtId, kind, note: cleanNote(note) });
  // 23505: already saved (another screen or phone got there first).
  if (error && error.code !== '23505') throw new Error(error.message);
}

/** Takes these court rows (a court and its venue's rows) off a list. */
export async function removeSaved(courtIds: readonly string[], kind: SavedKind): Promise<void> {
  if (!courtIds.length) return;
  const { error } = await client().from('saved_courts').delete().eq('kind', kind).in('court_id', [...courtIds]);
  if (error) throw new Error(error.message);
}

/** Sets the note on every saved row of these court rows. */
export async function setSavedNote(courtIds: readonly string[], note: string | null): Promise<void> {
  if (!courtIds.length) return;
  const { error } = await client().from('saved_courts').update({ note: cleanNote(note) }).in('court_id', [...courtIds]);
  if (error) throw new Error(error.message);
}
