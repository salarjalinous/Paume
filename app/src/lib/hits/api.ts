import { track } from '@/lib/analytics';
import { getSupabase } from '@/lib/supabase';

import { isHitCode, type CourtHours, type HitLevel, type PlanCourtFacts } from './planner';

/**
 * Plan a hit, client side (docs/specs/hits.md section 5). Every read and write goes through
 * a database function; the tables are readable only by the host and joined players. The app
 * sends no coordinates for any of it, and analytics carry no court, time or code.
 */

export type HitStatus = 'open' | 'cancelled';
export type HitRole = 'host' | 'in' | 'out' | null;

/** What anyone with the link sees (hit_preview). */
export type HitPreview = {
  code: string;
  status: HitStatus;
  startsAt: Date;
  durationMin: number;
  spots: number;
  spotsLeft: number;
  level: string | null;
  courtId: string;
  courtName: string;
  venueName: string | null;
  borough: string | null;
  hostUsername: string | null;
};

/** The preview plus the caller's answer; the host and players also get the note and who is in (hit_view). */
export type HitView = HitPreview & {
  role: HitRole;
  joinable: boolean;
  note: string | null;
  players: { username: string; host: boolean }[] | null;
};

export type MyHit = {
  code: string;
  status: HitStatus;
  startsAt: Date;
  durationMin: number;
  courtId: string;
  courtName: string;
  venueName: string | null;
  role: 'host' | 'in';
  spots: number;
  playersIn: number;
};

type PreviewRow = {
  code: string;
  status: HitStatus;
  starts_at: string;
  duration_min: number;
  spots: number;
  spots_left: number;
  level: string | null;
  court_id: string;
  court_name: string;
  venue_name: string | null;
  borough: string | null;
  host_username: string | null;
  role?: HitRole;
  joinable?: boolean;
  note?: string | null;
  players?: { username: string; host: boolean }[];
};

export function rowToHit(r: PreviewRow): HitView {
  return {
    code: r.code,
    status: r.status,
    startsAt: new Date(r.starts_at),
    durationMin: r.duration_min,
    spots: r.spots,
    spotsLeft: r.spots_left,
    level: r.level,
    courtId: r.court_id,
    courtName: r.court_name,
    venueName: r.venue_name,
    borough: r.borough,
    hostUsername: r.host_username,
    role: r.role ?? null,
    joinable: r.joinable ?? (r.status === 'open' && r.spots_left > 0),
    note: r.note ?? null,
    players: r.players ?? null,
  };
}

export class HitError extends Error {
  constructor(
    message: string,
    readonly kind: 'offline' | 'gate' | 'rejected',
  ) {
    super(message);
  }
}

/** Server messages are written for players already; a few codes get plainer words. */
export function hitErrorMessage(error: { message?: string; code?: string } | null | undefined): HitError {
  const message = error?.message ?? '';
  if (/18\+ and accepted terms/.test(message)) {
    return new HitError('Plan and join hits after you confirm your age and accept the community terms.', 'gate');
  }
  if (/sign in first/.test(message)) return new HitError('Sign in to plan or join a hit.', 'gate');
  if (error?.code === 'PGRST202' || error?.code === '42883') {
    return new HitError('Hits open soon. Thanks for trying.', 'rejected');
  }
  if (/^(This|That|Pick|Start|Play for|Invite|Keep|Only|You|Too many)/.test(message)) {
    return new HitError(message, 'rejected');
  }
  return new HitError('That did not go through. Check your connection and try again.', 'offline');
}

function db() {
  const supabase = getSupabase();
  if (!supabase) throw new HitError('Hits need an account and a connection.', 'offline');
  return supabase;
}

/** Court facts the planner warns from: status, season and opening hours. */
export async function loadPlanFacts(courtId: string): Promise<PlanCourtFacts | null> {
  const supabase = getSupabase();
  if (!supabase) return null;
  const { data, error } = await supabase
    .from('courts')
    .select('status, season_open_md, season_close_md, hours')
    .eq('id', courtId)
    .maybeSingle();
  if (error || !data) return null;
  const row = data as { status: string; season_open_md: number | null; season_close_md: number | null; hours: CourtHours | null };
  return { status: row.status, seasonOpenMd: row.season_open_md, seasonCloseMd: row.season_close_md, hours: row.hours };
}

