import { assertEquals } from '@std/assert';

import {
  type Deps,
  fixAgeSeconds,
  handleVerify,
  MAX_REVIEW_ACCOUNTS,
  parseSignals,
  reviewAccountIds,
  sha256Hex,
  type Signals,
} from './handler.ts';

const A = '00000000-0000-4000-8000-0000000000aa';
const B = '00000000-0000-4000-8000-0000000000bb';
const S = '00000000-0000-4000-8000-0000000000cc';
const NOW = new Date('2027-01-10T15:00:00Z');
const USER = 'u1';

interface World {
  calls: Array<[string, Record<string, unknown>]>;
  session: string;
  attest: 'valid' | 'invalid' | 'unavailable';
  attestSeen: string[];
  candidates: unknown[];
  trusted?: boolean;
  dbStatus?: string;
  repeat?: boolean;
  dbReasons?: string[];
  pointsReason?: string | null;
  dbPoints?: number;
  lastCheckin?: { at: string; lat: number; lng: number };
  review?: boolean;
  /** What review_checkin_court answers: the tapped court when public and open today. */
  reviewCourts?: Record<string, string>;
}

function fakeDeps(over: Partial<World> = {}): { deps: Deps; world: World } {
  const world: World = {
    calls: [],
    session: 'ok',
    attest: 'valid',
    attestSeen: [],
    candidates: [
      { court_id: A, court_name: 'Central Park Tennis Center', distance_m: 20, radius_m: 120, scores_points: true },
      { court_id: B, court_name: 'North Meadow', distance_m: 90, radius_m: 80, scores_points: true },
    ],
    ...over,
  };
  const deps: Deps = {
    now: () => NOW,
    userFromRequest: (req) => Promise.resolve(req.headers.get('authorization') ? { id: USER } : null),
    rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
      world.calls.push([fn, args]);
      const out: Record<string, unknown> = {
        session_nonce: 'n'.repeat(64),
        consume_checkin_session: [{ state: world.session, opened_at: new Date(NOW.getTime() - 60_000).toISOString() }],
        checkin_behavior: [{
          checkins_last_hour: 0,
          checkins_last_10_min: 0,
          last_checked_in_at: world.lastCheckin?.at ?? null,
          last_lat: world.lastCheckin?.lat ?? null,
          last_lng: world.lastCheckin?.lng ?? null,
          account_created_at: '2026-12-01T00:00:00Z',
        }],
        checkin_candidates: world.candidates,
        review_checkin_court: (() => {
          const id = args.p_court_id as string;
          const name = world.reviewCourts?.[id];
          return name ? [{ court_id: id, court_name: name, venue_id: null }] : [];
        })(),
        bump_ops_count: null,
        record_checkin: [{
          checkin_id: 'k1',
          played_on: '2027-01-10',
          points: world.dbPoints ?? 35,
          repeat: world.repeat ?? false,
          status: world.dbStatus ?? 'verified',
          new_court: (world.dbPoints ?? 35) === 35,
          reasons: world.dbReasons,
          points_reason: world.pointsReason ?? null,
        }],
      };
      return Promise.resolve(out[fn] as T);
    },
    isTrustedTester: () => !!world.trusted,
    isReviewAccount: () => !!world.review,
    verifyAttest: (input) => {
      world.attestSeen.push(input.clientData);
      return Promise.resolve(world.attest);
    },
  };
  return { deps, world };
}

const signals = (over: Partial<Signals> = {}): Signals => ({
  session_id: S,
  court_id: A,
  checked_in_at: new Date(NOW.getTime() - 5_000).toISOString(),
  fix: { lat: 40.7896, lng: -73.9621, accuracy_m: 8, at: new Date(NOW.getTime() - 8_000).toISOString(), mocked: false },
  ...over,
});

function request(s: Signals | string, attest: unknown = { key_id: 'k', assertion: 'a' }, auth = true): Request {
  const raw = typeof s === 'string' ? s : JSON.stringify(s);
  return new Request('http://x', {
    method: 'POST',
    headers: auth ? { authorization: 'Bearer t' } : {},
    body: JSON.stringify({ signals: raw, app_attest: attest == null ? undefined : JSON.stringify(attest) }),
  });
}

Deno.test('a clean, attested check-in at the tapped court is verified and recorded', async () => {
  const { deps, world } = fakeDeps();
  const res = await handleVerify(request(signals()), deps);
  const body = await res.json();
  assertEquals(res.status, 200);
  assertEquals(body.status, 'verified');
  assertEquals(body.court, { id: A, name: 'Central Park Tennis Center' });
  assertEquals(body.points, 35);
  const rec = world.calls.find(([fn]) => fn === 'record_checkin')![1];
  assertEquals(rec.p_court_id, A);
  assertEquals(rec.p_session_id, S);
  // Signals stored on the check-in never carry coordinates.
  assertEquals(JSON.stringify(rec.p_signals).includes('40.78'), false);
});

