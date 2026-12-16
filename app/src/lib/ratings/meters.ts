/**
 * Rating meters as data (docs/specs/ratings.md section 2). Every meter is optional.
 * Which questions a player is asked depends on the venue type (outdoor, indoor, bubble),
 * its access (free, permit, pay and play, members club), the session (lighting only after
 * dark) and, at a members club, whether the player paid for court time.
 *
 * `allowedMeters` mirrors the server's `rating_meters_allowed`
 * (supabase/migrations/20261225000000_ratings_v2.sql); the server drops anything it does not
 * allow, so the app asks only these. Both sides test the same matrix.
 */
import type { Court, CourtAccess, CourtSurface } from '@/lib/courts/types';
import { SURFACE_LABELS } from '@/lib/courts/types';

export type MeterId =
  | 'paid'
  | 'surface_played'
  | 'wait'
  | 'lead_time'
  | 'surface'
  | 'nets_lines'
  | 'cleanliness'
  | 'lighting'
  | 'wind'
  | 'shade'
  | 'air'
  | 'temperature'
  | 'booking'
  | 'value'
  | 'amenities';

export type Amenity = 'water' | 'restrooms' | 'benches' | 'parking';
export const AMENITIES: readonly Amenity[] = ['water', 'restrooms', 'benches', 'parking'];
export const AMENITY_LABELS: Record<Amenity, string> = {
  water: 'Water',
  restrooms: 'Restrooms',
  benches: 'Benches',
  parking: 'Parking',
};

export const WAIT_CHOICES = ['walked_on', 'under_15', '15_to_45', 'over_45'] as const;
export type WaitChoice = (typeof WAIT_CHOICES)[number];
export const WAIT_LABELS: Record<WaitChoice, string> = {
  walked_on: 'Walked on',
  under_15: 'Under 15 min',
  '15_to_45': '15 to 45 min',
  over_45: 'Over 45 min',
};

/** "How far ahead did you book?" at paid courts. */
export const LEAD_CHOICES = ['walked_on', 'same_day', '1_2_days', '3_7_days', 'over_week'] as const;
export type LeadChoice = (typeof LEAD_CHOICES)[number];
export const LEAD_LABELS: Record<LeadChoice, string> = {
  walked_on: 'Walked on',
  same_day: 'Same day',
  '1_2_days': '1 to 2 days',
  '3_7_days': '3 to 7 days',
  over_week: 'More than a week',
};
/** The court page's "Typical lead time: 1 to 2 days ahead". */
export const LEAD_SUMMARY: Record<LeadChoice, string> = {
  walked_on: 'walked on',
  same_day: 'same day',
  '1_2_days': '1 to 2 days ahead',
  '3_7_days': '3 to 7 days ahead',
  over_week: 'more than a week ahead',
};

export type ScaleMeter = {
  id: Exclude<MeterId, 'paid' | 'surface_played' | 'wait' | 'lead_time' | 'amenities'>;
  label: string;
  low: string;
  high: string;
};

/** Five-step meters, in the order the rating sheet shows them. */
export const SCALE_METERS: readonly ScaleMeter[] = [
  { id: 'surface', label: 'Surface', low: 'Rough', high: 'Pristine' },
  { id: 'nets_lines', label: 'Nets and lines', low: 'Worn', high: 'Crisp' },
  { id: 'cleanliness', label: 'Cleanliness', low: 'Messy', high: 'Spotless' },
  { id: 'lighting', label: 'Lighting', low: 'Dim', high: 'Bright, even' },
  { id: 'wind', label: 'Wind', low: 'Very windy', high: 'Calm' },
  { id: 'shade', label: 'Shade', low: 'None', high: 'Plenty' },
  { id: 'air', label: 'Air', low: 'Stuffy', high: 'Fresh' },
  { id: 'temperature', label: 'Temperature', low: 'Too cold or hot', high: 'Comfortable' },
  { id: 'booking', label: 'Booking ease', low: 'Hard', high: 'Easy' },
  { id: 'value', label: 'Value', low: 'Poor', high: 'Great' },
];

/** What kind of row a court is: same rule as the server's court_kind. */
export type CourtKind = 'outdoor' | 'indoor' | 'bubble';

/** What the rate screen needs to know about the court (the server's `rating_form`). */
export type RatingProfile = {
  kind: CourtKind;
  access: CourtAccess;
  lit: boolean | null;
  /** Surfaces to choose from at a venue with 2 or more; otherwise empty. */
  surfaces: CourtSurface[];
  /** The check-in's court, from rating_form, for a rate screen opened by id alone (a rate nudge). */
  courtId?: string;
};

