import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import * as Location from 'expo-location';
import { AppState } from 'react-native';

import { useCourtSummaryState } from '@/hooks/use-court-summary';
import { useMapCenter } from '@/hooks/use-map-center';
import { saveUsername, signOut, useProfile } from '@/lib/auth/profile';
import { submitCheckin } from '@/lib/checkin/client';
import { useMyRecord } from '@/lib/checkin/mine';
import { EMPTY_SUMMARY, type CourtSummaryData } from '@/lib/courts/summary';
import {
  ALL_TOPICS,
  invalidate,
  refreshIfStale,
  resetRefreshForTests,
  STALE_AFTER_MS,
  topicVersion,
  useTopicVersion,
  type Topic,
} from '@/lib/data/refresh';
import { useRefreshOnAccountChange, useRefreshOnForeground } from '@/lib/data/use-refresh';
import { clearRanking, saveRanking } from '@/lib/ranking/store';
import { useMyRanking } from '@/lib/ranking/use-my-ranking';
import { rateCourt } from '@/lib/ratings/api';

jest.mock('@react-native-async-storage/async-storage', () =>
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('expo-location', () => ({
  getForegroundPermissionsAsync: jest.fn(async () => ({ status: 'granted' })),
  requestForegroundPermissionsAsync: jest.fn(async () => ({ status: 'granted' })),
  getCurrentPositionAsync: jest.fn(),
  Accuracy: { Balanced: 3 },
}));

/** The signed-in session, as useSession would return it. Tests switch accounts by changing it. */
const mockAuth: { session: { user: { id: string } } | null | undefined } = { session: { user: { id: 'u1' } } };
jest.mock('@/lib/auth/session', () => ({ useSession: () => mockAuth.session }));

/** What the fake database answers, by table, for the signed-in user. */
const mockDb: {
  checkins: unknown[];
  points: unknown[];
  profile: unknown;
  ranking: string[];
  error: unknown;
} = { checkins: [], points: [], profile: null, ranking: [], error: null };
const mockAuthListeners: ((event: string, s: unknown) => void)[] = [];
const mockRpc = jest.fn(async (_fn: string, _args?: unknown) => ({ data: null as unknown, error: null as unknown }));
jest.mock('@/lib/supabase', () => {
  const answer = (table: string) => {
    if (table === 'checkins') return { data: mockDb.checkins, error: mockDb.error };
    if (table === 'points_ledger') return { data: mockDb.points, error: mockDb.error };
    return { data: null, error: mockDb.error };
  };
  const query = (table: string) => {
    const q: Record<string, unknown> = {};
    for (const m of ['select', 'in', 'order', 'limit', 'eq', 'update']) q[m] = () => q;
    q.maybeSingle = async () => ({ data: mockDb.profile, error: mockDb.error });
    q.then = (ok: (v: unknown) => unknown, bad: (e: unknown) => unknown) =>
      Promise.resolve(answer(table)).then(ok, bad);
    return q;
  };
  return {
    getSupabase: () => ({
      from: query,
      rpc: (fn: string, args: unknown) => mockRpc(fn, args),
      auth: {
        signOut: async () => ({ error: null }),
        getSession: async () => ({ data: { session: { access_token: 't', user: { id: 'u1' } } } }),
        onAuthStateChange: (cb: (event: string, s: unknown) => void) => {
          mockAuthListeners.push(cb);
          return { data: { subscription: { unsubscribe: () => mockAuthListeners.splice(mockAuthListeners.indexOf(cb), 1) } } };
        },
      },
    }),
  };
});

const checkinRow = (id: string) => ({
  id,
  court_id: 'c1',
  played_on: '2026-12-16',
  checked_in_at: '2026-12-16T15:00:00Z',
  status: 'verified',
  hide_from_activity: false,
  courts: { name: 'Court One', surfaces: ['hard'], borough: 'Queens' },
});

const versions = () => Object.fromEntries(ALL_TOPICS.map((t) => [t, topicVersion(t)])) as Record<Topic, number>;

beforeEach(async () => {
  resetRefreshForTests();
  mockAuth.session = { user: { id: 'u1' } };
  mockDb.checkins = [];
  mockDb.points = [];
  mockDb.profile = null;
  mockDb.error = null;
  mockRpc.mockReset();
  mockRpc.mockImplementation(async () => ({ data: null, error: null }));
  await AsyncStorage.clear();
});

describe('the refresh bus', () => {
  it('bumps only the topics it is told about', () => {
    invalidate('checkins', 'profile');
    expect(versions()).toEqual({ checkins: 1, profile: 1, 'court-summary': 0, location: 0, ranking: 0, saved: 0, logged: 0, hitlog: 0, photos: 0 });
  });

  it('re-renders a component reading a topic when it is invalidated', async () => {
    const { result } = await renderHook(() => useTopicVersion('checkins'));
    expect(result.current).toBe(0);
    await act(async () => invalidate('checkins'));
    expect(result.current).toBe(1);
    await act(async () => invalidate('ranking'));
    expect(result.current).toBe(1);
  });

  it('a focus or foreground refresh skips data reloaded in the last 30 seconds', () => {
    const now = jest.spyOn(Date, 'now').mockReturnValue(1_000_000);
    expect(refreshIfStale(['checkins', 'location'])).toEqual(['checkins', 'location']);
    now.mockReturnValue(1_000_000 + STALE_AFTER_MS - 1);
    expect(refreshIfStale(['checkins', 'location'])).toEqual([]);
    invalidate('location');
    now.mockReturnValue(1_000_000 + STALE_AFTER_MS);
    expect(refreshIfStale(['checkins', 'location'])).toEqual(['checkins']);
    now.mockRestore();
  });

  it('reloads stale data when the app comes back to the foreground', async () => {
    let onChange: (s: string) => void = () => {};
    const remove = jest.fn();
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, cb) => {
      onChange = cb as (s: string) => void;
      return { remove } as never;
    });
    const { unmount } = await renderHook(() => useRefreshOnForeground());
    await act(async () => onChange('background'));
    expect(topicVersion('checkins')).toBe(0);
    await act(async () => onChange('active'));
    expect(versions()).toEqual({ checkins: 1, profile: 1, 'court-summary': 1, location: 1, ranking: 1, saved: 1, logged: 1, hitlog: 1, photos: 1 });
    await unmount();
    expect(remove).toHaveBeenCalled();
  });

  it('reloads everything when the signed-in account changes, not on the first session event', async () => {
    mockAuthListeners.length = 0;
    await renderHook(() => useRefreshOnAccountChange());
    const emit = (id: string | null) => mockAuthListeners.forEach((l) => l('X', id ? { user: { id } } : null));
    await act(async () => emit('u1'));
    expect(topicVersion('profile')).toBe(0);
    await act(async () => emit('u1'));
    expect(topicVersion('profile')).toBe(0);
    await act(async () => emit(null));
    expect(versions()).toEqual({ checkins: 1, profile: 1, 'court-summary': 1, location: 1, ranking: 1, saved: 1, logged: 1, hitlog: 1, photos: 1 });
    await act(async () => emit('u2'));
    expect(topicVersion('ranking')).toBe(2);
  });
});