Deno.test('the assertion signs the nonce and the raw signals string', async () => {
  const { deps, world } = fakeDeps();
  const raw = JSON.stringify(signals());
  await handleVerify(request(raw), deps);
  assertEquals(world.attestSeen, ['n'.repeat(64) + await sha256Hex(new TextEncoder().encode(raw))]);
});

Deno.test('the tapped court wins over a nearer one when both are in range', async () => {
  const { deps } = fakeDeps();
  const body = await (await handleVerify(request(signals({ court_id: B })), deps)).json();
  assertEquals(body.court.id, B);
});

Deno.test('winter at a twin venue: tapping the closed outdoor row records the open bubble, and says so', async () => {
  const { deps, world } = fakeDeps({
    candidates: [
      { court_id: A, court_name: 'McCarren Park', distance_m: 3, radius_m: 100, scores_points: false, venue_id: 'v1' },
      {
        court_id: B,
        court_name: 'McCarren Tennis Center',
        distance_m: 6,
        radius_m: 100,
        scores_points: true,
        venue_id: 'v1',
      },
    ],
  });
  const body = await (await handleVerify(request(signals({ court_id: A })), deps)).json();
  assertEquals(body.court, { id: B, name: 'McCarren Tennis Center' });
  assertEquals(body.scores_points, true);
  assertEquals([body.hint_court_id, body.hint_court_name, body.hint_used], [A, 'McCarren Park', false]);
  assertEquals(world.calls.find(([fn]) => fn === 'record_checkin')![1].p_court_id, B);
});

Deno.test('the tapped court is reported as used when it is the one recorded', async () => {
  const { deps } = fakeDeps();
  const body = await (await handleVerify(request(signals()), deps)).json();
  assertEquals([body.hint_court_id, body.hint_used], [A, true]);
  const far = await (await handleVerify(request(signals({ court_id: S })), fakeDeps().deps)).json();
  // Tapped a court out of range: the nearest is recorded and the app is told.
  assertEquals([far.court.id, far.hint_court_id, far.hint_court_name, far.hint_used], [A, S, null, false]);
});

Deno.test('mocked location and reused sessions are rejected with no court', async () => {
  for (
    const [world, s, reason] of [
      [{}, signals({ fix: { ...signals().fix, mocked: true } }), 'mock_location'],
      [{ session: 'used' }, signals(), 'session_used'],
    ] as const
  ) {
    const { deps, world: w } = fakeDeps(world);
    const body = await (await handleVerify(request(s), deps)).json();
    assertEquals([body.status, body.reasons, body.court], ['rejected', [reason], null]);
    assertEquals(w.calls.find(([fn]) => fn === 'record_checkin')![1].p_court_id, null);
  }
});

Deno.test('no court in range is rejected as not_at_court', async () => {
  const { deps } = fakeDeps({ candidates: [] });
  const body = await (await handleVerify(request(signals()), deps)).json();
  assertEquals(body.reasons, ['not_at_court']);
});

Deno.test('a malformed assertion is a hard fail; a missing one caps at pending', async () => {
  const bad = fakeDeps();
  const req = new Request('http://x', {
    method: 'POST',
    headers: { authorization: 'Bearer t' },
    body: JSON.stringify({ signals: JSON.stringify(signals()), app_attest: '{nope' }),
  });
  assertEquals((await (await handleVerify(req, bad.deps)).json()).reasons, ['attest_invalid']);
  const none = fakeDeps({ dbStatus: 'pending' });
  const body = await (await handleVerify(request(signals(), null), none.deps)).json();
  assertEquals(body.status, 'pending');
  assertEquals(body.reasons.includes('unattested'), true);
});

Deno.test('offline check-ins (no session) are pending at best and store no session', async () => {
  const { deps, world } = fakeDeps({ dbStatus: 'pending' });
  const body = await (await handleVerify(request(signals({ session_id: null })), deps)).json();
  assertEquals(body.status, 'pending');
  assertEquals(world.calls.some(([fn]) => fn === 'consume_checkin_session'), false);
  assertEquals(world.calls.find(([fn]) => fn === 'record_checkin')![1].p_session_id, null);
});

Deno.test('impossible travel since the last check-in is rejected', async () => {
  const { deps } = fakeDeps({
    lastCheckin: { at: new Date(NOW.getTime() - 600_000).toISOString(), lat: 34.05, lng: -118.24 },
  });
  const body = await (await handleVerify(request(signals()), deps)).json();
  assertEquals(body.reasons, ['impossible_travel']);
});

