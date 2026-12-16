import { fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react-native';
import { Share } from 'react-native';

import { useCourtSearch } from '@/hooks/use-court-search';
import { answeredCount } from '@/lib/analytics/props';

import { captureAnalytics, expectNoPlace } from './support/analytics';

// Launch dashboard events at the call sites not covered by the screen tests
// (docs/analytics.md): invite shares, the QR code, and a search that finds nothing.

const LINK = 'https://playpaume.com/u/k7m2p9qrst4v';
jest.mock('@/components/notifications/notification-primer', () => ({ NotificationPrimer: () => null }));
jest.mock('expo-router', () => ({ router: { back: jest.fn(), replace: jest.fn(), push: jest.fn() } }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('@/lib/supabase', () => ({ getSupabase: () => null }));
jest.mock('@/lib/auth/profile', () => ({ useProfile: () => ({ profile: { id: 'u1', username: 'ana' }, reload: () => {} }) }));
jest.mock('@/lib/social/api', () => ({ useSocialGate: () => ({ gate: 'ready', reload: jest.fn() }) }));
jest.mock('@/lib/share/invites', () => ({
  ...jest.requireActual('@/lib/share/invites'),
  loadMyInviteLink: jest.fn(async () => 'https://playpaume.com/u/k7m2p9qrst4v'),
}));

// eslint-disable-next-line @typescript-eslint/no-require-imports
const InviteScreen = require('@/app/friends/invite').default as () => React.JSX.Element;
// eslint-disable-next-line @typescript-eslint/no-require-imports
const QrScreen = require('@/app/friends/qr').default as () => React.JSX.Element;

let analytics: ReturnType<typeof captureAnalytics>;
beforeEach(() => {
  analytics = captureAnalytics();
});
afterEach(() => {
  analytics.restore();
  jest.restoreAllMocks();
});

describe('invite_shared', () => {
  it('sends the method and whether the share sheet says it went out, never the link', async () => {
    jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction', activityType: undefined });
    await render(<InviteScreen />);
    await waitFor(() => expect(screen.getByTestId('friend-invite-share')).toBeTruthy());
    await fireEvent.press(screen.getByTestId('friend-invite-share'));
    await waitFor(() => expect(analytics.events('invite_shared')).toEqual([{ method: 'link', completed: true }]));
    expectNoPlace(analytics.events('invite_shared')[0], [LINK, 'k7m2p9qrst4v', 'ana']);
  });

  it('a dismissed share sheet says so', async () => {
    jest.spyOn(Share, 'share').mockResolvedValue({ action: 'dismissedAction', activityType: undefined });
    await render(<InviteScreen />);
    await waitFor(() => expect(screen.getByTestId('friend-invite-share')).toBeTruthy());
    await fireEvent.press(screen.getByTestId('friend-invite-share'));
    await waitFor(() => expect(analytics.events('invite_shared')).toEqual([{ method: 'link', completed: false }]));
  });

  it('showing the QR code counts as a share with no answer', async () => {
    await render(<QrScreen />);
    await waitFor(() => expect(analytics.events('invite_shared')).toEqual([{ method: 'qr', completed: null }]));
    expectNoPlace(analytics.events('invite_shared')[0], [LINK, 'k7m2p9qrst4v']);
  });
});

describe('search_no_results', () => {
  it('sends only how many characters were typed, never the words or the map center', async () => {
    const search = jest.fn(async () => []);
    await renderHook(() => useCourtSearch('Bedford-Stuyvesant', { latitude: 40.6872, longitude: -73.9418 }, search));
    await waitFor(() => expect(analytics.events('search_no_results')).toEqual([{ query_length: 18 }]));
    expectNoPlace(analytics.events('search_no_results')[0], ['Bedford', '40.687', '-73.94']);
  });

  it('sends nothing when the search finds courts', async () => {
    const search = jest.fn(async () => [{ id: 'c1' }] as never);
    await renderHook(() => useCourtSearch('McCarren', null, search));
    await waitFor(() => expect(search).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 0));
    expect(analytics.events('search_no_results')).toEqual([]);
  });
});

describe('answeredCount', () => {
  it('counts the questions answered, amenities as one, and never reads the answers', () => {
    expect(answeredCount(null)).toBe(0);
    expect(answeredCount({ surface: 4, wait: 'under_15', amenities: { water: true, lights: false } })).toBe(3);
  });
});
