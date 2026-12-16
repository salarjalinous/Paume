// verify-checkin: score a check-in and record it.
// Contract: docs/specs/checkin.md section 4. All I/O goes through `Deps`, so the flow is
// tested without a network.

import {
  type AttestState,
  type Candidate,
  haversineM,
  MAX_PER_HOUR,
  scoreCheckin,
  scoreReviewCheckin,
  type SessionState,
  speedKmh,
} from '../_shared/score.ts';

export const MAX_BODY_BYTES = 16 * 1024;
export const MAX_QUEUE_AGE_S = 24 * 3600;
const SESSION_SLACK_MS = 5000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface Signals {
  session_id: string | null;
  court_id?: string | null;
  checked_in_at: string;
  fix: { lat: number; lng: number; accuracy_m: number; at?: string; mocked?: boolean };
}

/** The App Attest assertion signs a hash of the raw `signals` string, so it travels beside it. */
export interface AppAttestField {
  key_id: string;
  assertion: string;
}

export interface CandidateRow {
  court_id: string;
  court_name: string;
  distance_m: number;
  radius_m: number;
  scores_points: boolean;
  venue_id?: string | null;
}

export interface Deps {
  now(): Date;
  userFromRequest(req: Request): Promise<{ id: string } | null>;
  rpc<T>(fn: string, args: Record<string, unknown>): Promise<T>;
  /** Field testers allowed to reach verified without App Attest (simulators, Android). */
  isTrustedTester(userId: string): boolean;
  /**
   * App Review accounts (REVIEW_ACCOUNT_IDS): checked in at the tapped court whatever the
   * distance, verified with the reason review_mode, never rewarded (docs/specs/checkin.md 4.3).
   */
  isReviewAccount?(userId: string): boolean;
  /** 'unavailable' when the key is not registered for this user; 'invalid' when present but failing. */
  verifyAttest(input: { userId: string; keyId: string; assertion: string; clientData: string }): Promise<AttestState>;
}

/** At most this many App Review accounts; a longer list is a mistake, so none is honored. */
export const MAX_REVIEW_ACCOUNTS = 5;

/**
 * The REVIEW_ACCOUNT_IDS secret: comma-separated auth user ids. Anything that is not a user id is
 * dropped, and a list longer than MAX_REVIEW_ACCOUNTS turns review mode off for everyone, so a
 * pasted list of real users can never get it.
 */
