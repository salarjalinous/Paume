import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactNode } from 'react';

import GuideScreen from '@/app/guides/[id]';
import PermitScreen from '@/app/permit';
import SeasonsScreen from '@/app/seasons';
import NotificationsScreen from '@/app/notifications';
import { track } from '@/lib/analytics';
import type { Court } from '@/lib/courts/types';
import type { GuideCourt } from '@/lib/guides/guides';
import { removePermit, savePermit } from '@/lib/permits/api';
import type { PermitEntry } from '@/lib/permits/permits';
import { expiryChoices } from '@/lib/permits/permits';

// Season calendar, permit wallet, the permit guide and the new notification switches
// (docs/specs/seasons-permits.md, docs/specs/notifications.md section 8).

jest.mock('expo-router', () => ({
  router: { push: jest.fn() },
  Link: ({ children }: { children: ReactNode }) => children,
  useLocalSearchParams: () => mockParams.value,
}));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('@/lib/supabase', () => ({ getSupabase: () => null }));
jest.mock('@/lib/analytics', () => ({ track: jest.fn() }));

const mockParams: { value: Record<string, string> } = { value: {} };
const mockSession: { value: unknown } = { value: { user: { id: 'u1' } } };
jest.mock('@/lib/auth/session', () => ({ useSession: () => mockSession.value }));

const mockPermit: { value: PermitEntry | null; fail: boolean } = { value: null, fail: false };
jest.mock('@/lib/permits/api', () => ({
  loadPermit: jest.fn(async () => {
    if (mockPermit.fail) throw new Error('offline');
    return mockPermit.value;
  }),
  savePermit: jest.fn(async () => undefined),
  removePermit: jest.fn(async () => undefined),
}));

const PARK = '00000000-0000-4000-8000-0000000000a1';
const DOME = '00000000-0000-4000-8000-0000000000a2';
const mockCourts: Record<string, Court> = {};
const mockSaved: { status: 'ready' | 'signed-out' | 'loading'; ids: string[] } = { status: 'ready', ids: [] };
jest.mock('@/hooks/use-saved-courts', () => ({
  useSavedCourts: () => ({
    status: mockSaved.status,
    wantToPlay: mockSaved.ids.map((id) => ({ courtId: id, kind: 'want_to_play', note: null, createdAt: '2026-12-01', venueId: null })),
    favorites: [],
    error: null,
  }),
}));
jest.mock('@/hooks/use-courts', () => ({
  useCourts: () => ({ get: (id: string) => mockCourts[id] ?? null, loading: false, failed: false, retry: () => undefined }),
}));
const mockGuides: { courts: GuideCourt[] | null } = { courts: [] };
jest.mock('@/hooks/use-guides', () => ({
  useGuideCourts: () => ({
    data: mockGuides.courts ? { courts: mockGuides.courts, source: 'live' } : null,
    error: null,
    reload: () => undefined,
  }),
}));
jest.mock('@/lib/notifications/device', () => ({
  notificationPermission: jest.fn(async () => 'granted'),
  requestNotificationPermission: jest.fn(async () => 'granted'),
}));
jest.mock('@/lib/notifications/api', () => ({
  registerThisDevice: jest.fn(async () => true),
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  loadPrefs: jest.fn(async () => ({ ...require('@/lib/notifications/kinds').DEFAULT_PREFS })),
  savePrefs: jest.fn(async () => undefined),
}));

const court = (over: Partial<Court>): Court => ({
  id: PARK,
  name: 'Astoria Park',
  location: { latitude: 40.77, longitude: -73.92 },
  courtCount: 14,
  surfaces: ['hard'],
  indoor: false,
  lit: false,
  access: 'permit',
  status: 'open',
  reviewStatus: 'approved',
  inSeason: false,
  seasonOpenMd: 407,
  seasonCloseMd: 1118,
  hours: null,
  borough: 'Queens',
  bookingUrl: null,
  sourceName: 'nyc_parks',
  sourceUrl: null,
  sourceLicense: 'public',
  ...over,
});

beforeEach(() => {
  jest.clearAllMocks();
  mockSession.value = { user: { id: 'u1' } };
  mockPermit.value = null;
  mockPermit.fail = false;
  mockSaved.status = 'ready';
  mockSaved.ids = [];
  mockGuides.courts = [];
  for (const k of Object.keys(mockCourts)) delete mockCourts[k];
});

