import { act, fireEvent, screen } from '@testing-library/react-native';
import { useLocalSearchParams } from 'expo-router';
import { renderRouter } from 'expo-router/testing-library';
import { createElement } from 'react';
import { Text } from 'react-native';

import HomeScreen from '@/app/(tabs)/home';
import { clearCourtCacheForTests } from '@/lib/courts/cache';
import type { NearbyCourtRow } from '@/lib/courts/repository';
import { clearVenuesForTests, type CourtVenueRow } from '@/lib/venues/api';

// Home with a twin venue in winter: McCarren Park's outdoor courts (out of season) and the
// McCarren Tennis Center bubble over them are one venue (docs/specs/courts-catalog.md section 5).
const HERE = { latitude: 40.72, longitude: -73.95 };

jest.mock('expo-location', () => ({
  getForegroundPermissionsAsync: jest.fn(),
  requestForegroundPermissionsAsync: jest.fn().mockResolvedValue({ status: 'denied' }),
  getCurrentPositionAsync: jest.fn(),
  Accuracy: { Balanced: 3 },
}));

const mockDb = {
  calls: [] as { name: string; args: unknown }[],
  courts: [] as NearbyCourtRow[],
  venues: [] as CourtVenueRow[],
  venueSummary: null as unknown,
};
jest.mock('@/lib/supabase', () => {
  const client = {
    rpc: async (name: string, args: Record<string, unknown>) => {
      mockDb.calls.push({ name, args });
      if (name === 'nearby_courts') return { data: mockDb.courts, error: null };
      if (name === 'court_venues') {
        const ids = args.p_court_ids as string[];
        const asked = new Set(mockDb.venues.filter((v) => ids.includes(v.id)).map((v) => v.venue_id));
        return { data: mockDb.venues.filter((v) => asked.has(v.venue_id)), error: null };
      }
      if (name === 'venue_summary') return { data: mockDb.venueSummary, error: null };
      return { data: null, error: null };
    },
    from: () => {
      const builder = {
        select: () => builder,
        eq: () => builder,
        maybeSingle: async () => ({ data: null, error: null }),
      };
      return builder;
    },
  };
  return { getSupabase: () => client };
});
jest.mock('@/lib/auth/session', () => ({ useSession: () => null }));
jest.mock('@/lib/auth/profile', () => ({ useProfile: () => ({ profile: null, reload: () => {} }) }));
jest.mock('@/lib/checkin/mine', () => ({
  ...jest.requireActual('@/lib/checkin/mine'),
  useMyRecord: () => ({ mode: 'signed-out' }),
}));
jest.mock('@/lib/social/api', () => ({
  ...jest.requireActual('@/lib/social/api'),
  useSocialGate: () => ({ gate: undefined, reload: async () => {} }),
}));

const Location = jest.requireMock('expo-location') as {
  getForegroundPermissionsAsync: jest.Mock;
  getCurrentPositionAsync: jest.Mock;
};

const OUTDOOR = '00000000-0000-4000-8000-000000000001';
const BUBBLE = '00000000-0000-4000-8000-000000000002';
const OTHER = '00000000-0000-4000-8000-000000000003';
const VENUE = '00000000-0000-4000-8000-0000000000aa';

function row(id: string, m: number, extra: Partial<NearbyCourtRow>): NearbyCourtRow {
  return {
    id,
    name: 'Court',
    latitude: HERE.latitude + m / 111_195,
    longitude: HERE.longitude,
    court_count: 7,
    surfaces: ['hard'],
    indoor: false,
    lit: false,
    access: 'permit',
    status: 'open',
    review_status: 'approved',
    in_season: true,
    borough: 'Brooklyn',
    booking_url: null,
    source_name: 'nyc_parks',
    source_url: null,
    source_license: 'NYC Open Data',
    distance_m: m,
    ...extra,
  };
}

