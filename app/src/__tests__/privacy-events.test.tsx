import { act, fireEvent, renderHook, screen, waitFor } from '@testing-library/react-native';
import { renderRouter } from 'expo-router/testing-library';

import CheckinScreen from '@/app/checkin';
import { useMapCenter } from '@/hooks/use-map-center';
import { submitCheckin } from '@/lib/checkin/client';
import type { MyCheckin, MyRecord } from '@/lib/checkin/mine';
import type { VerifyResponse } from '@/lib/checkin/types';

import { captureAnalytics, expectNoPlace } from './support/analytics';

// The five events that were declared but never sent (docs/analytics.md): the check-in
// screen's checkin_started, streak_extended and location answer, and the map's location
// answer. onboarding_completed and account_deleted are in username-flow and profile tests.

const FIX = { latitude: 40.72081, longitude: -73.95072 };
const mockPerm: { value: Record<string, unknown> } = { value: {} };
const mockRequest = jest.fn();
jest.mock('@/global.css', () => ({}));
jest.mock('@/components/checkin/stamp', () => ({ LusiHicStamp: () => null }));
jest.mock('expo-location', () => ({
  useForegroundPermissions: () => [mockPerm.value, mockRequest],
  requestForegroundPermissionsAsync: (...a: unknown[]) => mockRequest(...a),
  getForegroundPermissionsAsync: jest.fn(async () => ({ status: 'undetermined', granted: false })),
  getCurrentPositionAsync: jest.fn(async () => ({ coords: { ...FIX, accuracy: 20 }, timestamp: Date.now() })),
  watchPositionAsync: jest.fn().mockResolvedValue({ remove: () => {} }),
  getLastKnownPositionAsync: jest.fn(async () => ({
    coords: { ...FIX, accuracy: 8 },
    timestamp: Date.now(),
    mocked: false,
  })),
  Accuracy: { Balanced: 3, BestForNavigation: 6 },
}));
jest.mock('@/lib/supabase', () => ({ getSupabase: () => null }));
jest.mock('@/lib/auth/profile', () => ({
  useProfile: () => ({ profile: { id: 'u1', username: 'salar', memberSince: '2026-12-13T20:00:00Z' }, reload: () => {} }),
}));
jest.mock('@/lib/checkin/attest-native', () => ({ prepareAttestKey: async () => {}, checkinAttester: () => undefined }));
jest.mock('@/lib/checkin/client', () => ({
  ...jest.requireActual('@/lib/checkin/client'),
  startCheckinSession: jest.fn(async () => ({ session_id: 's1', nonce: 'n1', expires_at: '' })),
  submitCheckin: jest.fn(),
}));
const mine: { checkins: MyCheckin[] } = { checkins: [] };
jest.mock('@/lib/checkin/mine', () => ({
  ...jest.requireActual('@/lib/checkin/mine'),
  useMyRecord: (): MyRecord => ({ mode: 'mine', checkins: mine.checkins, points: 0, error: null }),
}));

const COURT_ID = '3f6c2b1e-8a4d-4c2e-9b7a-1d2e3f4a5b6c';
const CHECKIN_ID = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
const DAY = 86_400_000;
const ck = (id: string, at: Date, status: MyCheckin['status'] = 'verified'): MyCheckin => ({
  id,
  courtId: COURT_ID,
  courtName: 'McCarren Park tennis courts',
  surfaces: ['hard'],
  borough: 'Brooklyn',
  indoor: false,
  lit: false,
  access: 'public',
  seasonOpenMd: null,
  playedOn: '2026-12-10',
  checkedInAt: at,
  status,
  hidden: false,
});
const answer = (status: VerifyResponse['status']): VerifyResponse => ({
  checkin_id: CHECKIN_ID,
  status,
  score: 0.9,
  reasons: [],
  court: { id: COURT_ID, name: 'McCarren Park tennis courts' },
  played_on: '2026-12-16',
  points: 10,
  new_court: false,
  scores_points: true,
  repeat: false,
});
const PLACE = [COURT_ID, CHECKIN_ID, 'McCarren', 'Brooklyn', String(FIX.latitude), String(FIX.longitude), 'salar'];

