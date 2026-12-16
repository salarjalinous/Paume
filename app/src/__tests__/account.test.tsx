import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { router } from 'expo-router';
import { Alert } from 'react-native';

import AccountScreen from '@/app/account';
import { deleteAccount, signOut } from '@/lib/auth/profile';
import { getThemeName, resetThemeForTests } from '@/lib/theme/preference';

jest.mock('expo-router', () => ({ router: { dismissAll: jest.fn(), push: jest.fn() } }));
jest.mock('@/lib/supabase', () => ({ getSupabase: () => null }));
jest.mock('@/lib/analytics', () => ({
  analyticsOptedOut: () => false,
  setAnalyticsOptOut: jest.fn(),
}));
const mockAuth: { profile: unknown } = { profile: undefined };
jest.mock('@/lib/auth/profile', () => ({
  useProfile: () => ({ profile: mockAuth.profile, reload: () => {} }),
  signOut: jest.fn(async () => undefined),
  deleteAccount: jest.fn(),
  APPLE_MANUAL_REVOKE: 'remove Paume by hand',
  AccountDeletionHeld: class extends Error {},
}));
const mockMod = { is: false };
jest.mock('@/lib/moderation/api', () => ({ isModerator: jest.fn(async () => mockMod.is) }));

beforeEach(() => {
  jest.clearAllMocks();
  mockMod.is = false;
  mockAuth.profile = { id: 'u1', username: 'salar', memberSince: '2026-12-13' };
  resetThemeForTests();
});

it('shows Moderation only to moderators', async () => {
  await render(<AccountScreen />);
  await waitFor(() => expect(screen.getByTestId('account-sign-out')).toBeTruthy());
  expect(screen.queryByTestId('account-moderation')).toBeNull();
  mockMod.is = true;
  await render(<AccountScreen />);
  await waitFor(() => expect(screen.getByTestId('account-moderation')).toBeTruthy());
});

it('signs out straight away', async () => {
  const alert = jest.spyOn(Alert, 'alert');
  await render(<AccountScreen />);
  await fireEvent.press(screen.getByTestId('account-sign-out'));
  await waitFor(() => expect(signOut).toHaveBeenCalled());
  expect(alert).not.toHaveBeenCalled();
  await waitFor(() => expect(router.dismissAll).toHaveBeenCalled());
});

it('warns before deleting, naming what goes', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  await render(<AccountScreen />);
  await fireEvent.press(screen.getByTestId('account-delete'));
  const [title, message] = alert.mock.calls[0];
  expect(title).toBe('Delete your account?');
  expect(message).toBe('This deletes your check-ins, points, ratings, rankings, saved courts, hits, friends, and photos. It cannot be undone.');
});

it('deleting asks to revoke Sign in with Apple, and explains the manual step when Apple did not confirm', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  for (const [appleRevoked, tip] of [[false, true], [true, false], [null, false]] as const) {
    alert.mockClear();
    (deleteAccount as jest.Mock).mockResolvedValueOnce({ appleRevoked });
    await render(<AccountScreen />);
    await fireEvent.press(screen.getByTestId('account-delete'));
    const buttons = alert.mock.calls[0][2] as { text: string; onPress?: () => Promise<void> }[];
    await buttons.find((b) => b.text === 'Delete')!.onPress!();
    expect(deleteAccount).toHaveBeenLastCalledWith({ revokeApple: true });
    expect(alert.mock.calls.some(([t, m]) => t === 'Your account is deleted' && m === 'remove Paume by hand')).toBe(tip);
  }
});

it('has a Theme setting that changes the theme', async () => {
  await render(<AccountScreen />);
  expect(screen.getByTestId('theme-clay').props.accessibilityState.checked).toBe(true);
  await fireEvent.press(screen.getByTestId('theme-dark'));
  await waitFor(() => expect(getThemeName()).toBe('dark'));
  expect(screen.getByTestId('theme-dark').props.accessibilityState.checked).toBe(true);
  expect(screen.getByTestId('theme-clay').props.accessibilityState.checked).toBe(false);
});

it('opens signed out with theme and links, and hides the account rows', async () => {
  mockAuth.profile = null;
  await render(<AccountScreen />);
  // The stack header says Settings; the page does not say it again.
  expect(screen.queryByText('Settings')).toBeNull();
  expect(screen.queryByTestId('account-username')).toBeNull();
  expect(screen.getByTestId('account-sign-in')).toBeTruthy();
  expect(screen.getByTestId('account-analytics')).toBeTruthy();
  expect(screen.getByTestId('theme-picker')).toBeTruthy();
  expect(screen.getByTestId('account-contact')).toBeTruthy();
  expect(screen.queryByTestId('account-sign-out')).toBeNull();
  expect(screen.queryByTestId('account-delete')).toBeNull();
  expect(screen.queryByTestId('account-moderation')).toBeNull();
  await fireEvent.press(screen.getByTestId('account-sign-in'));
  expect(router.push).toHaveBeenCalledWith({ pathname: '/sign-in', params: { next: 'profile' } });
});

it('shows neither sign in nor sign out while the session is loading', async () => {
  mockAuth.profile = undefined;
  await render(<AccountScreen />);
  expect(screen.queryByTestId('account-sign-in')).toBeNull();
  expect(screen.queryByTestId('account-sign-out')).toBeNull();
  expect(screen.queryByTestId('account-delete')).toBeNull();
});

it('names the account once, under the Settings header', async () => {
  await render(<AccountScreen />);
  expect(screen.getByTestId('account-username')).toHaveTextContent('salar');
  expect(screen.queryByText('Settings')).toBeNull();
  expect(screen.queryByTestId('account-choose-username')).toBeNull();
});

it('offers username setup to a signed-in player without one, and no duplicate title', async () => {
  mockAuth.profile = { id: 'u1', username: null, memberSince: '2026-12-13' };
  await render(<AccountScreen />);
  expect(screen.queryByText('Settings')).toBeNull();
  expect(screen.queryByTestId('account-username')).toBeNull();
  await fireEvent.press(screen.getByTestId('account-choose-username'));
  expect(router.push).toHaveBeenCalledWith({ pathname: '/choose-username', params: { next: 'profile' } });
});
