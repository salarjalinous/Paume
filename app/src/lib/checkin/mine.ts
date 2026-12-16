import { useEffect, useState } from 'react';

import { useSession } from '@/lib/auth/session';
import { useTopicVersion } from '@/lib/data/refresh';
import { surfaceFamily, type CourtAccess, type CourtSurface, type SurfaceFamily } from '@/lib/courts/types';
import { getSupabase } from '@/lib/supabase';

import { checkinSurfaces } from './surface';
import type { CheckinStatus } from './types';

export { checkinSurfaces };

/** One of the signed-in player's own check-ins, with the court's public name. */
export type MyCheckin = {
  id: string;
  courtId: string | null;
  courtName: string;
  /** The venue the court is a row of (a Parks site and its bubble), when it has one. */
  venueId?: string | null;
  venueName?: string | null;
  surfaces: CourtSurface[];
  borough: string | null;
  /** Court facts for NYC goals (lib/goals/goals.ts); absent on rows read before they were selected. */
  indoor?: boolean | null;
  lit?: boolean | null;
  access?: CourtAccess | null;
  /** Season start as month * 100 + day; with `indoor` it marks a winter bubble. */
  seasonOpenMd?: number | null;
  /** Season end as month * 100 + day, for the Court Passport's in-season check. */
  seasonCloseMd?: number | null;
  /** The server's reason codes (a no-points reason such as court_not_scoring lands here). */
  reasons?: string[];
  playedOn: string;
  checkedInAt: Date;
  status: CheckinStatus;
  hidden: boolean;
  /**
   * The surface played (`checkins.played_surface`): set from the court when its venue has one
   * surface family, else what the player picked; null at a mixed venue nobody answered.
   * Absent on rows read without it, which fall back to the court's surfaces.
   */
  playedSurface?: CourtSurface | null;
};

type Row = {
  id: string;
  court_id: string | null;
  played_on: string;
  checked_in_at: string;
  status: CheckinStatus;
  hide_from_activity: boolean;
  played_surface?: CourtSurface | null;
  reasons?: string[] | null;
  courts: {
    name: string;
    surfaces: CourtSurface[] | null;
    borough: string | null;
    venue_id?: string | null;
    venues?: { name: string } | null;
    indoor?: boolean | null;
    lit?: boolean | null;
    access?: CourtAccess | null;
    season_open_md?: number | null;
    season_close_md?: number | null;
  } | null;
};

export function rowToCheckin(r: Row): MyCheckin {
  return {
    id: r.id,
    courtId: r.court_id,
    // The court can leave the public catalog (opted out, removed); the check-in stays on the record.
    courtName: r.courts?.name ?? 'A court no longer listed',
    venueId: r.courts?.venue_id ?? null,
    venueName: r.courts?.venues?.name ?? null,
    surfaces: r.courts?.surfaces ?? [],
    borough: r.courts?.borough ?? null,
    indoor: r.courts?.indoor ?? null,
    lit: r.courts?.lit ?? null,
    access: r.courts?.access ?? null,
    seasonOpenMd: r.courts?.season_open_md ?? null,
    seasonCloseMd: r.courts?.season_close_md ?? null,
    reasons: r.reasons ?? [],
    playedOn: r.played_on,
    checkedInAt: new Date(r.checked_in_at),
    status: r.status,
    hidden: r.hide_from_activity,
    playedSurface: r.played_surface === undefined ? undefined : r.played_surface,
  };
}

/** Own check-ins only (RLS, which also hides deleted ones), verified and pending, newest first. */
export async function loadMyCheckins(): Promise<MyCheckin[]> {
  const supabase = getSupabase();
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('checkins')
    .select(
      'id, court_id, played_on, checked_in_at, status, hide_from_activity, played_surface, reasons, courts(name, surfaces, borough, venue_id, venues(name), indoor, lit, access, season_open_md, season_close_md)',
    )
    .in('status', ['verified', 'pending'])
    .order('checked_in_at', { ascending: false })
    .limit(500);
  if (error) throw new Error(error.message);
  return ((data ?? []) as unknown as Row[]).map(rowToCheckin);
}

