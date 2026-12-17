import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { renderRouter } from 'expo-router/testing-library';
import { createElement } from 'react';
import { Text } from 'react-native';

import CourtLink from '@/app/c/[id]';
import ChooseUsernameScreen from '@/app/choose-username';
import ConnectionsScreen from '@/app/friends/index';
import SignInScreen from '@/app/sign-in';
import InviteScreen from '@/app/u/[code]';
import { openSafetySheet, requestFollow, respondFollow, rpc, type SocialGate } from '@/lib/social/api';

import { captureAnalytics, expectNoPlace } from './support/analytics';

jest.mock('@/global.css', () => ({}));

// A session store the screens subscribe to, so signing in re-renders the invite screen.
const mockState: { session: { user: { id: string } } | null; gate: SocialGate; username: string | null } = {
  session: null,
  gate: 'ready',
  username: 'ben',
};
const mockListeners = new Set<() => void>();
function mockSetSession(s: typeof mockState.session) {
  mockState.session = s;
  mockListeners.forEach((l) => l());
}
jest.mock('@/lib/auth/session', () => ({
  useSession: () => {
    const { useSyncExternalStore } = jest.requireActual('react');
    return useSyncExternalStore(
      (l: () => void) => {
        mockListeners.add(l);
        return () => mockListeners.delete(l);
      },
      () => mockState.session,
    );
  },
}));
jest.mock('@/lib/auth/profile', () => ({
  useProfile: () => ({ profile: null, reload: () => {} }),
  usernameAvailable: jest.fn(async () => true),
  saveUsername: jest.fn(async () => {
    mockState.username = 'ben';
    return 'ok';
  }),
}));
jest.mock('@/lib/auth/google', () => ({
  signInWithGoogle: jest.fn(async () => {
    mockSetSession({ user: { id: 'u1' } });
    return 'ok';
  }),
}));
jest.mock('@/lib/auth/apple', () => ({ signInWithApple: jest.fn(async () => 'ok') }));
jest.mock('@/lib/supabase', () => {
  const chain = {
    select: () => chain,
    eq: () => chain,
    // Age answered already (the age step: age-signup.test.tsx).
    maybeSingle: async () => ({ data: { username: mockState.username, age_band: '18_plus' }, error: null }),
  };
  return {
    getSupabase: () => ({ from: () => chain, auth: { getUser: async () => ({ data: { user: { id: 'u1' } } }) } }),
  };
});
jest.mock('@/lib/social/api', () => ({
  ...jest.requireActual('@/lib/social/api'),
  useSocialGate: () => {
    const { useSyncExternalStore } = jest.requireActual('react');
    const session = useSyncExternalStore(
      (l: () => void) => {
        mockListeners.add(l);
        return () => mockListeners.delete(l);
      },
      () => mockState.session,
    );
    return { gate: session ? mockState.gate : undefined, reload: async () => {} };
  },
  rpc: jest.fn(),
  loadConnections: jest.fn(async () => [
    { username: 'ben', kind: 'request', since: '2026-12-16T00:00:00Z', via: 'invite_link' },
    { username: 'cat', kind: 'request', since: '2026-12-16T00:00:00Z', via: null },
  ]),
  respondFollow: jest.fn(async () => {}),
  requestFollow: jest.fn(async () => 'accepted'),
  openSafetySheet: jest.fn(),
}));

const CODE = 'k7m2p9qrst4v';
const stub = (id: string) =>
  function Stub() {
    const { useLocalSearchParams } = jest.requireActual('expo-router');
    const params = useLocalSearchParams();
    return createElement(Text, { testID: id }, `${id} ${params.id ?? ''}`);
  };
const routes = {
  'u/[code]': InviteScreen,
  'sign-in': SignInScreen,
  'choose-username': ChooseUsernameScreen,
  'c/[id]': CourtLink,
  'court/[id]': stub('court-stub'),
  social: stub('social-stub'),
  home: stub('home-stub'),
  'friends/gate': stub('gate-stub'),
};

