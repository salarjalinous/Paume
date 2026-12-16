import { MIN_METER_RATINGS } from '@/lib/courts/summary';
import { SCALE_METERS } from '@/lib/ratings/meters';
import { alertModerators, friendlyError } from '@/lib/social/api';
import { getSupabase } from '@/lib/supabase';

/**
 * The trust layer under a court's meters (`court_rating_trust`,
 * supabase/migrations/20261228000000_rate_rank_polish.sql): how players' answers spread from
 * 1 to 5, and what regulars say beside first visits. Aggregates only, each from 3 answers or
 * more (Rule 2); single ratings are never shown. The app checks the minimums again.
 */
export type MeterSpread = { id: string; label: string; n: number; counts: [number, number, number, number, number] };
export type GroupMeter = { id: string; label: string; mean: number; n: number };
export type TrustGroup = { players: number; meters: GroupMeter[] };
export type RatingTrust = {
  spread: MeterSpread[];
  regulars: TrustGroup | null;
  firstVisits: TrustGroup | null;
  regularVisits: number;
};

export const EMPTY_TRUST: RatingTrust = { spread: [], regulars: null, firstVisits: null, regularVisits: 3 };

type GroupRow = { players?: number; meters?: { id: string; mean: number | string; n: number }[] } | null;
export type RatingTrustRow = {
  distribution?: { id: string; n: number; counts: number[] }[];
  regulars?: GroupRow;
  first_visits?: GroupRow;
  regular_visits?: number;
};

const LABELS = new Map(SCALE_METERS.map((m) => [m.id as string, m.label]));

function toGroup(row: GroupRow | undefined): TrustGroup | null {
  if (!row || typeof row.players !== 'number' || row.players < MIN_METER_RATINGS) return null;
  const meters = (row.meters ?? [])
    .filter((m) => LABELS.has(m.id) && typeof m.n === 'number' && m.n >= MIN_METER_RATINGS)
    .map((m) => ({ id: m.id, label: LABELS.get(m.id)!, mean: Number(m.mean), n: m.n }))
    .filter((m) => Number.isFinite(m.mean));
  return meters.length ? { players: row.players, meters } : null;
}

/** Maps the server row; anything malformed or under the minimum count is left out. */
export function toRatingTrust(row: RatingTrustRow | null | undefined): RatingTrust {
  if (!row) return EMPTY_TRUST;
  const spread: MeterSpread[] = (row.distribution ?? [])
    .filter(
      (d) =>
        LABELS.has(d.id) &&
        Array.isArray(d.counts) &&
        d.counts.length === 5 &&
        d.counts.every((c) => Number.isInteger(c) && c >= 0) &&
        d.n >= MIN_METER_RATINGS &&
        d.counts.reduce((a, b) => a + b, 0) === d.n,
    )
    .map((d) => ({ id: d.id, label: LABELS.get(d.id)!, n: d.n, counts: d.counts as MeterSpread['counts'] }));
  return {
    spread,
    regulars: toGroup(row.regulars),
    firstVisits: toGroup(row.first_visits),
    regularVisits: typeof row.regular_visits === 'number' ? row.regular_visits : 3,
  };
}

/** Meters both groups answered (3 each), for "Regulars 4.2, first visits 3.5" lines. */
export function comparedMeters(t: RatingTrust): { id: string; label: string; regulars: GroupMeter; firstVisits: GroupMeter }[] {
  if (!t.regulars || !t.firstVisits) return [];
  const first = new Map(t.firstVisits.meters.map((m) => [m.id, m]));
  return t.regulars.meters
    .filter((m) => first.has(m.id))
    .map((m) => ({ id: m.id, label: m.label, regulars: m, firstVisits: first.get(m.id)! }));
}

/** Loads the trust figures. Works signed out. Empty without a backend or on failure. */
export async function loadRatingTrust(courtId: string): Promise<RatingTrust> {
  const supabase = getSupabase();
  if (!supabase) return EMPTY_TRUST;
  const { data, error } = await supabase.rpc('court_rating_trust', { p_court_id: courtId });
  if (error) return EMPTY_TRUST;
  return toRatingTrust(data as RatingTrustRow | null);
}

/** The reasons a court's ratings can be reported, in the order the sheet lists them. */
export const RATINGS_REPORT_REASONS = [
  { value: 'inaccurate', label: 'They do not match the court' },
  { value: 'spam', label: 'Looks like fake or paid ratings' },
  { value: 'other', label: 'Something else' },
] as const;
export type RatingsReportReason = (typeof RATINGS_REPORT_REASONS)[number]['value'];

/**
 * Reports a court's ratings through `report_content` (kind `ratings`, target the court).
 * Single ratings are never shown, so the report names the court; the court's name goes in
 * the details so the moderator inbox says which one. Throws a friendly message.
 */
export async function reportRatings(courtId: string, courtName: string, reason: RatingsReportReason): Promise<void> {
  const supabase = getSupabase();
  if (!supabase) throw new Error('Reporting needs an account.');
  const { error } = await supabase.rpc('report_content', {
    p_kind: 'ratings',
    p_target: courtId,
    p_reason: reason,
    p_details: `Ratings at ${courtName}`.slice(0, 500),
  });
  if (error) throw new Error(friendlyError(error.message));
  alertModerators();
}
