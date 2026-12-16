import { assertEquals } from '@std/assert';

import {
  behaviorScore,
  geoScore,
  pickCourt,
  scoreCheckin,
  type ScoreInput,
  scoreReviewCheckin,
  sessionScore,
  speedKmh,
  THRESHOLDS,
} from './score.ts';

const base = (over: Partial<ScoreInput> = {}): ScoreInput => ({
  candidates: [{ courtId: 'a', distanceM: 20, radiusM: 100 }],
  hintCourtId: 'a',
  accuracyM: 10,
  mocked: false,
  session: 'ok',
  inSession: true,
  attest: 'valid',
  checkinsLastHour: 0,
  checkinsLast10Min: 0,
  accountAgeH: 500,
  speedKmhSinceLast: null,
  trustedTester: false,
  fixAgeS: 5,
  ...over,
});

Deno.test('a clean check-in inside the geofence is verified', () => {
  const r = scoreCheckin(base());
  assertEquals(r.status, 'verified');
  assertEquals(r.score, 1);
  assertEquals(r.courtId, 'a');
  assertEquals(r.reasons, ['inside_geofence']);
});

Deno.test('hard fails reject whatever the score', () => {
  const cases: Array<[string, Partial<ScoreInput>, string]> = [
    ['mock location', { mocked: true }, 'mock_location'],
    ['missing session', { session: 'missing' }, 'session_missing'],
    ['used session', { session: 'used' }, 'session_used'],
    ['expired session', { session: 'expired' }, 'session_expired'],
    ['outside session', { inSession: false }, 'checkin_out_of_session'],
    ['bad attestation', { attest: 'invalid' }, 'attest_invalid'],
    ['rate limit', { checkinsLastHour: 12 }, 'rate_limited'],
    ['impossible travel', { speedKmhSinceLast: 301 }, 'impossible_travel'],
    ['no court in range', { candidates: [] }, 'not_at_court'],
  ];
  for (const [name, over, reason] of cases) {
    const r = scoreCheckin(base(over));
    assertEquals([r.status, r.reasons], ['rejected', [reason]], name);
    assertEquals(r.courtId, null, name);
  }
});

Deno.test('300 km/h is allowed, faster is not', () => {
  assertEquals(scoreCheckin(base({ speedKmhSinceLast: 300 })).status, 'verified');
});

Deno.test('over 80 km/h between courts more than 1 km apart is pending for review', () => {
  const fast = scoreCheckin(base({ speedKmhSinceLast: 81, travelMSinceLast: 1200 }));
  assertEquals(fast.status, 'pending');
  assertEquals(fast.courtId, 'a');
  assertEquals(fast.reasons.includes('fast_travel'), true);
  assertEquals(scoreCheckin(base({ speedKmhSinceLast: 299, travelMSinceLast: 12_000 })).status, 'pending');
  // Normal play: a subway ride, a short hop between neighboring courts, or an unknown distance.
  assertEquals(scoreCheckin(base({ speedKmhSinceLast: 25, travelMSinceLast: 12_000 })).status, 'verified');
  assertEquals(scoreCheckin(base({ speedKmhSinceLast: 80, travelMSinceLast: 12_000 })).status, 'verified');
  assertEquals(scoreCheckin(base({ speedKmhSinceLast: 150, travelMSinceLast: 900 })).status, 'verified');
  assertEquals(scoreCheckin(base({ speedKmhSinceLast: 150, travelMSinceLast: null })).status, 'verified');
  // Over 300 km/h is still a hard fail.
  assertEquals(scoreCheckin(base({ speedKmhSinceLast: 301, travelMSinceLast: 12_000 })).status, 'rejected');
});

Deno.test('without a valid attestation a check-in is pending at best, unless an allowlisted tester', () => {
  const u = scoreCheckin(base({ attest: 'unavailable' }));
  assertEquals(u.status, 'pending');
  assertEquals(u.reasons.includes('unattested'), true);
  assertEquals(scoreCheckin(base({ attest: 'unavailable', trustedTester: true })).status, 'verified');
});

Deno.test('caps: offline, low accuracy, stale or future fix', () => {
  const offline = scoreCheckin(base({ session: 'offline' }));
  assertEquals(offline.status, 'pending');
  assertEquals(offline.reasons.includes('offline_queue'), true);
  assertEquals(
    scoreCheckin(base({ accuracyM: 150, candidates: [{ courtId: 'a', distanceM: 10, radiusM: 100 }] })).reasons
      .includes('low_accuracy'),
    true,
  );
  assertEquals(scoreCheckin(base({ fixAgeS: 121 })).reasons.includes('stale_fix'), true);
  assertEquals(scoreCheckin(base({ fixAgeS: -11 })).reasons.includes('stale_fix'), true);
  assertEquals(scoreCheckin(base({ fixAgeS: null })).status, 'pending');
});

Deno.test('threshold boundaries', () => {
  // geo 0.6 (just outside), device 1, session 1, behavior 1 = 0.3 + 0.2 + 0.15 + 0.15 = 0.8
  const edge = scoreCheckin(base({ candidates: [{ courtId: 'a', distanceM: 108, radiusM: 100 }], accuracyM: 10 }));
  assertEquals(edge.score, THRESHOLDS.verified);
  assertEquals(edge.status, 'verified');
  // Far outside with a good fix: geo 0, score 0.5, pending.
  const far = scoreCheckin(base({ candidates: [{ courtId: 'a', distanceM: 300, radiusM: 100 }] }));
  assertEquals(far.score, 0.5);
  assertEquals(far.status, 'pending');
  // New account bursting far outside: rejected.
  const bad = scoreCheckin(base({
    candidates: [{ courtId: 'a', distanceM: 300, radiusM: 100 }],
    accountAgeH: 1,
    checkinsLast10Min: 4,
  }));
  assertEquals(bad.status, 'rejected');
});

