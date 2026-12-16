import { act, fireEvent, screen } from '@testing-library/react-native';
import { renderRouter } from 'expo-router/testing-library';
import { createElement } from 'react';

import CheckinScreen from '@/app/checkin';
import { VenueRows } from '@/components/venue/venue-rows';
import { submitCheckin } from '@/lib/checkin/client';
import type { VerifyResponse } from '@/lib/checkin/types';
import { clearCourtCacheForTests, rememberCourts } from '@/lib/courts/cache';
import { courtFromRow, type CourtRow } from '@/lib/courts/repository';
import { clearVenuesForTests, venuesFromRows, type CourtVenueRow } from '@/lib/venues/api';

// The check-in screen at a twin venue in winter: the player tapped McCarren Park's outdoor
// row (closed until Apr 7); the server will record the bubble, and the screen says so.

jest.mock('@/global.css', () => ({}));
jest.mock('@/components/checkin/stamp', () => ({ LusiHicStamp: () => null }));
// A live fix the watch hands over at once, when a test sets one.
const mockWatchFix: { value: unknown } = { value: null };
jest.mock('expo-location', () => ({
  useForegroundPermissions: () => [{ granted: true, canAskAgain: true, ios: { accuracy: 'full' } }, jest.fn()],
  watchPositionAsync: jest.fn(async (_opts: unknown, cb: (l: unknown) => void) => {
    if (mockWatchFix.value) cb(mockWatchFix.value);
    return { remove: () => {} };
  }),
  getLastKnownPositionAsync: jest.fn(async () => ({
    coords: { latitude: 40.7208, longitude: -73.9507, accuracy: 8 },
    timestamp: Date.now(),
    mocked: false,
  })),
  Accuracy: { Balanced: 3, BestForNavigation: 6 },
}));
const mockVenues: { rows: CourtVenueRow[] } = { rows: [] };
jest.mock('@/lib/supabase', () => {
  const client = {
    rpc: async (name: string) =>
      name === 'court_venues' ? { data: mockVenues.rows, error: null } : { data: null, error: null },
  };
  return { getSupabase: () => client };
});
// The stand-in client has no auth; the check-in reads the record (NYC goals) through the session.
jest.mock('@/lib/auth/session', () => ({ useSession: () => null }));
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

const OUTDOOR = '00000000-0000-4000-8000-000000000001';
const BUBBLE = '00000000-0000-4000-8000-000000000002';
const VENUE = '00000000-0000-4000-8000-0000000000aa';

const base: CourtRow = {
  id: OUTDOOR,
  name: 'McCarren Park',
  latitude: 40.7208,
  longitude: -73.9507,
  court_count: 7,
  surfaces: ['hard'],
  indoor: false,
  lit: true,
  access: 'permit',
  status: 'open',
  review_status: 'approved',
  in_season: false,
  borough: 'Brooklyn',
  booking_url: null,
  source_name: 'nyc_parks',
  source_url: null,
  source_license: 'NYC Open Data',
};
const outdoorRow: CourtVenueRow = {
  ...base,
  venue_id: VENUE,
  venue_name: 'McCarren Tennis Center',
  season_open_md: 407,
  season_close_md: 1118,
};
const bubbleRow: CourtVenueRow = {
  ...outdoorRow,
  id: BUBBLE,
  name: 'McCarren Tennis Center',
  latitude: 40.72083,
  court_count: 6,
  indoor: true,
  access: 'pay_and_play',
  in_season: true,
  source_name: 'paume_curated',
  season_open_md: 1015,
  season_close_md: 427,
};

const recorded: VerifyResponse = {
  checkin_id: 'k1',
  status: 'verified',
  score: 0.9,
  reasons: [],
  court: { id: BUBBLE, name: 'McCarren Tennis Center' },
  played_on: '2026-12-20',
  points: 35,
  new_court: true,
  scores_points: true,
  repeat: false,
  hint_court_id: OUTDOOR,
  hint_court_name: 'McCarren Park',
  hint_used: false,
};

beforeEach(() => {
  mockWatchFix.value = null;
  clearCourtCacheForTests();
  clearVenuesForTests();
  rememberCourts([courtFromRow(base)]);
  mockVenues.rows = [outdoorRow, bubbleRow];
});

