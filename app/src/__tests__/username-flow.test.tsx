import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { router } from 'expo-router';
import { renderRouter } from 'expo-router/testing-library';
import { createElement } from 'react';
import { Text } from 'react-native';

import CheckinScreen from '@/app/checkin';
import ChooseUsernameScreen from '@/app/choose-username';
import SignInScreen from '@/app/sign-in';
import { saveUsername } from '@/lib/auth/profile';
import { accountStepParams, resumeAfterAccountStep } from '@/lib/navigation';

import { captureAnalytics, expectNoPlace } from './support/analytics';

jest.mock('@/global.css', () => ({}));
jest.mock('@/components/checkin/stamp', () => ({ LusiHicStamp: () => null }));
jest.mock('expo-location', () => ({
  useForegroundPermissions: () => [{ granted: true, canAskAgain: true, ios: { accuracy: 'full' } }, jest.fn()],
  watchPositionAsync: jest.fn().mockResolvedValue({ remove: () => {} }),
  getLastKnownPositionAsync: jest.fn(async () => null),
  Accuracy: { Balanced: 3, BestForNavigation: 6 },
}));
jest.mock('@/lib/checkin/attest-native', () => ({
  prepareAttestKey: async () => {},
  checkinAttester: () => undefined,
}));
jest.mock('@/lib/checkin/client', () => ({
  ...jest.requireActual('@/lib/checkin/client'),
  startCheckinSession: () => new Promise(() => {}),
}));
jest.mock('@/lib/auth/session', () => ({ useSession: () => ({ user: { id: 'u1' } }) }));
const mockAccount: { profile: unknown; username: string | null } = { profile: undefined, username: null };
jest.mock('@/lib/auth/profile', () => ({
  // Loads after the first render, as the real hook does.
  useProfile: () => {
    const { useEffect, useState } = jest.requireActual('react');
    const [profile, setProfile] = useState(undefined);
    useEffect(() => setProfile(mockAccount.profile), []);
    return { profile, reload: () => {} };
  },
  usernameAvailable: jest.fn(async () => true),
  saveUsername: jest.fn(async () => 'ok'),
}));
jest.mock('@/lib/auth/google', () => ({ signInWithGoogle: jest.fn(async () => 'ok') }));
jest.mock('@/lib/auth/apple', () => ({ signInWithApple: jest.fn(async () => 'ok') }));
jest.mock('@/lib/supabase', () => {
  const chain = {
    select: () => chain,
    eq: () => chain,
    // Age answered already (the age step: age-signup.test.tsx).
    maybeSingle: async () => ({ data: { username: mockAccount.username, age_band: '18_plus' }, error: null }),
  };
  return {
    getSupabase: () => ({
      from: () => chain,
      auth: { getUser: async () => ({ data: { user: { id: 'u1' } } }) },
    }),
  };
});

/** Stands in for the check-in flow once the player is set up, showing the court hint it got. */
function CheckinStub() {
  const { useLocalSearchParams } = jest.requireActual('expo-router');
  const { courtId } = useLocalSearchParams();
  return createElement(Text, { testID: 'checkin-stub' }, `checkin ${courtId ?? 'none'}`);
}

beforeEach(() => {
  mockAccount.profile = { id: 'u1', username: null, memberSince: '2026-12-13T20:00:00Z' };
  mockAccount.username = null;
});

describe('account step params', () => {
  it('carries next, and the court hint only for a check-in', () => {
    expect(accountStepParams({ next: 'checkin', courtId: 'c1' })).toEqual({ next: 'checkin', courtId: 'c1' });
    expect(accountStepParams({ next: 'checkin' })).toEqual({ next: 'checkin' });
    expect(accountStepParams({ next: 'profile', courtId: 'c1' })).toEqual({ next: 'profile' });
    expect(accountStepParams({})).toEqual({});
  });

  it('only next=checkin resumes; anything else leaves closing to the caller', () => {
    const replace = jest.spyOn(router, 'replace').mockImplementation(() => {});
    expect(resumeAfterAccountStep({ next: 'profile' })).toBe(false);
    expect(resumeAfterAccountStep({})).toBe(false);
    expect(replace).not.toHaveBeenCalled();
    expect(resumeAfterAccountStep({ next: 'checkin', courtId: 'c1' })).toBe(true);
    expect(replace).toHaveBeenCalledWith({ pathname: '/checkin', params: { courtId: 'c1' } });
    replace.mockRestore();
  });
});

