/**
 * The age, asked once (founder decision 2026-12-17: 13+ app, 18+ for Friends, hits and tips):
 * after the first sign-in, before the username; on the next launch for an account with no age
 * band; under 13 deletes the account; a teen keeps it with Friends, hits and tips closed.
 */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Alert } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import AgeScreen from '@/app/age';
import SignInScreen from '@/app/sign-in';
import { resetTermsCheck, TermsCheck } from '@/components/legal/terms-check';
import { resetAgeBandForTests } from '@/lib/age/band';

const mockRouter = { back: jest.fn(), replace: jest.fn(), push: jest.fn(), dismissAll: jest.fn(), dismissTo: jest.fn() };
const mockParams: { value: Record<string, string> } = { value: {} };
jest.mock('expo-router', () => ({
  get router() {
    return mockRouter;
  },
  useLocalSearchParams: () => mockParams.value,
}));
jest.mock('@/lib/auth/apple', () => ({ signInWithApple: jest.fn(async () => 'signed_in') }));
jest.mock('@/lib/auth/google', () => ({ signInWithGoogle: jest.fn(async () => 'signed_in') }));
const mockSession: { value: unknown } = { value: { user: { id: 'u1' } } };
jest.mock('@/lib/auth/session', () => ({ useSession: () => mockSession.value }));
const mockDelete = jest.fn(async () => undefined);
const mockSignOut = jest.fn(async () => undefined);
jest.mock('@/lib/auth/profile', () => {
  class AccountDeletionHeld extends Error {}
  return { AccountDeletionHeld, deleteAccount: () => mockDelete(), signOut: () => mockSignOut() };
});
const mockTerms = { status: { current: 'v2', accepted: 'v2' } as { current: string; accepted: string | null } | null };
jest.mock('@/lib/legal/terms', () => ({
  ...jest.requireActual('@/lib/legal/terms'),
  termsStatus: jest.fn(async () => mockTerms.status),
  recordTermsAtSignIn: jest.fn(async () => true),
}));
const mockSetAgeBand = jest.fn(async (_band: string) => undefined);
jest.mock('@/lib/social/api', () => ({
  ...jest.requireActual('@/lib/social/api'),
  setAgeBand: (band: string) => mockSetAgeBand(band),
}));
const mockApple = { supported: false, answer: 'unavailable' as string };
jest.mock('@/lib/age/declared-range', () => ({
  ...jest.requireActual('@/lib/age/declared-range'),
  declaredAgeRangeSupported: () => mockApple.supported,
  askDeviceAgeBand: async () => mockApple.answer,
}));
const mockSkipped = { value: false, noted: jest.fn(async (_id: string) => undefined) };
jest.mock('@/lib/age/asked', () => ({
  ageSkipped: async () => mockSkipped.value,
  noteAgeSkipped: (id: string) => mockSkipped.noted(id),
}));
const mockProfileRow = { data: { username: null, age_band: null } as { username: string | null; age_band: string | null } | null };
jest.mock('@/lib/supabase', () => {
  const chain = { select: () => chain, eq: () => chain, maybeSingle: async () => mockProfileRow };
  return {
    getSupabase: () => ({
      from: () => chain,
      auth: { getUser: async () => ({ data: { user: { id: 'u1' } } }) },
    }),
  };
});

const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
const wrap = (node: React.ReactNode) => <SafeAreaProvider initialMetrics={metrics}>{node}</SafeAreaProvider>;
const thisYear = new Date().getFullYear();

beforeEach(() => {
  jest.clearAllMocks();
  resetTermsCheck();
  resetAgeBandForTests();
  mockParams.value = {};
  mockSession.value = { user: { id: 'u1' } };
  mockApple.supported = false;
  mockApple.answer = 'unavailable';
  mockSkipped.value = false;
  mockTerms.status = { current: 'v2', accepted: 'v2' };
  mockProfileRow.data = { username: null, age_band: null };
});

describe('sign-in', () => {
  it('a new account answers its age first, then picks a username', async () => {
    await render(wrap(<SignInScreen />));
    await fireEvent.press(screen.getByRole('button', { name: 'Continue with Google' }));
    await waitFor(() => expect(mockRouter.replace).toHaveBeenCalled());
    expect(mockRouter.replace).toHaveBeenCalledWith({ pathname: '/age', params: { username: '1' } });
  });

  it('a named account with no age band answers it, carrying where it was going', async () => {
    mockProfileRow.data = { username: 'salar', age_band: null };
    mockParams.value = { next: 'checkin', courtId: 'c1' };
    await render(wrap(<SignInScreen />));
    await fireEvent.press(screen.getByRole('button', { name: 'Continue with Google' }));
    await waitFor(() => expect(mockRouter.replace).toHaveBeenCalled());
    expect(mockRouter.replace).toHaveBeenCalledWith({ pathname: '/age', params: { next: 'checkin', courtId: 'c1' } });
  });

  it('an account that answered goes straight on', async () => {
    mockProfileRow.data = { username: 'salar', age_band: '13_17' };
    await render(wrap(<SignInScreen />));
    await fireEvent.press(screen.getByRole('button', { name: 'Continue with Google' }));
    await waitFor(() => expect(mockRouter.back).toHaveBeenCalled());
    expect(mockRouter.replace).not.toHaveBeenCalled();
  });
});