export async function loadMyPoints(): Promise<number> {
  const supabase = getSupabase();
  if (!supabase) return 0;
  const { data, error } = await supabase.from('points_ledger').select('points');
  if (error) throw new Error(error.message);
  return ((data ?? []) as { points: number }[]).reduce((sum, r) => sum + r.points, 0);
}

/**
 * Stadium: the player's collection of courts, boroughs, and surfaces, from verified check-ins
 * only. A venue counts once: the Parks courts in July and the bubble over them in January
 * are one place played (docs/specs/courts-catalog.md section 5). Surfaces come from what was
 * played (checkinSurfaces), so a venue with hard courts and a clay bubble counts clay only
 * after a clay session.
 */
export type Stadium = {
  courts: number;
  boroughs: string[];
  surfaces: SurfaceFamily[];
  /** Most played courts first, for "Your courts". */
  favorites: { courtId: string; courtName: string; times: number; surfaces: CourtSurface[] }[];
};

const FAMILY_ORDER: SurfaceFamily[] = ['hard', 'clay', 'grass', 'carpet'];

export function buildStadium(checkins: readonly MyCheckin[]): Stadium {
  const verified = checkins.filter((c) => c.status === 'verified' && c.courtId);
  const byCourt = new Map<string, Stadium['favorites'][number]>();
  const boroughs = new Set<string>();
  const families = new Set<SurfaceFamily>();
  for (const c of verified) {
    const key = c.venueId ? `venue:${c.venueId}` : c.courtId!;
    const f = byCourt.get(key) ?? {
      courtId: c.courtId!,
      courtName: c.venueId && c.venueName ? c.venueName : c.courtName,
      times: 0,
      surfaces: [],
    };
    f.times++;
    const played = checkinSurfaces(c);
    for (const s of played) if (!f.surfaces.includes(s)) f.surfaces.push(s);
    byCourt.set(key, f);
    if (c.borough) boroughs.add(c.borough);
    for (const s of played) {
      const fam = surfaceFamily(s);
      if (fam) families.add(fam);
    }
  }
  return {
    courts: byCourt.size,
    boroughs: [...boroughs].sort(),
    surfaces: FAMILY_ORDER.filter((f) => families.has(f)),
    favorites: [...byCourt.values()].sort((a, b) => b.times - a.times || a.courtName.localeCompare(b.courtName)),
  };
}

export type MyRecord =
  | { mode: 'loading' }
  | { mode: 'signed-out' }
  | { mode: 'mine'; checkins: MyCheckin[]; points: number; error: string | null };

type Loaded = { userId: string; checkins: MyCheckin[]; points: number; error: string | null };

/**
 * The signed-in player's check-ins and points. Signed out, there is nothing to show.
 * Reloads in place after a check-in (topic `checkins`), keeping the last answer on screen meanwhile.
 */
export function useMyRecord(): MyRecord {
  const session = useSession();
  const userId = session?.user.id;
  const version = useTopicVersion('checkins');
  const [loaded, setLoaded] = useState<Loaded | null>(null);

  useEffect(() => {
    if (!userId) return;
    let alive = true;
    Promise.all([loadMyCheckins(), loadMyPoints()])
      .then(([checkins, points]) => alive && setLoaded({ userId, checkins, points, error: null }))
      .catch((e: unknown) => {
        if (alive) setLoaded({ userId, checkins: [], points: 0, error: e instanceof Error ? e.message : String(e) });
      });
    return () => {
      alive = false;
    };
  }, [userId, version]);

  if (session === undefined) return { mode: 'loading' };
  if (!userId) return { mode: 'signed-out' };
  // Never show one account's record to another after a switch.
  if (!loaded || loaded.userId !== userId) return { mode: 'loading' };
  return { mode: 'mine', checkins: loaded.checkins, points: loaded.points, error: loaded.error };
}
