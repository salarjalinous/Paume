import AsyncStorage from '@react-native-async-storage/async-storage';

import { MIN_SCORE_PLAYERS } from '@/components/court/score-figure';
import type { MyCheckin } from '@/lib/checkin/mine';
import { MIN_METER_RATINGS } from '@/lib/courts/summary';
import { rankLaterCourts } from '@/lib/ranking/rank-later';
import { clearSetAside, loadSetAside, setAsideForLater } from '@/lib/ranking/set-aside';
import { clearRanking, loadRanking, moveRankedCourt, removeRankedCourt } from '@/lib/ranking/store';
import { MIN_TOP_PLAYERS } from '@/lib/ranking/top';
import { draftFromRating, toMetersPayload, type RatingContext } from '@/lib/ratings/meters';
import { meterLine, scoreLine } from '@/lib/ratings/score-copy';
import { SCORE_RULES } from '@/lib/ratings/score-rules';
import { comparedMeters, EMPTY_TRUST, reportRatings, toRatingTrust } from '@/lib/ratings/trust';

jest.mock('@react-native-async-storage/async-storage', () =>
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

const mockRpc = jest.fn();
const mockSession = { value: { user: { id: 'u1' } } as unknown };
const mockInvoke = jest.fn(async () => ({}));
jest.mock('@/lib/supabase', () => ({
  getSupabase: () => ({
    rpc: (...a: unknown[]) => mockRpc(...a),
    auth: { getSession: async () => ({ data: { session: mockSession.value } }) },
    from: () => ({
      select: () => ({ order: async () => ({ data: [], error: null }) }),
    }),
    functions: { invoke: mockInvoke },
  }),
}));

beforeEach(async () => {
  await AsyncStorage.clear();
  mockRpc.mockReset();
  mockSession.value = { user: { id: 'u1' } };
});

function checkin(p: Partial<MyCheckin> & { courtId: string; day: number }): MyCheckin {
  return {
    id: `ck-${p.courtId}-${p.day}`,
    courtName: `Court ${p.courtId}`,
    surfaces: ['hard'],
    borough: 'Brooklyn',
    playedOn: `2026-12-${String(p.day).padStart(2, '0')}`,
    checkedInAt: new Date(`2026-12-${String(p.day).padStart(2, '0')}T15:00:00Z`),
    status: 'verified',
    hidden: false,
    ...p,
  };
}

describe('score copy (Rule 2)', () => {
  it('says what the score is, its scale and how many players are behind it', () => {
    expect(scoreLine(7.14, 102)).toBe('7.1 of 10 from head-to-head picks by 102 players');
    expect(scoreLine(8, 1)).toBe('8.0 of 10 from head-to-head picks by 1 player');
    expect(meterLine(4.26, 18)).toBe('4.3 of 5 from 18 players');
  });

  it('explains scores with the thresholds the screens and server use', () => {
    const text = SCORE_RULES.map((r) => `${r.title} ${r.body}`).join(' ');
    expect(text).toContain(`${MIN_SCORE_PLAYERS} players`);
    expect(text).toContain(`until ${MIN_TOP_PLAYERS}`);
    expect(text).toContain(`${MIN_METER_RATINGS} players answered`);
    expect(text).toMatch(/preference, not an inspection/);
    expect(text).not.toMatch(/—/);
  });
});

describe('rank later', () => {
  it('lists verified, unranked courts, newest first, one per venue', () => {
    const list = rankLaterCourts(
      [
        checkin({ courtId: 'a', day: 10 }),
        checkin({ courtId: 'b', day: 14 }),
        checkin({ courtId: 'b', day: 12 }),
        checkin({ courtId: 'p', day: 15, status: 'pending' }),
        checkin({ courtId: 'c', day: 13, venueId: 'v1', venueName: 'Parade Ground' }),
        checkin({ courtId: 'c2', day: 11, venueId: 'v1', venueName: 'Parade Ground' }),
      ],
      [],
      [],
    );
    expect(list).toEqual([
      { courtId: 'b', courtName: 'Court b', playedOn: '2026-12-14' },
      { courtId: 'c', courtName: 'Parade Ground', playedOn: '2026-12-13' },
      { courtId: 'a', courtName: 'Court a', playedOn: '2026-12-10' },
    ]);
  });

  it('leaves out ranked courts, ranked venues, set-aside courts and courts no longer listed', () => {
    const checkins = [
      checkin({ courtId: 'a', day: 10 }),
      checkin({ courtId: 'b', day: 11 }),
      checkin({ courtId: 'bubble', day: 12, venueId: 'v1' }),
      checkin({ courtId: 'outdoor', day: 9, venueId: 'v1' }),
      checkin({ courtId: 'gone', day: 13 }),
      checkin({ courtId: 'd', day: 8 }),
    ];
    expect(rankLaterCourts(checkins, ['a', 'outdoor'], ['b'], (id) => id !== 'gone').map((c) => c.courtId)).toEqual(['d']);
    expect(rankLaterCourts(checkins, [], [], () => true, 2)).toHaveLength(2);
  });
});

describe('editing the ranked list on the server', () => {
  it('moves a court with move_ranked_court and keeps the server list on the phone', async () => {
    mockRpc.mockResolvedValueOnce({ data: ['b', 'a', 'c'], error: null });
    expect(await moveRankedCourt('b', -1)).toEqual({ ok: true, list: ['b', 'a', 'c'] });
    expect(mockRpc).toHaveBeenCalledWith('move_ranked_court', { p_court_id: 'b', p_steps: -1 });
    expect(await AsyncStorage.getItem('paume.ranking.v1')).toBe(JSON.stringify(['b', 'a', 'c']));
  });

  it('removes a court, stops Rank later asking about it, and never sends the old list back up', async () => {
    await AsyncStorage.setItem('paume.ranking.v1', JSON.stringify(['a']));
    mockRpc.mockResolvedValueOnce({ data: [], error: null });
    expect(await removeRankedCourt('a')).toEqual({ ok: true, list: [] });
    expect(mockRpc).toHaveBeenCalledWith('remove_ranked_court', { p_court_id: 'a' });
    expect(await loadSetAside()).toEqual(['a']);
    // The next load finds an empty server list and an empty phone list: nothing to re-upload.
    expect(await loadRanking()).toEqual([]);
    expect(mockRpc).toHaveBeenCalledTimes(1);
  });

  it('passes on the server message for player errors, and a plain one otherwise', async () => {
    mockRpc.mockResolvedValueOnce({ data: null, error: { code: 'P0002', message: 'That court is not on your list.' } });
    expect(await moveRankedCourt('x', 1)).toEqual({ ok: false, message: 'That court is not on your list.' });
    mockRpc.mockResolvedValueOnce({ data: null, error: { code: 'PGRST202', message: 'Could not find the function' } });
    expect(await removeRankedCourt('x')).toEqual({
      ok: false,
      message: 'Could not change your list. Check your connection and try again.',
    });
    expect(await loadSetAside()).toEqual([]);
  });

  it('asks to sign in when there is no session', async () => {
    mockSession.value = null;
    expect(await moveRankedCourt('a', 1)).toEqual({ ok: false, message: 'Sign in to change your list.' });
    expect(mockRpc).not.toHaveBeenCalled();
  });

  it('sign-out clears the set-aside courts with the list', async () => {
    await setAsideForLater('a');
    await setAsideForLater('a');
    expect(await loadSetAside()).toEqual(['a']);
    await clearRanking();
    expect(await loadSetAside()).toEqual([]);
    await clearSetAside();
  });
});

describe('prefilling a rating', () => {
  const ctx: RatingContext = { profile: { kind: 'outdoor', access: 'permit', lit: true, surfaces: [] }, night: false };

  it('carries over what describes the court, never what describes the session', () => {
    const draft = draftFromRating({
      surface: 4,
      nets_lines: 2,
      lighting: 5,
      shade: 3,
      wind: 1,
      air: 2,
      temperature: 2,
      value: 4,
      wait: 'over_45',
      lead_time: 'same_day',
      paid: true,
      surface_played: 'clay',
      amenities: { water: true, parking: false, sauna: true },
    });
    expect(draft).toEqual({
      scales: { surface: 4, nets_lines: 2, lighting: 5, shade: 3, value: 4 },
      amenities: { water: true, parking: false },
    });
    // Lighting is asked only after dark, so a day session never sends last time's answer.
    expect(toMetersPayload(draft, ctx)).toEqual({
      surface: 4,
      nets_lines: 2,
      shade: 3,
      value: 4,
      amenities: { water: true, parking: false },
    });
  });

  it('drops values it does not understand', () => {
    expect(draftFromRating({ surface: 7, nets_lines: 2.5, cleanliness: '3' })).toEqual({});
    expect(draftFromRating(null)).toEqual({});
  });
});

describe('trust layer', () => {
  const row = {
    distribution: [
      { id: 'surface', n: 8, counts: [0, 4, 1, 0, 3] },
      { id: 'nets_lines', n: 2, counts: [0, 0, 2, 0, 0] },
      { id: 'cleanliness', n: 5, counts: [1, 1, 1, 1] },
      { id: 'secret', n: 5, counts: [1, 1, 1, 1, 1] },
      { id: 'value', n: 6, counts: [1, 1, 1, 1, 1] },
    ],
    regulars: { players: 3, meters: [{ id: 'surface', mean: '5.0', n: 3 }, { id: 'value', mean: 4, n: 2 }] },
    first_visits: { players: 4, meters: [{ id: 'surface', mean: 2, n: 4 }] },
    regular_visits: 3,
  };

  it('keeps only well formed figures from 3 answers, as the court page does', () => {
    const t = toRatingTrust(row);
    expect(t.spread).toEqual([{ id: 'surface', label: 'Surface', n: 8, counts: [0, 4, 1, 0, 3] }]);
    expect(t.regulars).toEqual({ players: 3, meters: [{ id: 'surface', label: 'Surface', mean: 5, n: 3 }] });
    expect(t.firstVisits).toEqual({ players: 4, meters: [{ id: 'surface', label: 'Surface', mean: 2, n: 4 }] });
    expect(comparedMeters(t).map((m) => [m.id, m.regulars.mean, m.firstVisits.mean])).toEqual([['surface', 5, 2]]);
  });

  it('withholds a group under 3 players and reads nothing from a missing row', () => {
    expect(toRatingTrust({ ...row, regulars: { players: 2, meters: [{ id: 'surface', mean: 5, n: 3 }] } }).regulars).toBeNull();
    expect(toRatingTrust(null)).toEqual(EMPTY_TRUST);
    expect(comparedMeters(EMPTY_TRUST)).toEqual([]);
  });

  it("reports a court's ratings through report_content, naming the court for moderators", async () => {
    mockRpc.mockResolvedValueOnce({ data: 'r1', error: null });
    await reportRatings('c1', 'Sutton East', 'spam');
    expect(mockRpc).toHaveBeenCalledWith('report_content', {
      p_kind: 'ratings',
      p_target: 'c1',
      p_reason: 'spam',
      p_details: 'Ratings at Sutton East',
    });
    expect(mockInvoke).toHaveBeenCalledWith('report-alert', { method: 'POST' });
    mockRpc.mockResolvedValueOnce({ data: null, error: { message: 'too many report attempts' } });
    await expect(reportRatings('c1', 'Sutton East', 'other')).rejects.toThrow(/a lot of reports today/);
  });
});
