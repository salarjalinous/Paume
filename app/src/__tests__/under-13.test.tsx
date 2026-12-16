import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Alert } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import GateScreen from '@/app/friends/gate';

// The under-13 promise (privacy policy, docs/privacy/data-map.md gap 4): an account whose owner
// says they are under 13 is deleted and the phone signs out. The server queued it already
// (set_age_band); the app asks for the deletion now.

const mockDismissAll = jest.fn();
jest.mock('expo-router', () => ({
  useLocalSearchParams: () => ({}),
  router: { dismissAll: () => mockDismissAll(), back: jest.fn(), replace: jest.fn(), push: jest.fn() },
}));
jest.mock('@/lib/age/declared-range', () => ({
  ...jest.requireActual('@/lib/age/declared-range'),
  declaredAgeRangeSupported: () => false,
}));
const mockSetAgeBand = jest.fn(async (_band: string) => undefined);
const mockAcceptTerms = jest.fn(async () => undefined);
jest.mock('@/lib/social/api', () => ({
  ...jest.requireActual('@/lib/social/api'),
  setAgeBand: (band: string) => mockSetAgeBand(band),
  acceptTerms: () => mockAcceptTerms(),
  useSocialGate: () => ({ gate: 'needs_age', reload: async () => {} }),
}));
const mockDelete = jest.fn(async () => undefined);
const mockSignOut = jest.fn(async () => undefined);
jest.mock('@/lib/auth/profile', () => {
  class AccountDeletionHeld extends Error {}
  return { AccountDeletionHeld, deleteAccount: () => mockDelete(), signOut: () => mockSignOut() };
});
jest.mock('@/lib/supabase', () => ({ getSupabase: () => null }));

const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };

async function answerYear(year: number) {
  await render(
    <SafeAreaProvider initialMetrics={metrics}>
      <GateScreen />
    </SafeAreaProvider>,
  );
  await fireEvent.changeText(screen.getByTestId('age-year'), String(year));
  await fireEvent.press(screen.getByTestId('gate-continue'));
}

beforeEach(() => jest.clearAllMocks());

it('under 13: saves the band, deletes the account, and says so plainly', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  await answerYear(new Date().getFullYear() - 9);
  await waitFor(() => expect(mockDismissAll).toHaveBeenCalled());
  expect(mockSetAgeBand).toHaveBeenCalledWith('under_13');
  expect(mockDelete).toHaveBeenCalled();
  expect(mockAcceptTerms).not.toHaveBeenCalled();
  expect(alert).toHaveBeenCalledWith(
    'Paume is for people 13 and over',
    'Paume is for people 13 and over. We have deleted this account.',
  );
  alert.mockRestore();
});

it('under 13 with no connection: signs out anyway, and the server queue finishes the deletion', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  mockDelete.mockRejectedValueOnce(new Error('offline') as never);
  await answerYear(new Date().getFullYear() - 9);
  await waitFor(() => expect(mockSignOut).toHaveBeenCalled());
  expect(mockDismissAll).toHaveBeenCalled();
  alert.mockRestore();
});

it('13 to 17 keeps the account', async () => {
  await answerYear(new Date().getFullYear() - 15);
  await waitFor(() => expect(mockSetAgeBand).toHaveBeenCalledWith('13_17'));
  expect(mockDelete).not.toHaveBeenCalled();
  expect(await screen.findByTestId('gate-under-18')).toBeTruthy();
});