const outdoor = row(OUTDOOR, 30, { name: 'McCarren Park', in_season: false });
const bubble = row(BUBBLE, 33, {
  name: 'McCarren Tennis Center',
  indoor: true,
  access: 'pay_and_play',
  court_count: 6,
  source_name: 'paume_curated',
});
const other = row(OTHER, 900, { name: 'Bushwick Inlet Tennis', indoor: true, access: 'pay_and_play' });

const venueRow = (r: NearbyCourtRow, open: number | null, close: number | null): CourtVenueRow => {
  const { distance_m: _d, ...court } = r;
  return { ...court, venue_id: VENUE, venue_name: 'McCarren Tennis Center', season_open_md: open, season_close_md: close };
};

function CheckinFlowStub() {
  const { courtId } = useLocalSearchParams<{ courtId?: string }>();
  return createElement(Text, { testID: 'checkin-flow' }, `flow ${courtId ?? 'no court'}`);
}

async function openHome() {
  await renderRouter(
    {
      home: HomeScreen,
      index: () => null,
      checkin: CheckinFlowStub,
      'court/[id]': () => null,
      'sign-in': () => null,
    },
    { initialUrl: '/home' },
  );
  await act(async () => {});
  await act(async () => {});
}

beforeEach(() => {
  clearCourtCacheForTests();
  clearVenuesForTests();
  Location.getForegroundPermissionsAsync.mockResolvedValue({ status: 'granted' });
  Location.getCurrentPositionAsync.mockResolvedValue({ coords: HERE, timestamp: Date.now() });
  mockDb.calls = [];
  mockDb.courts = [outdoor, bubble, other];
  mockDb.venues = [venueRow(outdoor, 407, 1118), venueRow(bubble, 1015, 427)];
  mockDb.venueSummary = {
    ratings: 14,
    last_rated_on: null,
    meters: [{ id: 'surface', mean: 4.1, n: 9 }],
    score: null,
    score_players: 0,
    courts: 2,
  };
});

it('lists a twin venue once, by its open row, with the sibling seasons summarized', async () => {
  await openHome();
  const entry = await screen.findByTestId(`home-court-${BUBBLE}`);
  expect(entry).toHaveTextContent(/McCarren Tennis Center/);
  expect(screen.queryByTestId(`home-court-${OUTDOOR}`)).toBeNull();
  expect(screen.getByTestId(`home-court-${BUBBLE}-seasons`)).toHaveTextContent('Outdoor closed until Apr 7, bubble open now');
  // Opinions for the venue, with their count (Rule 2).
  expect(await screen.findByTestId(`home-court-${BUBBLE}-rating`)).toHaveTextContent(/Surface 4.1 of 5 from 9 players/);
  const summaryCalls = mockDb.calls.filter((c) => c.name === 'venue_summary');
  expect(summaryCalls.map((c) => c.args)).toEqual([{ p_venue_id: VENUE }]);
  // A court without a venue is listed as itself.
  expect(screen.getByTestId(`home-court-${OTHER}`)).toBeTruthy();
});

it("says you're at the row open today, and opens check-in with it", async () => {
  await openHome();
  expect(screen.getByTestId('home-checkin-hint')).toHaveTextContent("You're at McCarren Tennis Center");
  await fireEvent.press(screen.getByTestId('home-open-checkin'));
  expect(await screen.findByTestId('checkin-flow')).toHaveTextContent(`flow ${BUBBLE}`);
});

it('without the venue lookup, each row stands alone: the bubble is listed, the resting outdoor row only counted', async () => {
  mockDb.venues = [];
  await openHome();
  expect(await screen.findByTestId(`home-court-${BUBBLE}`)).toBeTruthy();
  expect(screen.queryByTestId(`home-court-${OUTDOOR}`)).toBeNull();
  expect(screen.queryByTestId(`home-court-${BUBBLE}-seasons`)).toBeNull();
  expect(screen.getByTestId(`home-court-${BUBBLE}-open`)).toHaveTextContent('Open today, year round');
  expect(screen.getByTestId('home-closer')).toHaveTextContent(/^1 court within .* is closed for the season/);
});