it('names the court it will record before the tap, and after it', async () => {
  jest.mocked(submitCheckin).mockResolvedValueOnce(recorded);
  await renderRouter({ checkin: CheckinScreen }, { initialUrl: `/checkin?courtId=${OUTDOOR}` });
  await act(async () => {});
  expect(await screen.findByTestId('checkin-swap-notice')).toHaveTextContent(
    'McCarren Park is closed until Apr 7. This check-in records McCarren Tennis Center, open now.',
  );
  expect(screen.getByText('At McCarren Tennis Center? Tap once you are on court.')).toBeTruthy();

  await fireEvent.press(screen.getByTestId('checkin-submit'));
  // The tapped court still goes to the server as the hint; the server decides.
  expect(JSON.parse(JSON.stringify(jest.mocked(submitCheckin).mock.calls[0][0])).court_id).toBe(OUTDOOR);
  expect(await screen.findByTestId('checkin-recorded-elsewhere')).toHaveTextContent(
    'Recorded at McCarren Tennis Center, not McCarren Park.',
  );
});

it('says nothing extra when the tapped court is the one recorded', async () => {
  mockVenues.rows = [];
  jest.mocked(submitCheckin).mockResolvedValueOnce({
    ...recorded,
    court: { id: OUTDOOR, name: 'McCarren Park' },
    hint_used: true,
  });
  await renderRouter({ checkin: CheckinScreen }, { initialUrl: `/checkin?courtId=${OUTDOOR}` });
  await act(async () => {});
  expect(screen.queryByTestId('checkin-swap-notice')).toBeNull();
  expect(screen.getByText('At McCarren Park? Tap once you are on court.')).toBeTruthy();
  await fireEvent.press(screen.getByTestId('checkin-submit'));
  expect(await screen.findByTestId('checkin-done')).toBeTruthy();
  expect(screen.queryByTestId('checkin-recorded-elsewhere')).toBeNull();
});

it("says You're not at X when the live fix is far from the tapped court", async () => {
  mockVenues.rows = [];
  // In Prospect Park, about 7.5 km from McCarren Park.
  mockWatchFix.value = { coords: { latitude: 40.6512, longitude: -73.9716, accuracy: 8 }, timestamp: Date.now(), mocked: false };
  await renderRouter({ checkin: CheckinScreen }, { initialUrl: `/checkin?courtId=${OUTDOOR}` });
  await act(async () => {});
  expect(await screen.findByTestId('checkin-not-here')).toHaveTextContent(
    /You're not at McCarren Park \(.+ away\)\. A check-in records the court you are on\./,
  );
  expect(screen.queryByText(/At McCarren Park\?/)).toBeNull();
  // The tap still goes through: the server records the court the player is on.
  expect(screen.getByTestId('checkin-submit')).toBeTruthy();
});

it('at the twin row the player is at the venue: no "not at" line', async () => {
  // Standing at the bubble while the outdoor row was tapped.
  mockWatchFix.value = { coords: { latitude: 40.72083, longitude: -73.9507, accuracy: 8 }, timestamp: Date.now(), mocked: false };
  await renderRouter({ checkin: CheckinScreen }, { initialUrl: `/checkin?courtId=${OUTDOOR}` });
  await act(async () => {});
  expect(await screen.findByTestId('checkin-swap-notice')).toBeTruthy();
  expect(screen.queryByTestId('checkin-not-here')).toBeNull();
});

it('the court page lists the venue rows as sections, the current one marked', async () => {
  const [venue] = venuesFromRows([outdoorRow, bubbleRow]);
  await renderRouter(
    { 'court/[id]': () => createElement(VenueRows, { venue, currentId: OUTDOOR }) },
    { initialUrl: `/court/${OUTDOOR}` },
  );
  const outdoor = screen.getByTestId(`venue-row-${OUTDOOR}`);
  expect(outdoor).toHaveTextContent(/McCarren Park/);
  expect(outdoor).toHaveTextContent(/7 hard courts, outdoor\. Closed until Apr 7/);
  expect(outdoor).toHaveTextContent(/This page/);
  const bubble = screen.getByTestId(`venue-row-${BUBBLE}`);
  expect(bubble).toHaveTextContent(/6 hard courts, indoor\. Open now/);
  expect(bubble).not.toHaveTextContent(/This page/);
});