/** The server answers: preview says ann invited you, redeem says the request is pending. */
function serverAnswers() {
  (rpc as jest.Mock).mockImplementation(async (fn: string, args: { p_code: string }) => {
    if (args.p_code !== CODE) return [];
    if (fn === 'invite_preview') return [{ username: 'ann', relation: 'none' }];
    if (fn === 'redeem_invite') return [{ username: 'ann', relation: 'pending' }];
    throw new Error(`unexpected ${fn}`);
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  mockState.session = null;
  mockState.gate = 'ready';
  mockState.username = 'ben';
  serverAnswers();
});

describe('opening an invite link signed in', () => {
  beforeEach(() => {
    mockState.session = { user: { id: 'u1' } };
  });

  it('names the inviter, says what they will see, and asks to follow in one tap', async () => {
    const analytics = captureAnalytics();
    await renderRouter(routes, { initialUrl: `/u/${CODE.toUpperCase()}` });
    await waitFor(() => expect(screen.getByTestId('invite-ready')).toBeTruthy());
    expect(screen.getByText('ann invited you')).toBeTruthy();
    expect(screen.getByText(/can follow you back without another request/)).toBeTruthy();
    expect(screen.getByText(/two days later, by court and day/)).toBeTruthy();
    // Nothing is sent until the tap.
    expect(rpc).not.toHaveBeenCalledWith('redeem_invite', expect.anything());
    await fireEvent.press(screen.getByTestId('invite-accept'));
    await waitFor(() => expect(screen.getByTestId('invite-sent')).toBeTruthy());
    expect(rpc).toHaveBeenCalledWith('redeem_invite', { p_code: CODE });
    expect(screen.getByText('Asked ann')).toBeTruthy();
    // Opened once, redeemed once; never the code or whose link it was.
    expect(analytics.events('invite_opened')).toEqual([{ signed_in: true }]);
    expect(analytics.events('invite_redeemed')).toEqual([{}]);
    for (const [, p] of analytics.capture.mock.calls) expectNoPlace(p, [CODE, CODE.toUpperCase(), 'ann']);
    analytics.restore();
  });

  it('the inviter can be reported or blocked from the link (App Store 1.2), and a block reloads it', async () => {
    await renderRouter(routes, { initialUrl: `/u/${CODE}` });
    await waitFor(() => expect(screen.getByTestId('invite-ready')).toBeTruthy());
    const button = screen.getByRole('button', { name: 'Report or block ann' });
    expect(button).toHaveTextContent('Report or block');
    await fireEvent.press(button);
    expect(openSafetySheet).toHaveBeenCalledWith({ username: 'ann', details: 'From an invite link.' }, expect.any(Function));
    const previews = () => (rpc as jest.Mock).mock.calls.filter(([fn]) => fn === 'invite_preview').length;
    const before = previews();
    await act(async () => (openSafetySheet as jest.Mock).mock.calls[0][1]());
    await waitFor(() => expect(previews()).toBe(before + 1));
  });

  it('a link that no longer works says so', async () => {
    const analytics = captureAnalytics();
    await renderRouter(routes, { initialUrl: '/u/zzzzzzzzzzzz' });
    await waitFor(() => expect(screen.getByTestId('invite-dead')).toBeTruthy());
    expect(analytics.events('invite_opened')).toEqual([{ signed_in: true }]);
    expect(analytics.events('invite_redeemed')).toEqual([]);
    analytics.restore();
  });

  it('a malformed link never reaches the server', async () => {
    await renderRouter(routes, { initialUrl: '/u/not-a-code' });
    expect(screen.getByTestId('invite-bad')).toBeTruthy();
    expect(rpc).not.toHaveBeenCalled();
  });

  it('your own link points you to sharing it', async () => {
    (rpc as jest.Mock).mockResolvedValueOnce([{ username: 'ben', relation: 'self' }]);
    await renderRouter(routes, { initialUrl: `/u/${CODE}` });
    await waitFor(() => expect(screen.getByTestId('invite-self')).toBeTruthy());
    expect(screen.queryByTestId('invite-report')).toBeNull();
  });

  it('Social setup comes first: the one age and terms step before the invite', async () => {
    mockState.gate = 'needs_terms';
    await renderRouter(routes, { initialUrl: `/u/${CODE}` });
    expect(screen.getByTestId('invite-needs-terms')).toBeTruthy();
    expect(rpc).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByTestId('invite-gate'));
    expect(screen).toHavePathname('/friends/gate');
  });
});

describe('opening an invite link signed out', () => {
  it('signing in carries the code and comes back to the invite', async () => {
    await renderRouter(routes, { initialUrl: `/u/${CODE}` });
    expect(screen.getByTestId('invite-signed-out')).toBeTruthy();
    expect(rpc).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByTestId('invite-sign-in'));
    expect(screen).toHavePathname('/sign-in');
    expect(screen).toHaveSearchParams({ next: 'invite', code: CODE });
    await fireEvent.press(screen.getByLabelText('Continue with Google'));
    await waitFor(() => expect(screen).toHavePathname(`/u/${CODE}`));
    await waitFor(() => expect(screen.getByTestId('invite-ready')).toBeTruthy());
    await fireEvent.press(screen.getByTestId('invite-accept'));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith('redeem_invite', { p_code: CODE }));
  });

  it('a new player signs up, picks a username, and lands back on the invite', async () => {
    mockState.username = null;
    await renderRouter(routes, { initialUrl: `/u/${CODE}` });
    await fireEvent.press(screen.getByTestId('invite-sign-in'));
    await fireEvent.press(screen.getByLabelText('Continue with Google'));
    await waitFor(() => expect(screen).toHavePathname('/choose-username'));
    expect(screen).toHaveSearchParams({ next: 'invite', code: CODE });
    await fireEvent.changeText(screen.getByPlaceholderText('username'), 'ben');
    await fireEvent.press(screen.getByText('Continue'));
    await waitFor(() => expect(screen).toHavePathname(`/u/${CODE}`));
    await waitFor(() => expect(screen.getByTestId('invite-ready')).toBeTruthy());
  });
});

describe('court links', () => {
  it('/c/<id> opens the court page', async () => {
    await renderRouter(routes, { initialUrl: '/c/3F0B6A52-1C2D-4E5F-8A9B-0C1D2E3F4A5B' });
    await waitFor(() => expect(screen).toHavePathname('/court/3f0b6a52-1c2d-4e5f-8a9b-0c1d2e3f4a5b'));
  });

  it('a malformed court link goes Home', async () => {
    await renderRouter(routes, { initialUrl: '/c/nope' });
    await waitFor(() => expect(screen).toHavePathname('/home'));
  });
});

describe('the inviter', () => {
  it('sees a request from the link and approves and follows back in one tap', async () => {
    mockState.session = { user: { id: 'u2' } };
    await renderRouter({ 'friends/index': ConnectionsScreen }, { initialUrl: '/friends' });
    await waitFor(() => expect(screen.getByTestId('approve-back-ben')).toBeTruthy());
    expect(screen.getByText('Opened your invite link')).toBeTruthy();
    // A plain request keeps plain Approve.
    expect(screen.getByTestId('approve-cat')).toBeTruthy();
    expect(screen.queryByTestId('approve-back-cat')).toBeNull();
    await act(async () => {
      fireEvent.press(screen.getByTestId('approve-back-ben'));
    });
    await waitFor(() => expect(requestFollow).toHaveBeenCalledWith('ben'));
    expect(respondFollow).toHaveBeenCalledWith('ben', true);
  });
});