export type RatingContext = {
  profile: RatingProfile;
  /** The check-in happened after local sunset. */
  night: boolean;
  /** Members clubs only: the player's answer to "Did you pay for court time?". */
  paid?: boolean | null;
};

/** A seasonal indoor row is a bubble; unknown indoor counts as outdoor, like the server. */
export function courtKind(c: Pick<Court, 'indoor'> & { seasonOpenMd?: number | null }): CourtKind {
  if (c.indoor !== true) return 'outdoor';
  return c.seasonOpenMd != null ? 'bubble' : 'indoor';
}

/** A profile from court data, for when the server's form is not available. */
export function profileFromCourt(
  c: Pick<Court, 'indoor' | 'lit' | 'access'> & { seasonOpenMd?: number | null },
  surfaces: readonly CourtSurface[] = [],
): RatingProfile {
  const known = [...new Set(surfaces.filter((s) => s !== 'unknown'))];
  return { kind: courtKind(c), access: c.access, lit: c.lit, surfaces: known.length >= 2 ? known : [] };
}

const FIRST_COME = new Set<CourtAccess>(['public', 'school', 'unknown', 'permit']);
const PAID = new Set<CourtAccess>(['permit', 'pay_and_play']);

/**
 * The meters the server accepts for this court, in sheet order. Mirror of
 * rating_meters_allowed: wait at first-come courts; lighting at lit courts; wind and shade
 * outdoors; air and temperature in bubbles; booking, value and lead time where play is paid
 * (permit, pay and play, or a members club when the player paid); "paid" at members clubs.
 */
export function allowedMeters(p: Omit<RatingProfile, 'surfaces'>, paid?: boolean | null): MeterId[] {
  const paidCourt = PAID.has(p.access) || (p.access === 'members' && paid === true);
  const out: (MeterId | null)[] = [
    FIRST_COME.has(p.access) ? 'wait' : null,
    'surface',
    'nets_lines',
    'cleanliness',
    'amenities',
    p.lit === true ? 'lighting' : null,
    p.kind === 'outdoor' ? 'wind' : null,
    p.kind === 'outdoor' ? 'shade' : null,
    p.kind === 'bubble' ? 'air' : null,
    p.kind === 'bubble' ? 'temperature' : null,
    paidCourt ? 'booking' : null,
    paidCourt ? 'value' : null,
    paidCourt ? 'lead_time' : null,
    p.access === 'members' ? 'paid' : null,
  ];
  return out.filter((m): m is MeterId => m !== null);
}

/** Whether to ask this question now. Lighting also needs a night session. */
export function meterApplies(id: MeterId, ctx: RatingContext): boolean {
  if (id === 'surface_played') return ctx.profile.surfaces.length >= 2;
  if (!allowedMeters(ctx.profile, ctx.paid).includes(id)) return false;
  if (id === 'lighting') return ctx.night;
  return true;
}

/** The questions the sheet shows, in order: setup questions first, then the meters. */
export function questionsFor(ctx: RatingContext): MeterId[] {
  const order: MeterId[] = [
    'paid',
    'surface_played',
    'wait',
    'lead_time',
    ...SCALE_METERS.map((m) => m.id),
    'amenities',
  ];
  return order.filter((id) => meterApplies(id, ctx));
}

export function scaleMetersFor(ctx: RatingContext): ScaleMeter[] {
  return SCALE_METERS.filter((m) => meterApplies(m.id, ctx));
}

export type RatingDraft = {
  paid?: boolean;
  surfacePlayed?: CourtSurface;
  wait?: WaitChoice;
  lead?: LeadChoice;
  scales?: Partial<Record<ScaleMeter['id'], number>>;
  amenities?: Partial<Record<Amenity, boolean>>;
};

/**
 * The payload for rate_court: only answered questions that apply, scales as whole numbers
 * 1 to 5. Returns null when nothing about the court was answered ("paid" or "which surface"
 * alone is nothing to send, as on the server).
 */
