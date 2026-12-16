import type { CourtHours } from '@/lib/courts/hours';
import { getSupabase } from '@/lib/supabase';

/** Ids per request: short enough for a URL. */
export const HOURS_IDS_PER_CALL = 100;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Opening hours read this session, by court id; null means the court has none (unknown).
 * Hours are public venue facts that change a few times a year, so one read a session is
 * enough.
 */
const known = new Map<string, CourtHours | null>();

export function clearCourtHoursForTests() {
  known.clear();
}

/**
 * Adds `hours` to courts, from `courts.hours` (public column, RLS applies: only courts
 * the client may read come back). One request per 100 courts not read yet this session.
 * Hours only improve the open line, so a failed read leaves the courts as they are and
 * never fails the load. Sample courts (non-UUID ids) keep their own hours.
 */
export async function withHours<T extends { id: string; hours?: CourtHours | null }>(courts: T[]): Promise<T[]> {
  const supabase = getSupabase();
  if (!supabase || courts.length === 0) return courts;
  const missing = [...new Set(courts.map((c) => c.id))].filter((id) => UUID.test(id) && !known.has(id));
  try {
    for (let i = 0; i < missing.length; i += HOURS_IDS_PER_CALL) {
      const chunk = missing.slice(i, i + HOURS_IDS_PER_CALL);
      const { data, error } = await supabase.from('courts').select('id, hours').in('id', chunk);
      if (error) break;
      for (const id of chunk) known.set(id, null);
      for (const r of (data ?? []) as { id: string; hours: CourtHours | null }[]) known.set(r.id, r.hours ?? null);
    }
  } catch {
    // No hours this time; the open line falls back to status and season.
  }
  return courts.map((c) => (known.has(c.id) ? { ...c, hours: known.get(c.id) ?? null } : c));
}