describe('season calendar', () => {
  it('shows the Parks season, saved courts open now first, and bubble dates', async () => {
    mockCourts[PARK] = court({});
    mockCourts[DOME] = court({ id: DOME, name: 'Sutton East', indoor: true, inSeason: true, seasonOpenMd: null, seasonCloseMd: null, sourceName: 'curated' });
    mockSaved.ids = [PARK, DOME];
    mockGuides.courts = [
      {
        id: 'b1', name: 'McCarren Bubble', courtCount: 6, surfaces: ['hard'], indoor: true, lit: true, access: 'pay_and_play',
        status: 'open', reviewStatus: 'approved', borough: 'Brooklyn', sourceName: 'curated', sourceLicense: 'curated',
        seasonOpenMd: 1015, seasonCloseMd: 430, venueId: 'v1', venueName: 'McCarren Tennis Center', hours: null, prices: [],
      },
    ];
    await render(<SeasonsScreen />);
    expect(screen.getByTestId('seasons-parks-line').props.children).toMatch(/season runs Apr|In season now/);
    const saved = screen.getByTestId('seasons-saved');
    expect(saved).toBeTruthy();
    expect(screen.getByTestId(`seasons-saved-${DOME}`)).toBeTruthy();
    expect(screen.getByText('Sutton East')).toBeTruthy();
    expect(screen.getByTestId('seasons-bubble-b1')).toBeTruthy();
    expect(screen.getByText('Up Oct 15 to Apr 30')).toBeTruthy();
    expect(screen.getByTestId('seasons-permit-wallet')).toBeTruthy();
    expect(screen.getByTestId('seasons-permit-guide')).toBeTruthy();
  });

  it('asks a signed-out player to sign in, and says when nothing is saved', async () => {
    mockSaved.status = 'signed-out';
    await render(<SeasonsScreen />);
    expect(screen.getByTestId('seasons-saved-signed-out')).toBeTruthy();
    mockSaved.status = 'ready';
    await render(<SeasonsScreen />);
    expect(screen.getByTestId('seasons-saved-empty')).toBeTruthy();
    expect(screen.getByTestId('seasons-bubbles-empty')).toBeTruthy();
  });
});

describe('permit wallet', () => {
  it('saves only an end date picked from the season ends', async () => {
    await render(<PermitScreen />);
    await waitFor(() => expect(screen.getByTestId('permit-none')).toBeTruthy());
    const first = expiryChoices(new Date())[0];
    await fireEvent.press(screen.getByTestId(`permit-expiry-${first.id}`));
    await waitFor(() => expect(screen.getByTestId('permit-status')).toBeTruthy());
    expect(savePermit).toHaveBeenCalledWith('u1', first.id);
    expect(screen.getByTestId('permit-reminder-line')).toBeTruthy();
    // Nothing but the date goes to the server.
    expect((savePermit as jest.Mock).mock.calls[0]).toHaveLength(2);
    await fireEvent.press(screen.getByTestId('permit-remove'));
    await waitFor(() => expect(screen.getByTestId('permit-none')).toBeTruthy());
    expect(removePermit).toHaveBeenCalledWith('u1');
  });

  it('shows a saved permit and says what Paume keeps', async () => {
    mockPermit.value = { expiresOn: expiryChoices(new Date())[0].id, remindedFor: null };
    await render(<PermitScreen />);
    await waitFor(() => expect(screen.getByTestId('permit-status')).toBeTruthy());
    expect(screen.getByText(/Never the permit number or a\s+photo/)).toBeTruthy();
    expect(screen.getByTestId('permit-guide-link')).toBeTruthy();
  });

  it('says when the wallet did not load, and asks to sign in when signed out', async () => {
    mockPermit.fail = true;
    await render(<PermitScreen />);
    await waitFor(() => expect(screen.getByTestId('permit-error')).toBeTruthy());
    mockSession.value = null;
    await render(<PermitScreen />);
    expect(screen.getByTestId('permit-signed-out')).toBeTruthy();
  });
});

describe('How NYC permits work', () => {
  it('opens as an editorial guide with prices, sources and the date checked', async () => {
    mockParams.value = { id: 'permits' };
    await render(<GuideScreen />);
    expect(screen.getByText('How NYC permits work')).toBeTruthy();
    expect(screen.getByText('$100, or $90 with IDNYC')).toBeTruthy();
    expect(screen.getByTestId('guide-checked').props.children).toMatch(/^Checked Dec 16, 2026/);
    expect(screen.getByTestId('guide-source-https://www.nycgovparks.org/permits/tennis-permits')).toBeTruthy();
    expect(screen.getByTestId('guide-permit-wallet')).toBeTruthy();
    expect(track).toHaveBeenCalledWith('guide_opened', { guide: 'permits' });
  });

  it('leaves catalog guides and unknown ids as they were', async () => {
    mockParams.value = { id: 'nope' };
    await render(<GuideScreen />);
    expect(screen.getByTestId('guide-unknown')).toBeTruthy();
  });
});

describe('notification settings', () => {
  it('has a switch for each new kind and says when planning notes never arrive', async () => {
    await render(<NotificationsScreen />);
    await waitFor(() => expect(screen.getByTestId('notify-court_alert')).toBeTruthy());
    for (const k of ['court_alert', 'rate_nudge', 'streak_reminder', 'permit_reminder']) {
      expect(screen.getByTestId(`notify-${k}`).props.value).toBe(true);
    }
    expect(screen.getByTestId('notify-planning-quiet').props.children).toMatch(/between 9 PM and 8 AM/);
  });
});
