import { act, fireEvent, screen } from '@testing-library/react-native';
import { renderRouter } from 'expo-router/testing-library';

import CheckinScreen from '@/app/checkin';
import { submitCheckin } from '@/lib/checkin/client';
import type { MyCheckin, MyRecord } from '@/lib/checkin/mine';
import type { VerifyResponse } from '@/lib/checkin/types';
import { invalidate } from '@/lib/data/refresh';

jest.mock('@/global.css', () => ({}));
jest.mock('@/components/checkin/stamp', () => ({ LusiHicStamp: () => null }));
jest.mock('expo-location', () => ({
  useForegroundPermissions: () => [{ granted: true, canAskAgain: true, ios: { accuracy: 'full' } }, jest.fn()],
  watchPositionAsync: jest.fn().mockResolvedValue({ remove: () => {} }),
  getLastKnownPositionAsync: jest.fn(async () => ({
    coords: { latitude: 40.6, longitude: -74.1, accuracy: 8 },
    timestamp: Date.now(),
    mocked: false,
  })),
  Accuracy: { Balanced: 3, BestForNavigation: 6 },
}));
jest.mock('@/lib/supabase', () => ({ getSupabase: () => null }));
jest.mock('@/lib/auth/profile', () => ({
  useProfile: () => ({
    profile: { id: 'u1', username: 'salar', memberSince: '2026-12-13T20:00:00Z' },
    reload: () => {},
  }),
}));
jest.mock('@/lib/checkin/attest-native', () => ({
  prepareAttestKey: async () => {},
  checkinAttester: () => undefined,
}));
jest.mock('@/lib/checkin/client', () => ({
  ...jest.requireActual('@/lib/checkin/client'),
  startCheckinSession: jest.fn(async () => ({ session_id: 's1', nonce: 'n1', expires_at: '' })),
  submitCheckin: jest.fn(),
}));
// The record as the server answers it: before the check-in, then with it once it reloads.
const mine: { checkins: MyCheckin[] } = { checkins: [] };
jest.mock('@/lib/checkin/mine', () => {
  const actual = jest.requireActual('@/lib/checkin/mine');
  const { useTopicVersion } = jest.requireActual('@/lib/data/refresh');
  return {
    ...actual,
    useMyRecord: (): MyRecord => {
      useTopicVersion('checkins');
      return { mode: 'mine', checkins: mine.checkins, points: 0, error: null };
    },
  };
});

const ck = (id: string, borough: string, status: MyCheckin['status'] = 'verified'): MyCheckin => ({
  id,
  courtId: `court-${id}`,
  courtName: `Court ${id}`,
  surfaces: ['hard'],
  borough,
  indoor: true,
  lit: true,
  access: 'pay_and_play',
  seasonOpenMd: null,
  playedOn: '2026-12-10',
  checkedInAt: new Date('2026-12-10T15:00:00-05:00'),
  status,
  hidden: false,
});

const result = (status: VerifyResponse['status']): VerifyResponse => ({
  checkin_id: 'new',
  status,
  score: 0.9,
  reasons: [],
  court: { id: 'court-new', name: 'Staten Island courts' },
  played_on: '2026-12-16',
  points: 10,
  new_court: true,
  scores_points: true,
  repeat: false,
});

const FOUR = [ck('m', 'Manhattan'), ck('b', 'Brooklyn'), ck('q', 'Queens'), ck('x', 'Bronx')];

async function checkInWith(answer: VerifyResponse) {
  mine.checkins = [...FOUR];
  jest.mocked(submitCheckin).mockImplementationOnce(async () => {
    mine.checkins = [ck('new', 'Staten Island', answer.status === 'verified' ? 'verified' : 'pending'), ...FOUR];
    return answer;
  });
  await renderRouter({ checkin: CheckinScreen }, { initialUrl: '/checkin' });
  await act(async () => {});
  await fireEvent.press(screen.getByTestId('checkin-submit'));
  await act(async () => {});
  // The real client bumps `checkins` after a check-in; the mocked one does not, so the test does.
  await act(async () => invalidate('checkins'));
}

it('says in the stamp voice when a check-in completes a goal, once', async () => {
  await checkInWith(result('verified'));
  expect(screen.getByTestId('checkin-done')).toBeTruthy();
  expect(screen.getByTestId('checkin-goal')).toHaveTextContent('All five boroughs. lusi hic, everywhere.');
});

it('says nothing for a pending check-in: goals count verified check-ins only', async () => {
  await checkInWith(result('pending'));
  expect(screen.getByTestId('checkin-done')).toBeTruthy();
  expect(screen.queryByTestId('checkin-goal')).toBeNull();
});