export function toMetersPayload(draft: RatingDraft, ctx: RatingContext): Record<string, unknown> | null {
  const c: RatingContext = { ...ctx, paid: draft.paid ?? null };
  const out: Record<string, unknown> = {};
  if (draft.wait && WAIT_CHOICES.includes(draft.wait) && meterApplies('wait', c)) out.wait = draft.wait;
  if (draft.lead && LEAD_CHOICES.includes(draft.lead) && meterApplies('lead_time', c)) out.lead_time = draft.lead;
  for (const m of SCALE_METERS) {
    const v = draft.scales?.[m.id];
    if (v === undefined || !meterApplies(m.id, c)) continue;
    if (!Number.isInteger(v) || v < 1 || v > 5) continue;
    out[m.id] = v;
  }
  const amen: Partial<Record<Amenity, boolean>> = {};
  for (const a of AMENITIES) {
    const v = draft.amenities?.[a];
    if (typeof v === 'boolean') amen[a] = v;
  }
  if (Object.keys(amen).length > 0) out.amenities = amen;
  if (Object.keys(out).length === 0) return null;
  if (typeof draft.paid === 'boolean' && meterApplies('paid', c)) out.paid = draft.paid;
  if (draft.surfacePlayed && meterApplies('surface_played', c) && ctx.profile.surfaces.includes(draft.surfacePlayed)) {
    out.surface_played = draft.surfacePlayed;
  }
  return out;
}

/** One line of "Your rating": what the player answered, in their words. */
export type RatingLine = { id: MeterId; label: string; value: string };

/**
 * A player's own stored meters as lines for "Your rating" (private to them). Unknown keys
 * and values are left out, so an older or newer rating never shows raw codes.
 */
export function describeRating(meters: Record<string, unknown> | null | undefined): RatingLine[] {
  if (!meters) return [];
  const lines: RatingLine[] = [];
  const played = meters.surface_played;
  if (typeof played === 'string' && played in SURFACE_LABELS) {
    lines.push({ id: 'surface_played', label: 'Played on', value: SURFACE_LABELS[played as CourtSurface] });
  }
  const wait = meters.wait;
  if (typeof wait === 'string' && (WAIT_CHOICES as readonly string[]).includes(wait)) {
    lines.push({ id: 'wait', label: 'Wait', value: WAIT_LABELS[wait as WaitChoice] });
  }
  const lead = meters.lead_time;
  if (typeof lead === 'string' && (LEAD_CHOICES as readonly string[]).includes(lead)) {
    lines.push({ id: 'lead_time', label: 'Booked', value: LEAD_LABELS[lead as LeadChoice] });
  }
  for (const m of SCALE_METERS) {
    const v = meters[m.id];
    if (typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 5) {
      lines.push({ id: m.id, label: m.label, value: `${v} of 5` });
    }
  }
  const amen = meters.amenities;
  if (amen && typeof amen === 'object') {
    const yes = AMENITIES.filter((a) => (amen as Record<string, unknown>)[a] === true).map((a) => AMENITY_LABELS[a]);
    if (yes.length) lines.push({ id: 'amenities', label: "What's there", value: yes.join(', ') });
  }
  if (typeof meters.paid === 'boolean') {
    lines.push({ id: 'paid', label: 'Paid for court time', value: meters.paid ? 'Yes' : 'No' });
  }
  return lines;
}

/**
 * Meters that describe today rather than the court: the wait, how far ahead you booked,
 * whether you paid, which surface you played, the wind, and a bubble's air and temperature.
 * A new rating never starts from last time's answers to these.
 */
const SESSION_SCALES = new Set<ScaleMeter['id']>(['wind', 'air', 'temperature']);

/**
 * The rate sheet's starting answers from the player's own previous rating of the same court
 * (blind tester review 2026-12-16: re-rating showed a blank form). Only what describes the
 * court carries over (surface, nets, cleanliness, lighting, shade, booking, value, amenities);
 * session answers start blank. Unknown keys and values are dropped. Empty without a rating.
 */
export function draftFromRating(meters: Record<string, unknown> | null | undefined): RatingDraft {
  if (!meters) return {};
  const scales: Partial<Record<ScaleMeter['id'], number>> = {};
  for (const m of SCALE_METERS) {
    const v = meters[m.id];
    if (SESSION_SCALES.has(m.id)) continue;
    if (typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 5) scales[m.id] = v;
  }
  const amenities: Partial<Record<Amenity, boolean>> = {};
  const amen = meters.amenities;
  if (amen && typeof amen === 'object') {
    for (const a of AMENITIES) {
      const v = (amen as Record<string, unknown>)[a];
      if (typeof v === 'boolean') amenities[a] = v;
    }
  }
  const draft: RatingDraft = {};
  if (Object.keys(scales).length) draft.scales = scales;
  if (Object.keys(amenities).length) draft.amenities = amenities;
  return draft;
}