// Twin venue: a Parks outdoor site and its winter bubble, a few meters apart (one venue).
const outdoorWinter = { courtId: 'outdoor', distanceM: 4, radiusM: 100, scoresPoints: false, venueId: 'v1' };
const bubbleWinter = { courtId: 'bubble', distanceM: 9, radiusM: 100, scoresPoints: true, venueId: 'v1' };
const outdoorSummer = { ...outdoorWinter, scoresPoints: true };
const bubbleSummer = { ...bubbleWinter, scoresPoints: false };

Deno.test('winter: the open bubble wins over its closed outdoor twin, tapped or not', () => {
  const winter = [outdoorWinter, bubbleWinter];
  assertEquals(pickCourt(winter, null)?.courtId, 'bubble');
  assertEquals(pickCourt(winter, 'outdoor')?.courtId, 'bubble');
  assertEquals(pickCourt(winter, 'bubble')?.courtId, 'bubble');
  assertEquals(scoreCheckin(base({ candidates: winter, hintCourtId: 'outdoor' })).courtId, 'bubble');
});

Deno.test('summer: the open outdoor courts win over the packed-away bubble', () => {
  const summer = [outdoorSummer, bubbleSummer];
  assertEquals(pickCourt(summer, null)?.courtId, 'outdoor');
  assertEquals(pickCourt(summer, 'bubble')?.courtId, 'outdoor');
});

Deno.test('ties go by distance, and the tapped row wins a tie', () => {
  const bothOpen = [{ ...bubbleWinter, distanceM: 30 }, { ...outdoorSummer, distanceM: 12 }];
  assertEquals(pickCourt(bothOpen, null)?.courtId, 'outdoor');
  assertEquals(pickCourt(bothOpen, 'bubble')?.courtId, 'bubble');
  const bothClosed = [{ ...outdoorWinter, distanceM: 30 }, { ...bubbleSummer, distanceM: 12 }];
  assertEquals(pickCourt(bothClosed, null)?.courtId, 'bubble');
  assertEquals(pickCourt(bothClosed, 'outdoor')?.courtId, 'outdoor');
});

Deno.test('an open court at another venue never beats the venue the player is at', () => {
  const closedHere = { courtId: 'here', distanceM: 10, radiusM: 100, scoresPoints: false, venueId: null };
  const openNextDoor = { courtId: 'next', distanceM: 120, radiusM: 100, scoresPoints: true, venueId: 'v2' };
  assertEquals(pickCourt([closedHere, openNextDoor], null)?.courtId, 'here');
  assertEquals(pickCourt([openNextDoor, closedHere], 'here')?.courtId, 'here');
  // The tapped row is out of range: the nearest venue decides, then its open row.
  assertEquals(pickCourt([outdoorWinter, bubbleWinter, openNextDoor], 'elsewhere')?.courtId, 'bubble');
});

Deno.test('the tapped court wins when it is in range, otherwise the nearest', () => {
  const two = [{ courtId: 'b', distanceM: 60, radiusM: 100 }, { courtId: 'a', distanceM: 20, radiusM: 100 }];
  assertEquals(pickCourt(two, 'b')?.courtId, 'b');
  assertEquals(pickCourt(two, 'zzz')?.courtId, 'a');
  assertEquals(pickCourt(two, null)?.courtId, 'a');
  assertEquals(pickCourt([], 'a'), null);
  assertEquals(
    scoreCheckin(base({ candidates: two, hintCourtId: 'b' })).reasons.includes('several_courts_nearby'),
    true,
  );
});

Deno.test('component scores', () => {
  assertEquals(geoScore(50, 100, 10), 1);
  assertEquals(geoScore(110, 100, 10), 0.5);
  assertEquals(geoScore(500, 100, 10), 0);
  assertEquals(sessionScore('ok', 5), 1);
  assertEquals(sessionScore('ok', 60), 0.6);
  assertEquals(sessionScore('offline', 5), 0.4);
  assertEquals(behaviorScore(1, 0), 0.5);
  assertEquals(behaviorScore(1, 4), 0);
  assertEquals(speedKmh(1000, 3600), 1);
  assertEquals(speedKmh(100, 0), Infinity);
});

Deno.test('review mode: verified at the given court with one reason, whatever the distance or travel speed', () => {
  const r = scoreReviewCheckin(base({ candidates: [], speedKmhSinceLast: 4000, attest: 'unavailable' }), {
    courtId: 'c9',
  });
  assertEquals([r.status, r.courtId, r.reasons, r.score], ['verified', 'c9', ['review_mode'], 0]);
});

Deno.test('review mode: the hourly cap and an unavailable court still reject', () => {
  assertEquals(scoreReviewCheckin(base({ checkinsLastHour: 12 }), { courtId: 'c9' }).reasons, ['rate_limited']);
  assertEquals(scoreReviewCheckin(base(), null).reasons, ['review_court_unavailable']);
});
