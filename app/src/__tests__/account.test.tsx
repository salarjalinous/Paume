import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { router } from 'expo-router';
import { Alert } from 'react-native';

import AccountScreen from '@/app/account';
import { signOut } from '@/lib/auth/profile';
import { getThemeName, resetThemeForTests } from '@/lib/theme/preference';

jest.mock('expo-router', () => ({ router: { dismissAll: jest.fn() } }));
jest.mock('@/lib/supabase', () => ({ getSupabase: () => null }));
jest.mock('@/lib/analytics', () => ({
  analyticsOptedOut: () => false,
  setAnalyticsOptOut: jest.fn(),
}));
jest.mock('@/lib/auth/profile', () => ({
  useProfile: () => ({
    profile: { id: 'u1', username: 'salar', memberSince: '2026-12-13' },
    reload: () => {},
  }),
  signOut: jest.fn(async () => undefined),
  deleteAccount: jest.fn(),
}));
const mockMod = { is: false };
jest.mock('@/lib/moderation/api', () => ({ isModerator: jest.fn(async () => mockMod.is) }));

beforeEach(() => {
  jest.clearAllMocks();
  mockMod.is = false;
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
  expect(message).toBe('This deletes your check-ins, points, and photos. It cannot be undone.');
});

it('has a Theme setting that changes the theme', async () => {
  await render(<AccountScreen />);
  expect(screen.getByTestId('theme-clay').props.accessibilityState.checked).toBe(true);
  await fireEvent.press(screen.getByTestId('theme-dark'));
  await waitFor(() => expect(getThemeName()).toBe('dark'));
  expect(screen.getByTestId('theme-dark').props.accessibilityState.checked).toBe(true);
  expect(screen.getByTestId('theme-clay').props.accessibilityState.checked).toBe(false);
});
