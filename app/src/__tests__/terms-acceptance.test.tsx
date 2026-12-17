/**
 * Terms acceptance (founder approval 2026-12-16, docs/specs/auth.md, Terms): agreement recorded
 * after a successful sign-in, asked once at launch when the version changed, and the Friends gate
 * asking only the age once the current terms are agreed.
 */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import GateScreen from '@/app/friends/gate';
import SignInScreen from '@/app/sign-in';
import TermsUpdateScreen from '@/app/terms-update';
import { resetTermsCheck, TermsCheck } from '@/components/legal/terms-check';
import { resetAgeBandForTests } from '@/lib/age/band';

const mockRouter = { back: jest.fn(), replace: jest.fn(), push: jest.fn(), dismissAll: jest.fn() };
jest.mock('expo-router', () => ({
  get router() {
    return mockRouter;
  },
  useLocalSearchParams: () => ({}),
}));
jest.mock('@/lib/auth/apple', () => ({ signInWithApple: jest.fn(async () => 'signed_in') }));
jest.mock('@/lib/auth/google', () => ({ signInWithGoogle: jest.fn(async () => 'signed_in') }));
const mockSession: { value: unknown } = { value: undefined };
jest.mock('@/lib/auth/session', () => ({ useSession: () => mockSession.value }));
const mockSignOut = jest.fn(async () => undefined);
jest.mock('@/lib/auth/profile', () => {
  class AccountDeletionHeld extends Error {}
  return { AccountDeletionHeld, deleteAccount: jest.fn(), signOut: () => mockSignOut() };
});
const mockTerms = {
  status: { current: '2027-02-01', accepted: '2026-12-14' } as { current: string; accepted: string | null } | null,
  record: jest.fn(async (_id: string) => true),
  accept: jest.fn(async () => undefined),
};
jest.mock('@/lib/legal/terms', () => ({
  ...jest.requireActual('@/lib/legal/terms'),
  termsStatus: jest.fn(async () => mockTerms.status),
  recordTermsAtSignIn: (id: string) => mockTerms.record(id),
  acceptCurrentTerms: () => mockTerms.accept(),
}));
const mockGate: { gate: string; termsAccepted: boolean | undefined } = { gate: 'needs_age', termsAccepted: true };
const mockSetAgeBand = jest.fn(async (_band: string) => undefined);
const mockAcceptTerms = jest.fn(async () => undefined);
jest.mock('@/lib/social/api', () => ({
  ...jest.requireActual('@/lib/social/api'),
  setAgeBand: (band: string) => mockSetAgeBand(band),
  acceptTerms: () => mockAcceptTerms(),
  useSocialGate: () => ({ gate: mockGate.gate, termsAccepted: mockGate.termsAccepted, reload: async () => {} }),
}));
jest.mock('@/lib/age/declared-range', () => ({
  ...jest.requireActual('@/lib/age/declared-range'),
  declaredAgeRangeSupported: () => false,
}));
// An adult who answered the age already (the age step has its own tests: age-signup.test.tsx).
const mockProfileRow = {
  data: { username: 'salar', age_band: '18_plus' } as { username: string | null; age_band?: string | null } | null,
};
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

beforeEach(() => {
  jest.clearAllMocks();
  resetTermsCheck();
  resetAgeBandForTests();
  mockTerms.status = { current: '2027-02-01', accepted: '2026-12-14' };
});

describe('sign-in', () => {
  it('records agreement to the current terms after a successful sign-in, before moving on', async () => {
    await render(wrap(<SignInScreen />));
    await fireEvent.press(screen.getByRole('button', { name: 'Continue with Google' }));
    await waitFor(() => expect(mockRouter.back).toHaveBeenCalled());
    expect(mockTerms.record).toHaveBeenCalledWith('u1');
    expect(mockTerms.record.mock.invocationCallOrder[0]).toBeLessThan(mockRouter.back.mock.invocationCallOrder[0]);
  });
});

describe('launch check', () => {
  it('asks once when the agreed version is older than the current one', async () => {
    mockSession.value = { user: { id: 'u1' } };
    const first = await render(<TermsCheck />);
    await waitFor(() => expect(mockRouter.push).toHaveBeenCalledWith('/terms-update'));
    await first.unmount();
    // A second mount in the same launch does not ask again.
    await render(<TermsCheck />);
    await act(async () => {});
    expect(mockRouter.push).toHaveBeenCalledTimes(1);
  });

  it('says nothing when the current version is agreed', async () => {
    mockSession.value = { user: { id: 'u1' } };
    mockTerms.status = { current: '2027-02-01', accepted: '2027-02-01' };
    await render(<TermsCheck />);
    await act(async () => {});
    expect(mockRouter.push).not.toHaveBeenCalled();
  });

  it('signed out at launch: a later sign-in is not checked here (the sign-in screen records it)', async () => {
    mockSession.value = null;
    const view = await render(<TermsCheck />);
    mockSession.value = { user: { id: 'u1' } };
    await view.rerender(<TermsCheck />);
    await act(async () => {});
    expect(mockRouter.push).not.toHaveBeenCalled();
  });
});

describe('terms update screen', () => {
  it('agreeing records the current version and closes; signing out is the other way out', async () => {
    await render(wrap(<TermsUpdateScreen />));
    expect(screen.getByText('We updated our terms')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('terms-update-agree'));
    await waitFor(() => expect(mockRouter.back).toHaveBeenCalled());
    expect(mockTerms.accept).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByTestId('terms-update-sign-out'));
    await waitFor(() => expect(mockSignOut).toHaveBeenCalled());
  });
});

describe('Friends gate', () => {
  it('with the current terms agreed, asks the age only and shows the rules as a reminder', async () => {
    mockGate.termsAccepted = true;
    await render(wrap(<GateScreen />));
    expect(screen.getByTestId('gate-age')).toBeTruthy();
    expect(screen.queryByTestId('gate-terms')).toBeNull();
    expect(screen.getByTestId('gate-rules')).toBeTruthy();
    expect(screen.getByTestId('gate-continue')).toHaveTextContent('Continue');
    await fireEvent.changeText(screen.getByTestId('age-year'), String(new Date().getFullYear() - 30));
    await fireEvent.press(screen.getByTestId('gate-continue'));
    await waitFor(() => expect(mockSetAgeBand).toHaveBeenCalledWith('18_plus'));
    expect(mockAcceptTerms).not.toHaveBeenCalled();
  });

  it('without them (an older account), asks both together as before', async () => {
    mockGate.termsAccepted = false;
    await render(wrap(<GateScreen />));
    expect(screen.getByTestId('gate-terms')).toBeTruthy();
    expect(screen.getByTestId('gate-continue')).toHaveTextContent('Agree and continue');
    await fireEvent.changeText(screen.getByTestId('age-year'), String(new Date().getFullYear() - 30));
    await fireEvent.press(screen.getByTestId('gate-continue'));
    await waitFor(() => expect(mockAcceptTerms).toHaveBeenCalled());
  });
});