describe('writes invalidate what they change', () => {
  it('a saved username refreshes the profile everywhere', async () => {
    expect(await saveUsername('u1', 'salar')).toBe('ok');
    expect(versions()).toMatchObject({ profile: 1, checkins: 0 });
  });

  it('a rating refreshes the court summary', async () => {
    expect(await rateCourt('k1', { surface: 4 })).toEqual({ ok: true });
    expect(versions()).toMatchObject({ 'court-summary': 1, checkins: 0 });
  });

  it('a rank refreshes the list and the court summary ("You rank it")', async () => {
    await saveRanking(['c1', 'c2']);
    expect(versions()).toMatchObject({ ranking: 1, 'court-summary': 1 });
  });

  it('a check-in refreshes the record and the court summary; a rejected one changes nothing', async () => {
    process.env.EXPO_PUBLIC_SUPABASE_URL = 'https://example.supabase.co';
    const reply = (status: string) =>
      jest.spyOn(global, 'fetch').mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ status }) } as Response);
    reply('verified');
    await submitCheckin({} as never);
    expect(versions()).toMatchObject({ checkins: 1, 'court-summary': 1 });
    reply('rejected');
    await submitCheckin({} as never);
    expect(versions()).toMatchObject({ checkins: 1, 'court-summary': 1 });
  });
});