Deno.test('the database cap overrides a verified score', async () => {
  const { deps } = fakeDeps({ dbStatus: 'rejected' });
  const body = await (await handleVerify(request(signals()), deps)).json();
  assertEquals([body.status, body.reasons, body.court], ['rejected', ['rate_limited'], null]);
});

Deno.test('fast travel between courts is sent to the database as pending', async () => {
  // Brooklyn (about 11 km away) 6 minutes ago: over 80 km/h, under 300.
  const { deps, world } = fakeDeps({
    dbStatus: 'pending',
    lastCheckin: { at: new Date(NOW.getTime() - 360_000).toISOString(), lat: 40.691, lng: -73.976 },
  });
  const body = await (await handleVerify(request(signals()), deps)).json();
  const rec = world.calls.find(([fn]) => fn === 'record_checkin')![1];
  assertEquals(rec.p_status, 'pending');
  assertEquals((rec.p_reasons as string[]).includes('fast_travel'), true);
  assertEquals(body.status, 'pending');
  assertEquals(body.court, { id: A, name: 'Central Park Tennis Center' });
});

Deno.test('normal play between courts stays verified', async () => {
  // Brooklyn an hour ago: about 11 km/h.
  const { deps, world } = fakeDeps({
    lastCheckin: { at: new Date(NOW.getTime() - 3600_000).toISOString(), lat: 40.691, lng: -73.976 },
  });
  const body = await (await handleVerify(request(signals()), deps)).json();
  assertEquals(world.calls.find(([fn]) => fn === 'record_checkin')![1].p_status, 'verified');
  assertEquals([body.status, body.points, body.points_reason], ['verified', 35, null]);
});

Deno.test('the database can lower verified to pending; its reasons are returned', async () => {
  // A queued check-in stamped just before this one, far away: only the database sees it.
  const { deps } = fakeDeps({ dbStatus: 'pending', dbReasons: ['inside_geofence', 'fast_travel'], dbPoints: 0 });
  const body = await (await handleVerify(request(signals()), deps)).json();
  assertEquals([body.status, body.reasons, body.points], ['pending', ['inside_geofence', 'fast_travel'], 0]);
});

Deno.test('a verified check-in with no points carries the reason code', async () => {
  for (const reason of ['outside_hours', 'points_cooldown', 'daily_court_cap', 'court_not_scoring']) {
    const { deps } = fakeDeps({ dbPoints: 0, pointsReason: reason, dbReasons: ['inside_geofence', reason] });
    const body = await (await handleVerify(request(signals()), deps)).json();
    assertEquals([body.status, body.points, body.points_reason], ['verified', 0, reason], reason);
    assertEquals(body.reasons.includes(reason), true, reason);
  }
});

Deno.test('a same-day repeat reports the first check-in', async () => {
  const { deps } = fakeDeps({ repeat: true });
  const body = await (await handleVerify(request(signals()), deps)).json();
  assertEquals(body.repeat, true);
});

Deno.test('input validation', async () => {
  const { deps } = fakeDeps();
  assertEquals((await handleVerify(request(signals(), null, false), deps)).status, 401);
  assertEquals((await handleVerify(new Request('http://x'), deps)).status, 405);
  assertEquals((await handleVerify(request('{"fix":{}}'), deps)).status, 400);
  const old = signals({ checked_in_at: new Date(NOW.getTime() - 25 * 3600_000).toISOString() });
  assertEquals((await handleVerify(request(old), deps)).status, 422);
  const huge = new Request('http://x', {
    method: 'POST',
    headers: { authorization: 'Bearer t' },
    body: 'x'.repeat(20_000),
  });
  assertEquals((await handleVerify(huge, deps)).status, 413);
  assertEquals(typeof parseSignals(JSON.stringify(signals({ court_id: 'nope' }))), 'string');
  assertEquals(fixAgeSeconds('2027-01-10T14:59:50Z', NOW), 10);
  assertEquals(fixAgeSeconds(undefined, NOW), null);
});

// App Review mode (docs/specs/checkin.md section 4.3) ------------------------------------------

const FAR = {
  lat: 37.3349,
  lng: -122.009,
  accuracy_m: 12,
  at: new Date(NOW.getTime() - 8_000).toISOString(),
  mocked: false,
};
const reviewWorld = (over: Partial<World> = {}) =>
  fakeDeps({
    review: true,
    candidates: [],
    attest: 'unavailable',
    reviewCourts: { [A]: 'Central Park Tennis Center' },
    dbPoints: 0,
    pointsReason: 'review_mode',
    ...over,
  });

