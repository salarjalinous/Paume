// Check-in scoring: pure rules for "I played here" (docs/specs/checkin.md section 3).
// Ported from Fuit's The Line without the image signal. No I/O here, so every rule is
// unit tested. Weights and thresholds are initial values, tuned in the field test.

export const WEIGHTS = { geo: 0.5, device: 0.2, session: 0.15, behavior: 0.15 } as const;
export const THRESHOLDS = { verified: 0.8, pending: 0.5 } as const;
/** Fixes worse than this prove little about which court you are at. */
export const LOW_ACCURACY_M = 100;
export const MAX_SPEED_KMH = 300;
/**
 * Faster than this between two check-ins more than MIN_TRAVEL_M apart is held as pending
 * for review (fast_travel). Mirrors checkin_travel_kmh in the database, which has the last
 * word and also compares against later, queued check-ins.
 */
export const REVIEW_SPEED_KMH = 80;
export const MIN_TRAVEL_M = 1000;
/** Mirrors the database cap in record_checkin. */
export const MAX_PER_HOUR = 12;
export const BURST_PER_10_MIN = 4;
/** A fix this fresh (seconds before the check-in) earns the full session score. */
export const FRESH_FIX_S = 30;
/** Oldest fix that still counts as where you are; older is capped at pending. */
export const MAX_FIX_AGE_S = 120;
/** A fix stamped after the check-in can only come from clock trouble or a modified client. */
export const MAX_FIX_LEAD_S = 10;

export const HARD_FAILS = new Set([
  'mock_location',
  'session_missing',
  'session_used',
  'session_expired',
  'checkin_out_of_session',
  'attest_invalid',
  'rate_limited',
  'impossible_travel',
  'not_at_court',
  'review_court_unavailable',
]);

export type Status = 'verified' | 'pending' | 'rejected';
export type SessionState = 'ok' | 'missing' | 'expired' | 'used' | 'offline';
export type AttestState = 'valid' | 'invalid' | 'unavailable';

export interface Candidate {
  courtId: string;
  distanceM: number;
  radiusM: number;
  /** court_scores_points today: approved, open, in season, playable access (Rule 4). */
  scoresPoints?: boolean;
  /** The venue the row belongs to (courts.venue_id); null for a row that is its own venue. */
  venueId?: string | null;
}

export interface ScoreInput {
  candidates: Candidate[];
  /** The court the player tapped, a hint only: used when it is one of the candidates. */
  hintCourtId: string | null;
  accuracyM: number;
  mocked: boolean;
  session: SessionState;
  /** Check-in time falls inside the session (checked by the caller). */
  inSession: boolean;
  attest: AttestState;
  checkinsLastHour: number;
  checkinsLast10Min: number;
  accountAgeH: number;
  speedKmhSinceLast: number | null;
  /** Straight-line meters from the last check-in's fix; null when unknown. */
  travelMSinceLast?: number | null;
  /** Allowlisted field tester (TRUSTED_TESTER_IDS): may reach verified without App Attest. */
  trustedTester: boolean;
  /** Seconds from the GPS fix to the check-in; null when the fix has no usable time. */
  fixAgeS: number | null;
}

export interface ScoreResult {
  status: Status;
  score: number;
  courtId: string | null;
  reasons: string[];
  parts: { geo: number; device: number; session: number; behavior: number };
}

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const round3 = (x: number) => Math.round(x * 1000) / 1000;

export function geoScore(distanceM: number, radiusM: number, accuracyM: number): number {
  if (distanceM <= radiusM) return 1;
  const falloff = Math.max(2 * accuracyM, 1);
  return clamp01(1 - (distanceM - radiusM) / falloff);
}

export function sessionScore(session: SessionState, fixAgeS: number | null): number {
  const live = session === 'ok' ? 0.6 : 0;
  const fresh = fixAgeS != null && fixAgeS >= -MAX_FIX_LEAD_S && fixAgeS <= FRESH_FIX_S ? 0.4 : 0;
  return live + fresh;
}

export function behaviorScore(accountAgeH: number, checkinsLast10Min: number): number {
  let s = 1;
  if (accountAgeH < 24) s -= 0.5;
  if (checkinsLast10Min >= BURST_PER_10_MIN) s -= 0.5;
  return clamp01(s);
}

const byDistance = (a: Candidate, b: Candidate) => a.distanceM - b.distanceM || a.courtId.localeCompare(b.courtId);
/** Open and in season today first, then the nearest. */
const byOpenThenDistance = (a: Candidate, b: Candidate) =>
  Number(!!b.scoresPoints) - Number(!!a.scoresPoints) || byDistance(a, b);

/**
 * Which court row a check-in records (docs/specs/checkin.md section 2).
 *
 * First the place: the venue of the tapped court when it is in range, otherwise the venue
 * of the nearest candidate. Then the row within that venue: the one open and in season
 * today, then the nearest; the tapped row wins a tie. So at a Parks site with its winter
 * bubble (one venue, two rows a few meters apart) the check-in lands on the bubble in
 * January and on the outdoor courts in July, whichever row was tapped. A different venue
 * is never preferred just because it is open: a player at a closed court is still there.
 * A row without a venue is a venue of its own. The caller reports when the result is not
 * the tapped row, so the swap is never silent.
 */