let analytics: ReturnType<typeof captureAnalytics>;
beforeEach(() => {
  jest.clearAllMocks();
  analytics = captureAnalytics();
  mockPerm.value = { status: 'granted', granted: true, canAskAgain: true, ios: { accuracy: 'full' } };
  mine.checkins = [];
});
afterEach(() => analytics.restore());

async function checkIn(result: VerifyResponse) {
  jest.mocked(submitCheckin).mockResolvedValueOnce(result);
  await renderRouter({ checkin: CheckinScreen }, { initialUrl: '/checkin' });
  await act(async () => {});
  await fireEvent.press(screen.getByTestId('checkin-submit'));
  await act(async () => {});
}

describe('checkin_started', () => {
  it('is sent at the tap with no properties, before the result', async () => {
    await checkIn(answer('verified'));
    expect(analytics.events('checkin_started')).toEqual([{}]);
    const order = analytics.capture.mock.calls.map((c) => c[0]);
    expect(order.indexOf('checkin_started')).toBeLessThan(order.indexOf('checkin_result'));
    expectNoPlace(analytics.events('checkin_result')[0], PLACE);
  });
});

describe('streak_extended', () => {
  it('the first verified check-in of a week sends the streak length and nothing else', async () => {
    // Exactly 7 and 14 days ago always fall in the two weeks before this one: three weeks now.
    mine.checkins = [ck('a', new Date(Date.now() - 7 * DAY)), ck('b', new Date(Date.now() - 14 * DAY))];
    await checkIn(answer('verified'));
    expect(analytics.events('streak_extended')).toEqual([{ weeks: 3 }]);
    expectNoPlace(analytics.events('streak_extended')[0], PLACE);
  });

  it('a second check-in in the same week sends nothing', async () => {
    mine.checkins = [ck('a', new Date())];
    await checkIn(answer('verified'));
    expect(analytics.events('checkin_result')).toHaveLength(1);
    expect(analytics.events('streak_extended')).toEqual([]);
  });

  it('a pending check-in extends nothing yet', async () => {
    await checkIn(answer('pending'));
    expect(analytics.events('streak_extended')).toEqual([]);
  });
});

describe('permission_location_result', () => {
  it('the check-in primer sends the answer and precision, never a position', async () => {
    mockPerm.value = { status: 'undetermined', granted: false, canAskAgain: true };
    mockRequest.mockResolvedValueOnce({ status: 'granted', granted: true, ios: { accuracy: 'reduced' } });
    await renderRouter({ checkin: CheckinScreen }, { initialUrl: '/checkin' });
    await act(async () => {});
    await fireEvent.press(screen.getByText('Allow location'));
    await waitFor(() =>
      expect(analytics.events('permission_location_result')).toEqual([
        { status: 'granted', purpose: 'checkin', precise: false },
      ]),
    );
    expectNoPlace(analytics.events('permission_location_result')[0], PLACE);
  });

  it('the map sends the answer only when the player asked, not on a silent read', async () => {
    mockRequest.mockResolvedValueOnce({ status: 'denied', granted: false, canAskAgain: false });
    const { result } = await renderHook(() => useMapCenter());
    await act(async () => {});
    expect(analytics.events('permission_location_result')).toEqual([]);
    await act(async () => {
      await result.current.request();
    });
    expect(analytics.events('permission_location_result')).toEqual([
      { status: 'denied', purpose: 'nearby', precise: null },
    ]);
  });

  it('a granted answer on the map carries no position', async () => {
    mockRequest.mockResolvedValueOnce({ status: 'granted', granted: true, ios: { accuracy: 'full' } });
    const { result } = await renderHook(() => useMapCenter());
    await act(async () => {
      await result.current.request();
    });
    expect(analytics.events('permission_location_result')).toEqual([
      { status: 'granted', purpose: 'nearby', precise: true },
    ]);
    expectNoPlace(analytics.events('permission_location_result')[0], PLACE);
  });
});
