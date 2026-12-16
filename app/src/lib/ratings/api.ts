import { invalidate } from '@/lib/data/refresh';
import type { CourtAccess, CourtSurface } from '@/lib/courts/types';
import { getSupabase } from '@/lib/supabase';

import type { CourtKind, RatingProfile } from './meters';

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
    // The court page's meters, counts and "Your rating" include this rating now.
    invalidate('court-summary');
    return { ok: true };
  }
  if (error.code && MISSING_FUNCTION.has(error.code)) {
    return { ok: false, reason: 'unavailable', message: 'Ratings open soon. Thanks for trying.' };
  }
  return { ok: false, reason: 'rejected', message: error.message };
}

const KINDS = new Set(['outdoor', 'indoor', 'bubble']);
const ACCESS = new Set(['public', 'permit', 'pay_and_play', 'members', 'school', 'unknown']);
const SURFACES = new Set(['hard', 'clay', 'green_clay', 'grass', 'artificial_grass', 'carpet', 'other']);

/** Row shape returned by `rating_form` (supabase/migrations/20261225000000_ratings_v2.sql). */
type RatingFormRow = { court_id?: string; kind?: string; access?: string; lit?: boolean | null; surfaces?: string[] };

/** Maps `rating_form` to a profile; null when the row is missing or not understood. */
export function toRatingProfile(row: RatingFormRow | null | undefined): RatingProfile | null {
  if (!row || !row.kind || !KINDS.has(row.kind) || !row.access || !ACCESS.has(row.access)) return null;
  const surfaces = (row.surfaces ?? []).filter((s): s is CourtSurface => SURFACES.has(s));
  return {
    kind: row.kind as CourtKind,
    access: row.access as CourtAccess,
    lit: row.lit ?? null,
    surfaces: surfaces.length >= 2 ? surfaces : [],
    ...(typeof row.court_id === 'string' && row.court_id ? { courtId: row.court_id } : {}),
  };
}

/**
 * What the rate screen asks for one of the player's own check-ins: the court's kind, access,
 * lights and, at a multi-surface venue, the surfaces. Null without a backend or on failure;
 * the screen then builds the profile from the court it loaded.
 */
export async function loadRatingForm(checkinId: string): Promise<RatingProfile | null> {
  const supabase = getSupabase();
  if (!supabase) return null;
  const { data, error } = await supabase.rpc('rating_form', { p_checkin_id: checkinId });
  if (error) return null;
  return toRatingProfile(data as RatingFormRow | null);
}

/** The player's own side of a court page (`my_court_rating`). */
export type MyCourtRating = {
  /** Their latest rating at this court or its venue: private to them. */
  rating: { courtId: string; meters: Record<string, unknown>; ratedOn: string } | null;
  /** A check-in they can rate now (verified, within 48 hours, not rated yet). */
  rate: { checkinId: string; courtId: string; checkedInAt: string } | null;
  /** A court here with their verified check-in, for the pairwise ranking. */
  rankCourtId: string | null;
};

export const EMPTY_MY_RATING: MyCourtRating = { rating: null, rate: null, rankCourtId: null };

type MyCourtRatingRow = {
  rating?: { court_id: string; meters: Record<string, unknown>; rated_on: string } | null;
  rate?: { checkin_id: string; court_id: string; checked_in_at: string } | null;
  rank_court_id?: string | null;
};

export function toMyCourtRating(row: MyCourtRatingRow | null | undefined): MyCourtRating {
  if (!row) return EMPTY_MY_RATING;
  return {
    rating:
      row.rating && row.rating.meters && typeof row.rating.meters === 'object'
        ? { courtId: row.rating.court_id, meters: row.rating.meters, ratedOn: row.rating.rated_on }
        : null,
    rate: row.rate
      ? { checkinId: row.rate.checkin_id, courtId: row.rate.court_id, checkedInAt: row.rate.checked_in_at }
      : null,
    rankCourtId: row.rank_court_id ?? null,
  };
}

/**
 * The signed-in player's rating, rate entry and rank entry for a court page. Signed out,
 * without a backend, or on failure: nothing (the page shows no entries).
 */
export async function loadMyCourtRating(courtId: string): Promise<MyCourtRating> {
  const supabase = getSupabase();
  if (!supabase) return EMPTY_MY_RATING;
  const { data, error } = await supabase.rpc('my_court_rating', { p_court_id: courtId });
  if (error) return EMPTY_MY_RATING;
  return toMyCourtRating(data as MyCourtRatingRow | null);
}