export function pickCourt(candidates: Candidate[], hint: string | null): Candidate | null {
  if (candidates.length === 0) return null;
  const hinted = hint ? candidates.find((c) => c.courtId === hint) : undefined;
  const anchor = hinted ?? [...candidates].sort(byDistance)[0];
  const siblings = anchor.venueId ? candidates.filter((c) => c.venueId === anchor.venueId) : [anchor];
  const best = [...siblings].sort(byOpenThenDistance)[0];
  // The tapped row stays when it is as good as the best (open, or nothing in the venue is).
  if (hinted && !!hinted.scoresPoints === !!best.scoresPoints) return hinted;
  return best;
}

function hardFail(input: ScoreInput): string | null {
  if (input.mocked) return 'mock_location';
  if (input.session === 'missing' || input.session === 'used' || input.session === 'expired') {
    return `session_${input.session}`;
  }
  if (input.session === 'ok' && !input.inSession) return 'checkin_out_of_session';
  if (input.attest === 'invalid') return 'attest_invalid';
  if (input.checkinsLastHour >= MAX_PER_HOUR) return 'rate_limited';
  if (input.speedKmhSinceLast != null && input.speedKmhSinceLast > MAX_SPEED_KMH) return 'impossible_travel';
  if (input.candidates.length === 0) return 'not_at_court';
  return null;
}

export function scoreCheckin(input: ScoreInput): ScoreResult {
  const zero = { geo: 0, device: 0, session: 0, behavior: 0 };
  const fail = hardFail(input);
  if (fail) return { status: 'rejected', score: 0, courtId: null, reasons: [fail], parts: zero };

  const court = pickCourt(input.candidates, input.hintCourtId) as Candidate;
  const parts = {
    geo: geoScore(court.distanceM, court.radiusM, input.accuracyM),
    device: input.attest === 'valid' ? 1 : 0.5,
    session: sessionScore(input.session, input.fixAgeS),
    behavior: behaviorScore(input.accountAgeH, input.checkinsLast10Min),
  };
  const score = round3(
    WEIGHTS.geo * parts.geo + WEIGHTS.device * parts.device + WEIGHTS.session * parts.session +
      WEIGHTS.behavior * parts.behavior,
  );

  const reasons: string[] = [];
  reasons.push(parts.geo === 1 ? 'inside_geofence' : parts.geo > 0 ? 'near_geofence' : 'outside_geofence');
  if (input.candidates.length > 1) reasons.push('several_courts_nearby');
  if (input.attest !== 'valid') reasons.push('attest_unavailable');
  if (input.accountAgeH < 24) reasons.push('new_account');
  if (input.checkinsLast10Min >= BURST_PER_10_MIN) reasons.push('burst');

  let status: Status = score >= THRESHOLDS.verified ? 'verified' : score >= THRESHOLDS.pending ? 'pending' : 'rejected';
  // Caps: each of these can be at most pending, whatever the score.
  const cap = (reason: string) => {
    if (status === 'verified') status = 'pending';
    if (!reasons.includes(reason)) reasons.push(reason);
  };
  if (input.session !== 'ok') cap('offline_queue');
  // Without a valid device attestation every signal is client-asserted.
  if (input.attest !== 'valid' && !input.trustedTester) cap('unattested');
  if (input.accuracyM > LOW_ACCURACY_M) cap('low_accuracy');
  // A cached fix from earlier says where the phone was, not where it is.
  if (input.fixAgeS == null || input.fixAgeS > MAX_FIX_AGE_S || input.fixAgeS < -MAX_FIX_LEAD_S) cap('stale_fix');
  // Possible but implausible between courts: a person looks at it before it counts.
  if (
    input.speedKmhSinceLast != null && input.speedKmhSinceLast > REVIEW_SPEED_KMH &&
    input.travelMSinceLast != null && input.travelMSinceLast > MIN_TRAVEL_M
  ) cap('fast_travel');
  return { status, score, courtId: court.courtId, reasons, parts };
}

/**
 * App Review mode (docs/specs/checkin.md section 4.3), for accounts in REVIEW_ACCOUNT_IDS only.
 * App Review tests from outside New York, so the distance to the court does not count: the
 * check-in lands on the court the reviewer tapped when that court is public and open today
 * (`court`, from review_checkin_court; null when it is not). Everything else still applies: a
 * simulated fix, a used or expired session, a failing App Attest assertion and the hourly cap
 * still reject. Travel speed is skipped (the fix is far from every court by design). The result
 * is verified with the single reason review_mode and a score of 0: it was not scored. The
 * database gives it no points and keeps it out of everything public (checkin_counts).
 */
export function scoreReviewCheckin(input: ScoreInput, court: { courtId: string } | null): ScoreResult {
  const zero = { geo: 0, device: 0, session: 0, behavior: 0 };
  const fail = hardFail({
    ...input,
    candidates: [{ courtId: court?.courtId ?? 'none', distanceM: 0, radiusM: 0 }],
    speedKmhSinceLast: null,
  });
  if (fail) return { status: 'rejected', score: 0, courtId: null, reasons: [fail], parts: zero };
  if (!court) {
    return { status: 'rejected', score: 0, courtId: null, reasons: ['review_court_unavailable'], parts: zero };
  }
  return { status: 'verified', score: 0, courtId: court.courtId, reasons: ['review_mode'], parts: zero };
}

/** Great-circle distance in meters. */
export function haversineM(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const r = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * r * Math.asin(Math.sqrt(a));
}

export function speedKmh(distM: number, seconds: number): number {
  if (seconds <= 0) return distM > 50 ? Infinity : 0;
  return (distM / 1000) / (seconds / 3600);
}
