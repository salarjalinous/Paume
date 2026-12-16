import { getSupabase } from "@/lib/supabase";
import type { CourtSurface } from "@/lib/courts/types";

import { cleanLoggedNote, type LoggedSession } from "./logged";

/**
 * Reads and writes `logged_sessions` (supabase/migrations/20261227000000_logged_sessions.sql).
 * RLS returns and changes only the signed-in player's own rows. The court and the month go
 * to the database only, never to analytics.
 */

type Row = {
  id: string;
  court_id: string;
  played_on: string | null;
  note: string | null;
  created_at: string;
  courts: {
    name: string;
    surfaces: CourtSurface[] | null;
    borough: string | null;
    venue_id: string | null;
    venues?: { name: string } | null;
  } | null;
};

export function rowToLogged(r: Row): LoggedSession {
  return {
    id: r.id,
    courtId: r.court_id,
    // The court can leave the public catalog (opted out, removed); the row stays on the record.
    courtName: r.courts?.name ?? "A court no longer listed",
    venueId: r.courts?.venue_id ?? null,
    venueName: r.courts?.venues?.name ?? null,
    surfaces: r.courts?.surfaces ?? [],
    borough: r.courts?.borough ?? null,
    playedOn: r.played_on,
    note: r.note,
    createdAt: r.created_at,
  };
}

/** Why a log did not go through, in words for the player. */
export class LogError extends Error {
  constructor(
    message: string,
    readonly code: "limit" | "court" | "other",
  ) {
    super(message);
  }
}

function client() {
  const supabase = getSupabase();
  if (!supabase) throw new LogError("Adding courts needs an account.", "other");
  return supabase;
}

/** The signed-in player's logged sessions, newest first. Empty without a backend. */
export async function loadLogged(): Promise<LoggedSession[]> {
  const supabase = getSupabase();
  if (!supabase) return [];
  const { data, error } = await supabase
    .from("logged_sessions")
    .select(
      "id, court_id, played_on, note, created_at, courts(name, surfaces, borough, venue_id, venues(name))",
    )
    .order("created_at", { ascending: false })
    .limit(1000);
  if (error) throw new Error(error.message);
  return ((data ?? []) as unknown as Row[]).map(rowToLogged);
}

/** Logs one session. Logging the same court and month again is a no-op. */
export async function addLogged(
  courtId: string,
  playedOn: string | null,
  note: string | null = null,
): Promise<void> {
  const { error } = await client()
    .from("logged_sessions")
    .insert({
      court_id: courtId,
      played_on: playedOn,
      note: cleanLoggedNote(note),
    });
  if (!error || error.code === "23505") return;
  // 54000: the daily limit (bump_rate). 23514 or 42501: a court that cannot be logged, or a future month.
  if (error.code === "54000")
    throw new LogError(
      "You have added a lot of courts today. Try again tomorrow.",
      "limit",
    );
  if (error.code === "23514" || error.code === "42501")
    throw new LogError("This court cannot be added to your record.", "court");
  throw new LogError(
    "Could not add it. Check your connection and try again.",
    "other",
  );
}

/** Removes these logged rows (every row behind one place in Stadium). */
export async function removeLogged(ids: readonly string[]): Promise<void> {
  if (!ids.length) return;
  const { error } = await client()
    .from("logged_sessions")
    .delete()
    .in("id", [...ids]);
  if (error) throw new Error(error.message);
}