describe('hooks reload in place when invalidated', () => {
  it('useMyRecord shows a new check-in after invalidation, keeping the old record meanwhile', async () => {
    mockDb.checkins = [checkinRow('k1')];
    const { result } = await renderHook(() => useMyRecord());
    await waitFor(() => expect(result.current.mode).toBe('mine'));
    mockDb.checkins = [checkinRow('k2'), checkinRow('k1')];
    await act(async () => invalidate('checkins'));
    await waitFor(() => expect(result.current.mode === 'mine' && result.current.checkins.length).toBe(2));
  });

  it('useProfile picks up a new username after invalidation', async () => {
    mockDb.profile = { id: 'u1', username: null, created_at: '2026-12-13T20:00:00Z' };
    const { result } = await renderHook(() => useProfile());
    await waitFor(() => expect(result.current.profile).toMatchObject({ username: null }));
    mockDb.profile = { id: 'u1', username: 'salar', created_at: '2026-12-13T20:00:00Z' };
    await act(async () => invalidate('profile'));
    await waitFor(() => expect(result.current.profile?.username).toBe('salar'));
  });

  it('useCourtSummaryState reloads after a rating, without blanking the page meanwhile', async () => {
    let n = 3;
    const load = jest.fn(async (): Promise<CourtSummaryData> => ({ ...EMPTY_SUMMARY, ratings: n }));
    const { result } = await renderHook(() => useCourtSummaryState('c1', load));
    await waitFor(() => expect(result.current.data.ratings).toBe(3));
    n = 4;
    await act(async () => invalidate('court-summary'));
    expect(result.current.loaded).toBe(true);
    await waitFor(() => expect(result.current.data.ratings).toBe(4));
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('useMapCenter reads location again when invalidated, and ignores a few meters of GPS jitter', async () => {
    const at = (latitude: number, longitude: number) =>
      jest.mocked(Location.getCurrentPositionAsync).mockResolvedValueOnce({ coords: { latitude, longitude } } as never);
    at(40.7, -73.9);
    const { result } = await renderHook(() => useMapCenter());
    await waitFor(() => expect(result.current.origin).toBe('device'));
    const first = result.current.center;
    at(40.70001, -73.90001);
    await act(async () => invalidate('location'));
    await waitFor(() => expect(Location.getCurrentPositionAsync).toHaveBeenCalledTimes(2));
    expect(result.current.center).toBe(first);
    at(40.72, -73.95);
    await act(async () => invalidate('location'));
    await waitFor(() => expect(result.current.center).toEqual({ latitude: 40.72, longitude: -73.95 }));
    expect(Location.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
  });
});

describe('sign-out clears personal data', () => {
  it('signOut clears this phone\'s copy of the account and refreshes every screen', async () => {
    await AsyncStorage.setItem('paume.profile.v1', JSON.stringify({ id: 'u1', username: 'salar' }));
    await AsyncStorage.setItem('paume.ranking.v1', JSON.stringify(['c1']));
    await signOut();
    expect(await AsyncStorage.getItem('paume.profile.v1')).toBeNull();
    expect(await AsyncStorage.getItem('paume.ranking.v1')).toBeNull();
    for (const t of ALL_TOPICS) expect(topicVersion(t)).toBeGreaterThan(0);
  });

  it('useProfile is null at once after sign-out, and never shows one account to the next', async () => {
    mockDb.profile = { id: 'u1', username: 'salar', created_at: '2026-12-13T20:00:00Z' };
    const { result, rerender } = await renderHook(() => useProfile());
    await waitFor(() => expect(result.current.profile?.username).toBe('salar'));
    mockAuth.session = null;
    await rerender({});
    expect(result.current.profile).toBeNull();
    mockDb.profile = { id: 'u2', username: 'ben', created_at: '2026-12-14T20:00:00Z' };
    mockAuth.session = { user: { id: 'u2' } };
    await rerender({});
    expect(result.current.profile?.username).not.toBe('salar');
    await waitFor(() => expect(result.current.profile?.username).toBe('ben'));
  });

  it('useMyRanking is empty signed out and reloads when the list is saved or cleared', async () => {
    await AsyncStorage.setItem('paume.ranking.v1', JSON.stringify(['c1']));
    const { result, rerender } = await renderHook(() => useMyRanking());
    await waitFor(() => expect(result.current).toEqual(['c1']));
    await act(async () => saveRanking(['c2', 'c1']));
    await waitFor(() => expect(result.current).toEqual(['c2', 'c1']));
    mockAuth.session = null;
    await act(async () => clearRanking());
    await rerender({});
    expect(result.current).toEqual([]);
  });

  it('the court summary ("You rank it") is dropped at once when the account changes', async () => {
    const load = jest.fn(async (): Promise<CourtSummaryData> => ({ ...EMPTY_SUMMARY, yourRank: 1 }));
    const { result, rerender } = await renderHook(() => useCourtSummaryState('c1', load));
    await waitFor(() => expect(result.current.data.yourRank).toBe(1));
    load.mockImplementation(() => new Promise(() => {}));
    mockAuth.session = null;
    await rerender({});
    expect(result.current.data.yourRank).toBeNull();
    expect(result.current.loaded).toBe(false);
  });
});