export function reviewAccountIds(raw: string | undefined, warn: (msg: string) => void = () => {}): Set<string> {
  const ids = (raw ?? '').split(',').map((s) => s.trim().toLowerCase()).filter((s) => UUID.test(s));
  if (ids.length > MAX_REVIEW_ACCOUNTS) {
    warn(`REVIEW_ACCOUNT_IDS lists ${ids.length} accounts (most ${MAX_REVIEW_ACCOUNTS}); review mode is off`);
    return new Set();
  }
  return new Set(ids);
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

export async function sha256Hex(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function parseSignals(raw: unknown): Signals | string {
  if (typeof raw !== 'string') return 'signals missing';
  let s: Signals;
  try {
    s = JSON.parse(raw);
  } catch {
    return 'signals not json';
  }
  const f = s?.fix;
  if (!f || !Number.isFinite(f.lat) || !Number.isFinite(f.lng) || Math.abs(f.lat) > 90 || Math.abs(f.lng) > 180) {
    return 'fix invalid';
  }
  if (!Number.isFinite(f.accuracy_m) || f.accuracy_m < 0) return 'accuracy invalid';
  if (typeof s.checked_in_at !== 'string' || Number.isNaN(Date.parse(s.checked_in_at))) return 'checked_in_at invalid';
  if (s.session_id != null && !UUID.test(String(s.session_id))) return 'session_id invalid';
  if (s.court_id != null && !UUID.test(String(s.court_id))) return 'court_id invalid';
  return s;
}

/** Seconds from the GPS fix to the check-in, or null when the fix carries no parseable time. */
export function fixAgeSeconds(fixAt: unknown, checkedInAt: Date): number | null {
  if (typeof fixAt !== 'string') return null;
  const t = Date.parse(fixAt);
  return Number.isNaN(t) ? null : (checkedInAt.getTime() - t) / 1000;
}

/** Parses the `app_attest` field: null when absent, 'malformed' when present but unusable. */
export function parseAppAttest(raw: unknown): AppAttestField | 'malformed' | null {
  if (raw == null || raw === '') return null;
  if (typeof raw !== 'string' || raw.length > 4096) return 'malformed';
  try {
    const v = JSON.parse(raw);
    if (
      typeof v?.key_id === 'string' && typeof v?.assertion === 'string' && v.key_id.length > 0 &&
      v.key_id.length <= 64 && v.assertion.length > 0 && v.assertion.length <= 2048
    ) return { key_id: v.key_id, assertion: v.assertion };
  } catch {
    // fall through
  }
  return 'malformed';
}

export async function handleVerify(req: Request, deps: Deps): Promise<Response> {
  if (req.method !== 'POST') return json(405, { error: 'method' });
  const user = await deps.userFromRequest(req);
  if (!user) return json(401, { error: 'unauthorized' });

  const text = await req.text();
  if (text.length > MAX_BODY_BYTES) return json(413, { error: 'body too large' });
  let body: { signals?: unknown; app_attest?: unknown };
  try {
    body = JSON.parse(text);
  } catch {
    return json(400, { error: 'expected json' });
  }
  const rawSignals = body?.signals;
  const signals = parseSignals(rawSignals);
  if (typeof signals === 'string') return json(400, { error: signals });

  const signalsSha = await sha256Hex(new TextEncoder().encode(rawSignals as string));
  const now = deps.now();
  const checkedInAt = new Date(signals.checked_in_at);
  const delayS = (now.getTime() - checkedInAt.getTime()) / 1000;
  if (delayS > MAX_QUEUE_AGE_S) return json(422, { error: 'check-in too old' });
  if (delayS < -120) return json(422, { error: 'checked_in_at in the future' });

  // Session: live check-ins carry one; offline queued check-ins do not.
  let session: SessionState = 'offline';
  let nonce: string | null = null;
  let inSession = true;
  if (signals.session_id) {
    nonce = await deps.rpc<string | null>('session_nonce', { p_session_id: signals.session_id, p_user_id: user.id });
    const [consumed] = await deps.rpc<Array<{ state: string; opened_at: string | null }>>('consume_checkin_session', {
      p_session_id: signals.session_id,
      p_user_id: user.id,
    });
    session = (consumed?.state ?? 'missing') as SessionState;
    if (consumed?.opened_at) {
      const t = checkedInAt.getTime();
      inSession = t >= Date.parse(consumed.opened_at) - SESSION_SLACK_MS && t <= now.getTime() + SESSION_SLACK_MS;
    }
  }

  // App Attest needs the live session's nonce; offline check-ins stay unavailable (pending at best).
  let attest: AttestState = 'unavailable';
  const appAttest = parseAppAttest(body?.app_attest);
  if (appAttest && nonce) {
    attest = appAttest === 'malformed' ? 'invalid' : await deps.verifyAttest({
      userId: user.id,
      keyId: appAttest.key_id,
      assertion: appAttest.assertion,
      // The assertion covers every signal, so a proxy cannot rewrite the fix. The app builds
      // the same string in app/src/lib/checkin/attest.ts (buildClientData).
      clientData: `${nonce}${signalsSha}`,
    });
  }

  const [behavior] = await deps.rpc<
    Array<{
      checkins_last_hour: number;
      checkins_last_10_min: number;
      last_checked_in_at: string | null;
      last_lat: number | null;
      last_lng: number | null;
      account_created_at: string | null;
    }>
  >('checkin_behavior', { p_user_id: user.id });

  let speed: number | null = null;
  let travelM: number | null = null;
  if (behavior?.last_checked_in_at && behavior.last_lat != null && behavior.last_lng != null) {
    travelM = haversineM(behavior.last_lat, behavior.last_lng, signals.fix.lat, signals.fix.lng);
    speed = speedKmh(travelM, (checkedInAt.getTime() - Date.parse(behavior.last_checked_in_at)) / 1000);
  }

  const rows = await deps.rpc<CandidateRow[]>('checkin_candidates', {
    lat: signals.fix.lat,
    lng: signals.fix.lng,
    accuracy_m: signals.fix.accuracy_m,
  });
  const candidates: Candidate[] = rows.map((r) => ({
    courtId: r.court_id,
    distanceM: r.distance_m,
    radiusM: r.radius_m,
    scoresPoints: r.scores_points,
    venueId: r.venue_id ?? null,
  }));

  const accountAgeH = behavior?.account_created_at
    ? (now.getTime() - Date.parse(behavior.account_created_at)) / 3600000
    : 0;
  const review = deps.isReviewAccount?.(user.id) ?? false;
  const scoreInput = {
    candidates,
    hintCourtId: signals.court_id ?? null,
    accuracyM: signals.fix.accuracy_m,
    mocked: !!signals.fix.mocked,
    session,
    inSession,
    attest,
    checkinsLastHour: behavior?.checkins_last_hour ?? MAX_PER_HOUR,
    checkinsLast10Min: behavior?.checkins_last_10_min ?? 0,
    accountAgeH,
    speedKmhSinceLast: speed,
    travelMSinceLast: travelM,
    // Review accounts skip App Attest the way field testers do.
    trustedTester: deps.isTrustedTester(user.id) || review,
    fixAgeS: fixAgeSeconds(signals.fix.at, checkedInAt),
  };

  // Review mode: the tapped court (or, with none tapped, the nearest candidate) if it is public
  // and open today. Never the normal scoring, so a review account never earns anything.
  let reviewCourt: CandidateRow | null = null;
  if (review) {
    const target = signals.court_id ?? [...rows].sort((a, b) => a.distance_m - b.distance_m)[0]?.court_id ?? null;
    if (target) {
      const [r] = await deps.rpc<Array<{ court_id: string; court_name: string; venue_id: string | null }>>(
        'review_checkin_court',
        { p_court_id: target },
      );
      if (r) {
        reviewCourt = {
          court_id: r.court_id,
          court_name: r.court_name,
          distance_m: 0,
          radius_m: 0,
          scores_points: true,
          venue_id: r.venue_id,
        };
      }
    }
  }
  let result = review
    ? scoreReviewCheckin(scoreInput, reviewCourt ? { courtId: reviewCourt.court_id } : null)
    : scoreCheckin(scoreInput);

  type Recorded = {
    checkin_id: string;
    played_on: string;
    points: number;
    repeat: boolean;
    status: string;
    new_court: boolean;
    /** Final reasons: the database may add fast_travel (lowering verified to pending) or a points reason. */
    reasons?: string[] | null;
    /** Why a verified check-in earned no points: court_not_scoring, outside_hours, points_cooldown, daily_court_cap. */
    points_reason?: string | null;
  };
  let rec: Recorded;
  try {
    [rec] = await deps.rpc<Recorded[]>('record_checkin', {
      p_user_id: user.id,
      p_court_id: result.courtId,
      p_session_id: session === 'offline' ? null : signals.session_id,
      p_checked_in_at: checkedInAt.toISOString(),
      p_status: result.status,
      p_score: result.score,
      p_reasons: result.reasons,
      p_signals: {
        parts: result.parts,
        session,
        attest,
        upload_delay_s: Math.round(delayS),
        accuracy_m: signals.fix.accuracy_m,
        candidates: rows.length,
        hint_court_id: signals.court_id ?? null,
        ...(review ? { review_mode: true } : {}),
      },
      p_lat: signals.fix.lat,
      p_lng: signals.fix.lng,
      p_accuracy_m: signals.fix.accuracy_m,
    });
  } catch (e) {
    console.error('record_checkin failed', e instanceof Error ? e.message : e);
    return json(500, { error: 'internal' });
  }
  // The database has the last word: it re-checks the hourly cap and travel under a lock.
  if (rec.status === 'rejected' && result.status !== 'rejected') {
    result = { ...result, status: 'rejected', courtId: null, reasons: ['rate_limited'] };
  } else if (!rec.repeat && result.status !== 'rejected') {
    // It only ever lowers: verified to pending (fast_travel against a queued check-in).
    result = {
      ...result,
      status: rec.status === 'pending' ? 'pending' : result.status,
      reasons: rec.reasons ?? result.reasons,
    };
  }

  if (review) {
    // Logged every time, with the account, so any use outside App Review is visible.
    console.log(`verify-checkin: review_mode check-in user=${user.id} status=${result.status}`);
    if (result.status !== 'rejected' && !rec.repeat) {
      await deps.rpc('bump_ops_count', { p_name: 'review_mode_checkin' }).catch(() => undefined);
    }
  }

  const court = (reviewCourt?.court_id === result.courtId ? reviewCourt : null) ??
    rows.find((r) => r.court_id === result.courtId) ?? null;
  // No silent swap: when the recorded court is not the one the player tapped (a closed
  // twin's open sibling, or the tapped court out of range), the app says so.
  const hintId = signals.court_id ?? null;
  const hintRow = hintId
    ? (reviewCourt?.court_id === hintId ? reviewCourt : null) ?? rows.find((r) => r.court_id === hintId) ?? null
    : null;
  return json(200, {
    checkin_id: rec.checkin_id,
    status: rec.repeat ? rec.status : result.status,
    score: result.score,
    reasons: result.reasons,
    court: court && result.status !== 'rejected' ? { id: court.court_id, name: court.court_name } : null,
    played_on: rec.played_on,
    points: rec.points,
    new_court: rec.new_court,
    points_reason: rec.repeat ? null : rec.points_reason ?? null,
    scores_points: court?.scores_points ?? false,
    repeat: rec.repeat,
    hint_court_id: hintId,
    hint_court_name: hintRow?.court_name ?? null,
    hint_used: !!hintId && !!court && court.court_id === hintId && result.status !== 'rejected',
  });
}