describe('launch check', () => {
  it('asks the age once for a signed-in account with no band, then hands over to the terms', async () => {
    mockProfileRow.data = { username: 'salar', age_band: null };
    mockTerms.status = { current: 'v3', accepted: 'v2' };
    await render(<TermsCheck />);
    await waitFor(() => expect(mockRouter.push).toHaveBeenCalledTimes(1));
    expect(mockRouter.push).toHaveBeenCalledWith({ pathname: '/age', params: { then: 'terms' } });
  });

  it('after "Not now" on Apple\'s prompt, later launches do not ask again', async () => {
    mockProfileRow.data = { username: 'salar', age_band: null };
    mockSkipped.value = true;
    await render(<TermsCheck />);
    await act(async () => {});
    expect(mockRouter.push).not.toHaveBeenCalled();
  });

  it('says nothing for an account that answered', async () => {
    mockProfileRow.data = { username: 'salar', age_band: '18_plus' };
    await render(<TermsCheck />);
    await act(async () => {});
    expect(mockRouter.push).not.toHaveBeenCalled();
  });
});

describe('age screen', () => {
  async function answerYear(year: number) {
    await render(wrap(<AgeScreen />));
    await fireEvent.changeText(screen.getByTestId('age-year'), String(year));
    await fireEvent.press(screen.getByTestId('age-continue'));
  }

  it('18 and over: saves the band and goes on to the username', async () => {
    mockParams.value = { username: '1', next: 'checkin', courtId: 'c1' };
    await answerYear(thisYear - 30);
    await waitFor(() => expect(mockRouter.replace).toHaveBeenCalled());
    expect(mockSetAgeBand).toHaveBeenCalledWith('18_plus');
    expect(mockRouter.replace).toHaveBeenCalledWith({
      pathname: '/choose-username',
      params: { next: 'checkin', courtId: 'c1' },
    });
  });

  it('18 and over from the launch check: on to the newer terms', async () => {
    mockParams.value = { then: 'terms' };
    await answerYear(thisYear - 30);
    await waitFor(() => expect(mockRouter.replace).toHaveBeenCalledWith('/terms-update'));
  });

  it('13 to 17: keeps the account and says plainly what is closed', async () => {
    await answerYear(thisYear - 15);
    expect(await screen.findByTestId('age-teen')).toBeTruthy();
    expect(mockSetAgeBand).toHaveBeenCalledWith('13_17');
    expect(mockDelete).not.toHaveBeenCalled();
    expect(screen.getByText(/Friends, hits and tips are for people 18 and over/)).toBeTruthy();
    expect(screen.getByText(/no analytics and sends no streak reminders/)).toBeTruthy();
    await fireEvent.press(screen.getByTestId('age-teen-continue'));
    expect(mockRouter.back).toHaveBeenCalled();
  });

  it('the year someone turns 13 asks about the birthday', async () => {
    await answerYear(thisYear - 13);
    await fireEvent.press(await screen.findByTestId('age-birthday-no'));
    await waitFor(() => expect(mockSetAgeBand).toHaveBeenCalledWith('under_13'));
  });

  it('under 13: saves the band, deletes the account and signs out', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    await answerYear(thisYear - 9);
    await waitFor(() => expect(mockRouter.dismissAll).toHaveBeenCalled());
    expect(mockSetAgeBand).toHaveBeenCalledWith('under_13');
    expect(mockDelete).toHaveBeenCalled();
    expect(alert).toHaveBeenCalledWith(
      'Paume is for people 13 and over',
      'Paume is for people 13 and over. We have deleted this account.',
    );
    alert.mockRestore();
  });

  it('a year that is not one is refused before anything is saved', async () => {
    await answerYear(thisYear + 2);
    expect(await screen.findByTestId('age-problem')).toBeTruthy();
    expect(mockSetAgeBand).not.toHaveBeenCalled();
  });

  it('iOS 26: Apple answers; declining offers a retry or Not now, never a typed year', async () => {
    mockApple.supported = true;
    mockParams.value = { username: '1' };
    await render(wrap(<AgeScreen />));
    expect(screen.queryByTestId('age-year')).toBeNull();
    await fireEvent.press(screen.getByTestId('age-continue'));
    expect(await screen.findByTestId('age-not-now')).toBeTruthy();
    expect(screen.getByText('Try again')).toBeTruthy();
    expect(mockSetAgeBand).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByTestId('age-not-now'));
    await waitFor(() => expect(mockRouter.replace).toHaveBeenCalled());
    expect(mockSkipped.noted).toHaveBeenCalledWith('u1');
    expect(mockRouter.replace).toHaveBeenCalledWith({ pathname: '/choose-username', params: {} });
  });

  it('iOS 26: an adult range saves 18 and over', async () => {
    mockApple.supported = true;
    mockApple.answer = '18_plus';
    await render(wrap(<AgeScreen />));
    await fireEvent.press(screen.getByTestId('age-continue'));
    await waitFor(() => expect(mockSetAgeBand).toHaveBeenCalledWith('18_plus'));
    expect(mockRouter.back).toHaveBeenCalled();
  });

  it('signing out is the other way out', async () => {
    await render(wrap(<AgeScreen />));
    await fireEvent.press(screen.getByTestId('age-sign-out'));
    await waitFor(() => expect(mockRouter.dismissAll).toHaveBeenCalled());
    expect(mockSignOut).toHaveBeenCalled();
  });
});
