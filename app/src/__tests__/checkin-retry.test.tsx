import { act, fireEvent, screen } from '@testing-library/react-native';
import { renderRouter } from 'expo-router/testing-library';

import CheckinScreen from '@/app/checkin';
import { submitCheckin } from '@/lib/checkin/client';
import type { VerifyResponse } from '@/lib/checkin/types';

jest.mock('@/global.css', () => ({}));
jest.mock('@/components/checkin/stamp', () => ({ LusiHicStamp: () => null }));
jest.mock('expo-location', () => ({
  useForegroundPermissions: () => [{ granted: true, canAskAgain: true, ios: { accuracy: 'full' } }, jest.fn()],
  watchPositionAsync: jest.fn().mockResolvedValue({ remove: () => {} }),
  getLastKnownPositionAsync: jest.fn(async () => ({
    coords: { latitude: 40.7208, longitude: -73.9507, accuracy: 8 },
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

const verified: VerifyResponse = {
  checkin_id: 'k1',
  status: 'verified',
  score: 0.9,
  reasons: [],
  court: { id: 'sample-mccarren', name: 'McCarren Park tennis courts' },
  played_on: '2026-12-15',
  points: 10,
  new_court: false,
  scores_points: true,
  repeat: false,
};

afterEach(() => jest.useRealTimers());

it('on one bar of signal the check-in stops after 8 seconds and offers a retry that starts over', async () => {
  // First attempt hangs, as on a weak signal; the retry goes through.
  jest
    .mocked(submitCheckin)
    .mockImplementationOnce(() => new Promise(() => {}))
    .mockResolvedValueOnce(verified);
  await renderRouter({ checkin: CheckinScreen }, { initialUrl: '/checkin' });
  await act(async () => {});
  // Fake time from the tap on: the flow's 8 second limit runs on it.
  jest.useFakeTimers();

  // The press handler itself waits on the 8 second limit, so time moves on inside the press.
  await act(async () => {
    const pressed = fireEvent.press(screen.getByTestId('checkin-submit'));
    await jest.advanceTimersByTimeAsync(7_999);
    expect(jest.mocked(submitCheckin).mock.calls[0][2]?.aborted).toBe(false);
    await jest.advanceTimersByTimeAsync(1);
    await pressed;
  });
  expect(screen.getByText('No connection. Try again.')).toBeTruthy();

  // The request that timed out was aborted.
  const signal = jest.mocked(submitCheckin).mock.calls[0][2];
  expect(signal?.aborted).toBe(true);

  await fireEvent.press(screen.getByTestId('checkin-retry'));
  expect(screen.getByTestId('checkin-ready')).toBeTruthy();

  await fireEvent.press(screen.getByTestId('checkin-submit'));
  await act(async () => {});
  expect(screen.getByTestId('checkin-done')).toBeTruthy();
  expect(submitCheckin).toHaveBeenCalledTimes(2);
});