Deno.test('review mode: a review account far from New York is checked in at the tapped open court, verified, no points', async () => {
  const { deps, world } = reviewWorld();
  const body = await (await handleVerify(request(signals({ fix: FAR }), null), deps)).json();
  assertEquals(body.status, 'verified');
  assertEquals(body.reasons, ['review_mode']);
  assertEquals(body.court, { id: A, name: 'Central Park Tennis Center' });
  assertEquals([body.points, body.points_reason, body.hint_used], [0, 'review_mode', true]);
  const rec = world.calls.find(([fn]) => fn === 'record_checkin')![1];
  assertEquals([rec.p_court_id, rec.p_status, rec.p_reasons, rec.p_score], [A, 'verified', ['review_mode'], 0]);
  assertEquals((rec.p_signals as Record<string, unknown>).review_mode, true);
  assertEquals(world.calls.find(([fn]) => fn === 'review_checkin_court')![1], { p_court_id: A });
  assertEquals(world.calls.find(([fn]) => fn === 'bump_ops_count')![1], { p_name: 'review_mode_checkin' });
});

Deno.test('review mode: even at the court, a review account never takes the scoring path', async () => {
  const { deps, world } = reviewWorld({ candidates: fakeDeps().world.candidates, attest: 'valid' });
  const body = await (await handleVerify(request(signals()), deps)).json();
  assertEquals([body.status, body.reasons], ['verified', ['review_mode']]);
  assertEquals(world.calls.find(([fn]) => fn === 'record_checkin')![1].p_reasons, ['review_mode']);
});

Deno.test('review mode: a closed, private or unknown court is refused', async () => {
  const { deps, world } = reviewWorld({ reviewCourts: {} });
  const body = await (await handleVerify(request(signals({ fix: FAR }), null), deps)).json();
  assertEquals([body.status, body.reasons, body.court], ['rejected', ['review_court_unavailable'], null]);
  assertEquals(world.calls.find(([fn]) => fn === 'record_checkin')![1].p_status, 'rejected');
  assertEquals(world.calls.some(([fn]) => fn === 'bump_ops_count'), false);
});

Deno.test('review mode: no tapped court and nothing nearby is refused without a court lookup', async () => {
  const { deps, world } = reviewWorld();
  const body = await (await handleVerify(request(signals({ fix: FAR, court_id: null }), null), deps)).json();
  assertEquals([body.status, body.reasons], ['rejected', ['review_court_unavailable']]);
  assertEquals(world.calls.some(([fn]) => fn === 'review_checkin_court'), false);
});

Deno.test('review mode: a simulated fix, a used session and a failing assertion still reject', async () => {
  const mocked = reviewWorld();
  assertEquals(
    (await (await handleVerify(request(signals({ fix: { ...FAR, mocked: true } }), null), mocked.deps)).json())
      .reasons,
    ['mock_location'],
  );
  const used = reviewWorld({ session: 'used' });
  assertEquals((await (await handleVerify(request(signals({ fix: FAR }), null), used.deps)).json()).reasons, [
    'session_used',
  ]);
  const bad = reviewWorld({ attest: 'invalid' });
  assertEquals((await (await handleVerify(request(signals({ fix: FAR })), bad.deps)).json()).reasons, [
    'attest_invalid',
  ]);
});

Deno.test('review mode: a player far from every court is still not at a court', async () => {
  const { deps, world } = fakeDeps({ candidates: [], reviewCourts: { [A]: 'Central Park Tennis Center' } });
  const body = await (await handleVerify(request(signals({ fix: FAR })), deps)).json();
  assertEquals([body.status, body.reasons], ['rejected', ['not_at_court']]);
  assertEquals(world.calls.some(([fn]) => fn === 'review_checkin_court'), false);
});

Deno.test('REVIEW_ACCOUNT_IDS: user ids only, and a long list turns review mode off', () => {
  const ids = Array.from(
    { length: MAX_REVIEW_ACCOUNTS + 1 },
    (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
  );
  assertEquals([...reviewAccountIds(` ${A.toUpperCase()} , not-an-id,,${B}`)], [A, B]);
  assertEquals(reviewAccountIds(undefined).size, 0);
  assertEquals(reviewAccountIds(ids.slice(0, MAX_REVIEW_ACCOUNTS).join(',')).size, MAX_REVIEW_ACCOUNTS);
  const warned: string[] = [];
  assertEquals(reviewAccountIds(ids.join(','), (m) => warned.push(m)).size, 0);
  assertEquals(warned.length, 1);
});