it('a signed-in player without a username who taps Check in goes to username setup, keeping the court', async () => {
  await renderRouter(
    { checkin: CheckinScreen, 'choose-username': ChooseUsernameScreen },
    { initialUrl: '/checkin?courtId=sample-mccarren' },
  );
  await act(async () => {});
  expect(screen).toHavePathname('/choose-username');
  expect(screen).toHaveSearchParams({ next: 'checkin', courtId: 'sample-mccarren' });
});

it('saving the username with next=checkin goes straight back to the check-in, with its court', async () => {
  await renderRouter(
    { checkin: CheckinStub, 'choose-username': ChooseUsernameScreen },
    { initialUrl: '/choose-username?next=checkin&courtId=sample-mccarren' },
  );
  await fireEvent.changeText(screen.getByPlaceholderText('username'), 'salar');
  await fireEvent.press(screen.getByText('Continue'));
  await waitFor(() => expect(screen).toHavePathname('/checkin'));
  expect(screen.getByTestId('checkin-stub')).toHaveTextContent('checkin sample-mccarren');
});

it('signing in from the check-in resumes it when the player already has a username', async () => {
  mockAccount.username = 'salar';
  await renderRouter(
    { checkin: CheckinStub, 'sign-in': SignInScreen },
    { initialUrl: '/sign-in?next=checkin&courtId=sample-mccarren' },
  );
  await fireEvent.press(screen.getByLabelText('Continue with Google'));
  await waitFor(() => expect(screen).toHavePathname('/checkin'));
  expect(screen.getByTestId('checkin-stub')).toHaveTextContent('checkin sample-mccarren');
});

it('signing in from the check-in without a username goes to setup, still carrying the court', async () => {
  await renderRouter(
    { checkin: CheckinStub, 'sign-in': SignInScreen, 'choose-username': ChooseUsernameScreen },
    { initialUrl: '/sign-in?next=checkin&courtId=sample-mccarren' },
  );
  await fireEvent.press(screen.getByLabelText('Continue with Google'));
  await waitFor(() => expect(screen).toHavePathname('/choose-username'));
  expect(screen).toHaveSearchParams({ next: 'checkin', courtId: 'sample-mccarren' });
});

describe('onboarding_completed', () => {
  it('is sent once the username is saved, with no name or account id', async () => {
    const analytics = captureAnalytics();
    try {
      await renderRouter(
        { checkin: CheckinStub, 'choose-username': ChooseUsernameScreen },
        { initialUrl: '/choose-username?next=checkin&courtId=sample-mccarren' },
      );
      await fireEvent.changeText(screen.getByPlaceholderText('username'), 'salar');
      await fireEvent.press(screen.getByText('Continue'));
      await waitFor(() => expect(analytics.events('onboarding_completed')).toEqual([{}]));
      expectNoPlace(analytics.events('onboarding_completed')[0], ['salar', 'u1', 'sample-mccarren']);
    } finally {
      analytics.restore();
    }
  });

  it('is not sent when the name is taken', async () => {
    const analytics = captureAnalytics();
    jest.mocked(saveUsername).mockResolvedValueOnce('taken');
    try {
      await renderRouter({ 'choose-username': ChooseUsernameScreen }, { initialUrl: '/choose-username' });
      await fireEvent.changeText(screen.getByPlaceholderText('username'), 'salar');
      await fireEvent.press(screen.getByText('Continue'));
      await waitFor(() => expect(screen.getByText('That name is taken. Try another.')).toBeTruthy());
      expect(analytics.events('onboarding_completed')).toEqual([]);
    } finally {
      analytics.restore();
    }
  });
});