export type NewHit = {
  courtId: string;
  startsAt: Date;
  durationMin: number;
  spots: number;
  level: HitLevel | null;
  note: string | null;
};

/** Plans a hit and returns its code. */
export async function createHit(h: NewHit): Promise<string> {
  const { data, error } = await db().rpc('create_hit', {
    p_court_id: h.courtId,
    p_starts_at: h.startsAt.toISOString(),
    p_duration_min: h.durationMin,
    p_spots: h.spots,
    p_level: h.level,
    p_note: h.note?.trim() || null,
  });
  if (error || typeof data !== 'string') throw hitErrorMessage(error);
  // How many and how long only: never the court, the time or the code.
  track('hit_planned', { spots: h.spots, duration_min: h.durationMin });
  return data;
}

/**
 * The hit behind a link, as the caller may see it: hit_view when signed in, hit_preview
 * otherwise. Null for a dead link (unknown, expired, blocked, or a court no longer public).
 */
export async function loadHit(code: string, signedIn: boolean): Promise<HitView | null> {
  if (!isHitCode(code)) return null;
  const { data, error } = await db().rpc(signedIn ? 'hit_view' : 'hit_preview', { p_code: code });
  if (error) throw hitErrorMessage(error);
  return data ? rowToHit(data as PreviewRow) : null;
}

export async function answerHit(code: string, answer: 'in' | 'out'): Promise<void> {
  const { error } = await db().rpc(answer === 'in' ? 'join_hit' : 'leave_hit', { p_code: code });
  if (error) throw hitErrorMessage(error);
  track('hit_answered', { answer });
}

export async function cancelHit(code: string): Promise<void> {
  const { error } = await db().rpc('cancel_hit', { p_code: code });
  if (error) throw hitErrorMessage(error);
}

/**
 * The host takes a player out of their hit (remove_hit_player). The player cannot say they are
 * in again, gets no reminder, and is not told.
 */
export async function removeHitPlayer(code: string, username: string): Promise<void> {
  const { error } = await db().rpc('remove_hit_player', { p_code: code, p_username: username });
  if (error) throw hitErrorMessage(error);
}

/**
 * Reports a hit (report_hit): the host by default, or one of its players. The server records the
 * court, the time and the hit's own note for moderators, so nothing typed here stands in for it.
 * Works for 7 days after the start for the host and anyone who answered, even once the link is
 * dead. The server answers the same whether or not the report was filed.
 */
export async function reportHit(code: string, reason: string, username?: string | null): Promise<void> {
  const { error } = await db().rpc('report_hit', { p_code: code, p_reason: reason, p_username: username ?? null });
  if (error) {
    if (/too many report/.test(error.message))
      throw new HitError('You have sent a lot of reports today. Email hello@playpaume.com if it is urgent.', 'rejected');
    throw hitErrorMessage(error);
  }
}

type MyHitRow = {
  code: string;
  status: HitStatus;
  starts_at: string;
  duration_min: number;
  court_id: string;
  court_name: string;
  venue_name: string | null;
  role: 'host' | 'in';
  spots: number;
  players_in: number;
};

/** Upcoming hits you host or are in, soonest first. Empty without a backend. */
export async function loadMyHits(): Promise<MyHit[]> {
  const supabase = getSupabase();
  if (!supabase) return [];
  const { data, error } = await supabase.rpc('my_hits');
  if (error) throw hitErrorMessage(error);
  return ((data ?? []) as MyHitRow[]).map((r) => ({
    code: r.code,
    status: r.status,
    startsAt: new Date(r.starts_at),
    durationMin: r.duration_min,
    courtId: r.court_id,
    courtName: r.court_name,
    venueName: r.venue_name,
    role: r.role,
    spots: r.spots,
    playersIn: r.players_in,
  }));
}

/** Usernames of the other players of a hit this check-in followed, or [] (played_with). */
export async function loadPlayedWith(checkinId: string): Promise<string[]> {
  const supabase = getSupabase();
  if (!supabase) return [];
  const { data, error } = await supabase.rpc('played_with', { p_checkin_id: checkinId });
  if (error) return [];
  return ((data ?? []) as { username: string }[]).map((r) => r.username);
}
