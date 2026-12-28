import { act, fireEvent, screen, waitFor, within } from '@testing-library/react-native';
import * as Location from 'expo-location';
import { renderRouter } from 'expo-router/testing-library';
import { router } from 'expo-router';

import HomeScreen from '@/app/(tabs)/home';
import MapScreen from '@/app/(tabs)/index';
import GuideScreen from '@/app/guides/[id]';
import ScoresScreen from '@/app/scores';
import GuidesScreen from '@/app/guides/index';
import RankedScreen from '@/app/(tabs)/ranked';
import ProfileScreen from '@/app/(tabs)/profile';
import SocialScreen from '@/app/(tabs)/social';
import CheckinScreen from '@/app/checkin';
import CheckinsScreen from '@/app/checkins';
import CourtScreen from '@/app/court/[id]';
import AgeScreen from '@/app/friends/age';
import GateScreen from '@/app/friends/gate';
import FindFriendsScreen from '@/app/friends/find';
import ConnectionsScreen from '@/app/friends/index';
import TermsScreen from '@/app/friends/terms';
import { TAB_ORDER } from '@/components/app-tabs';
import { setAnalyticsClientForTests } from '@/lib/analytics';
import type { MyCheckin, MyRecord } from '@/lib/checkin/mine';
import { clearCourtCacheForTests } from '@/lib/courts/cache';
import type { Court } from '@/lib/courts/types';

/** Drawings are hidden from screen readers, so queries for them include hidden elements. */
const HIDDEN = { includeHiddenElements: true };

const perm: { value: unknown } = { value: null };
jest.mock('expo-location', () => ({
  getForegroundPermissionsAsync: jest.fn().mockResolvedValue({ status: 'undetermined' }),
  requestForegroundPermissionsAsync: jest.fn().mockResolvedValue({ status: 'denied' }),
  getCurrentPositionAsync: jest.fn(),
  getLastKnownPositionAsync: jest.fn().mockResolvedValue(null),
  watchPositionAsync: jest.fn().mockResolvedValue({ remove: () => {} }),
  useForegroundPermissions: () => [perm.value, jest.fn()],
  Accuracy: { Balanced: 3, BestForNavigation: 6 },
}));
jest.mock('@/components/courts-map', () => ({ hasMapboxToken: false, CourtsMap: () => null }));
// Reanimated has no Jest setup here; the stamp's words are enough for these tests.
jest.mock('@/components/checkin/stamp', () => {
  const { createElement } = jest.requireActual('react');
  const { Text } = jest.requireActual('react-native');
  return {
    LusiHicStamp: (p: { username: string | null; isoDate: string; court: string }) =>
      createElement(Text, { testID: 'lusi-hic-stamp' }, `${p.username} lusi hic, ${p.isoDate}, ${p.court}`),
  };
});
jest.mock('@/lib/supabase', () => ({ getSupabase: () => null }));
// Courts the map has not loaded come from courts_by_id; tests stand in for the server here.
const mockServerCourts: { value: Court[]; fail: boolean } = { value: [], fail: false };
jest.mock('@/lib/courts/repository', () => {
  const actual = jest.requireActual('@/lib/courts/repository');
  return {
    ...actual,
    getCourtsByIds: async (ids: string[]) => {
      if (mockServerCourts.fail) throw new Error('offline');
      const fromServer = mockServerCourts.value.filter((c) => ids.includes(c.id));
      return [...fromServer, ...(await actual.getCourtsByIds(ids))];
    },
  };
});
const UNCACHED_ID = '00000000-0000-4000-8000-000000000042';
const uncachedCourt: Court = {
  id: UNCACHED_ID,
  name: 'Astoria Park tennis courts',
  location: { latitude: 40.7794, longitude: -73.9224 },
  courtCount: 14,
  surfaces: ['hard'],
  indoor: false,
  lit: true,
  access: 'permit',
  status: 'open',
  reviewStatus: 'approved',
  inSeason: true,
  borough: 'Queens',
  bookingUrl: null,
  sourceName: 'NYC Parks',
  sourceUrl: null,
  sourceLicense: 'NYC Open Data',
};
jest.mock('@/lib/checkin/client', () => ({
  ...jest.requireActual('@/lib/checkin/client'),
  startCheckinSession: () => new Promise(() => {}),
}));
jest.mock('@/lib/checkin/attest-native', () => ({
  prepareAttestKey: async () => {},
  checkinAttester: () => undefined,
}));

const mockRanking: { value: string[] } = { value: [] };
jest.mock('@/lib/ranking/store', () => ({
  loadRanking: async () => mockRanking.value,
  saveRanking: async () => {},
}));
jest.mock('@/lib/ranking/set-aside', () => ({ loadSetAside: async () => [], setAsideForLater: async () => {} }));
const mockTop: { value: unknown[] } = { value: [] };
jest.mock('@/lib/ranking/top', () => ({ loadTopCourts: async () => mockTop.value }));
const mockSummary: { value: unknown } = { value: null };
jest.mock('@/hooks/use-court-summary', () => {
  const summary = () => mockSummary.value ?? jest.requireActual('@/lib/courts/summary').EMPTY_SUMMARY;
  return {
    useCourtSummary: summary,
    useCourtSummaryState: () => ({ data: summary(), loaded: true }),
  };
});
const mockAccess = jest.fn(async (_id: string): Promise<unknown> => null);
jest.mock('@/lib/courts/access', () => ({
  ...jest.requireActual('@/lib/courts/access'),
  loadCourtAccess: (id: string) => mockAccess(id),
}));
const mockBrief = jest.fn(async (_id: string): Promise<unknown> => null);
jest.mock('@/lib/courts/brief', () => ({
  ...jest.requireActual('@/lib/courts/brief'),
  loadCourtBrief: (id: string) => mockBrief(id),
}));
const mockGoogle = jest.fn(async (_id: string): Promise<unknown> => null);
jest.mock('@/lib/google/places', () => ({
  ...jest.requireActual('@/lib/google/places'),
  loadGooglePlace: (id: string) => mockGoogle(id),
}));

const auth: { session: unknown; profile: unknown } = { session: null, profile: null };
jest.mock('@/lib/auth/session', () => ({ useSession: () => auth.session }));
jest.mock('@/lib/auth/profile', () => ({ useProfile: () => ({ profile: auth.profile, reload: () => {} }) }));

const mine: { checkins: MyCheckin[]; points: number } = { checkins: [], points: 0 };
jest.mock('@/lib/checkin/mine', () => ({
  ...jest.requireActual('@/lib/checkin/mine'),
  useMyRecord: (): MyRecord =>
    auth.session ? { mode: 'mine', checkins: mine.checkins, points: mine.points, error: null } : { mode: 'signed-out' },
}));

const social: { gate: string | undefined; rows: Record<string, unknown>[]; connections: unknown[] } = {
  gate: 'ready',
  rows: [],
  connections: [],
};
jest.mock('@/lib/social/api', () => {
  const actual = jest.requireActual('@/lib/social/api');
  return {
    ...actual,
    useSocialGate: () => ({ gate: auth.session ? social.gate : undefined, reload: async () => {} }),
    useSocialData: () => ({ connections: social.connections, reload: async () => {} }),
    loadConnections: () => Promise.resolve(social.connections),
  };
});

const mockCourtFriends: { value: unknown } = { value: null };
jest.mock('@/lib/social/friends', () => {
  const actual = jest.requireActual('@/lib/social/friends');
  return {
    ...actual,
    loadCourtFriends: async () => (mockCourtFriends.value ? actual.parseCourtFriends(mockCourtFriends.value) : actual.EMPTY_COURT_FRIENDS),
  };
});
jest.mock('@/hooks/use-friends-feed', () => {
  const { parseFeed } = jest.requireActual('@/lib/social/friends');
  return {
    useFriendsFeed: (ready: boolean) => ({
      days: ready ? parseFeed(social.rows) : undefined,
      hasMore: false,
      loadingMore: false,
      loadMore: async () => {},
      reload: async () => {},
    }),
  };
});

const checkin = (
  id: string,
  courtId: string,
  courtName: string,
  playedOn: string,
  extra: Partial<MyCheckin> = {},
): MyCheckin => ({
  id,
  courtId,
  courtName,
  surfaces: ['hard'],
  borough: 'Brooklyn',
  playedOn,
  checkedInAt: new Date(`${playedOn}T15:00:00`),
  status: 'verified',
  hidden: false,
  ...extra,
});

beforeEach(() => {
  perm.value = null;
  mockCourtFriends.value = null;
  clearCourtCacheForTests();
  mockServerCourts.value = [uncachedCourt];
  mockServerCourts.fail = false;
  social.gate = 'ready';
  social.rows = [
    {
      username: 'ben',
      played_on: '2026-12-10',
      places: [{ court_id: 'sample-mccarren', name: 'McCarren Park tennis courts' }],
      checkin_ids: ['a1'],
    },
  ];
  social.connections = [{ username: 'cat', kind: 'request', since: '2026-12-13T10:00:00Z' }];
  mine.checkins = [
    checkin('k1', 'sample-mccarren', 'McCarren Park tennis courts', '2026-12-12'),
    checkin('k2', 'sample-mccarren', 'McCarren Park tennis courts', '2026-12-05'),
    checkin('k3', 'sample-central-park-tennis-center', 'Central Park Tennis Center', '2026-11-20', {
      surfaces: ['green_clay', 'hard'],
      borough: 'Manhattan',
    }),
    checkin('k4', 'sample-fort-greene', 'Fort Greene Park tennis courts', '2026-12-13', { status: 'pending' }),
  ];
  mine.points = 95;
  auth.session = { user: { id: 'u1' } };
  auth.profile = { id: 'u1', username: 'salar', memberSince: '2026-12-13T20:00:00Z' };
});

const routes = {
  home: HomeScreen,
  index: MapScreen,
  ranked: RankedScreen,
  social: SocialScreen,
  profile: ProfileScreen,
  'court/[id]': CourtScreen,
  checkin: CheckinScreen,
  checkins: CheckinsScreen,
  'friends/index': ConnectionsScreen,
  'friends/find': FindFriendsScreen,
  'friends/age': AgeScreen,
  'friends/gate': GateScreen,
  'friends/terms': TermsScreen,
  'guides/index': GuidesScreen,
  'guides/[id]': GuideScreen,
  scores: ScoresScreen,
};

async function open(path: string) {
  await renderRouter(routes, { initialUrl: path });
  await act(async () => {});
}

it('tab order: Home first, in place of Check in', () => {
  expect(TAB_ORDER).toEqual(['home', 'index', 'ranked', 'social', 'profile']);
});

it('the app opens on the map', async () => {
  await open('/');
  expect(screen.getByTestId('explore-screen')).toBeTruthy();
});

it('opening the map never shows the location prompt: a primer explains first', async () => {
  jest.mocked(Location.requestForegroundPermissionsAsync).mockClear();
  await open('/');
  expect(screen.getByTestId('map-location-primer')).toHaveTextContent(/only while the app is open/);
  expect(Location.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByTestId('map-use-location'));
  expect(Location.requestForegroundPermissionsAsync).toHaveBeenCalledTimes(1);
  // Denied: the primer goes away and the map stays on New York.
  await act(async () => {});
  expect(screen.queryByTestId('map-location-primer')).toBeNull();
  expect(screen.getByTestId('explore-screen')).toBeTruthy();
});

it('"Not now" on the map primer keeps New York and asks nothing', async () => {
  jest.mocked(Location.requestForegroundPermissionsAsync).mockClear();
  await open('/');
  await fireEvent.press(screen.getByTestId('map-location-not-now'));
  expect(screen.queryByTestId('map-location-primer')).toBeNull();
  expect(Location.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
  expect((await screen.findAllByTestId(/^explore-court-/)).length).toBeGreaterThan(0);
});

it('with location already allowed, the map uses it without a primer or prompt', async () => {
  jest.mocked(Location.requestForegroundPermissionsAsync).mockClear();
  jest.mocked(Location.getForegroundPermissionsAsync).mockResolvedValue({ status: 'granted' } as never);
  jest
    .mocked(Location.getCurrentPositionAsync)
    .mockResolvedValue({ coords: { latitude: 40.7208, longitude: -73.9507 }, timestamp: Date.now() } as never);
  try {
    await open('/');
    expect(screen.getByTestId('explore-screen')).toBeTruthy();
    expect(screen.queryByTestId('map-location-primer')).toBeNull();
    expect(Location.getCurrentPositionAsync).toHaveBeenCalled();
    expect(Location.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
  } finally {
    jest.mocked(Location.getForegroundPermissionsAsync).mockResolvedValue({ status: 'undetermined' } as never);
    jest.mocked(Location.getCurrentPositionAsync).mockReset();
  }
});

it("Ranked shows your list and the players' top courts with counts (Rule 2)", async () => {
  mockRanking.value = ['sample-mccarren'];
  mockTop.value = [
    {
      courtId: 'sample-riverside-96',
      name: 'Riverside Clay',
      surfaces: ['clay'],
      borough: 'Manhattan',
      score: 8.6,
      players: 14,
    },
  ];
  await open('/ranked');
  expect(await screen.findByTestId('ranked-mine')).toHaveTextContent(/1\. McCarren Park tennis courts/);
  expect(await screen.findByText(/8\.6 of 10 from head-to-head picks by 14 players/)).toBeTruthy();
  mockRanking.value = [];
  mockTop.value = [];
});

it('Ranked names and links courts the map never loaded', async () => {
  mockRanking.value = [UNCACHED_ID];
  await open('/ranked');
  expect(await screen.findByText(/1\. Astoria Park tennis courts/)).toBeTruthy();
  await fireEvent.press(screen.getByText(/1\. Astoria Park tennis courts/));
  expect(await screen.findByTestId('court-screen')).toBeTruthy();
  expect(screen.getByText('Astoria Park tennis courts')).toBeTruthy();
  mockRanking.value = [];
});

it('Ranked explains itself when empty', async () => {
  await open('/ranked');
  expect(await screen.findByTestId('ranked-mine-empty')).toBeTruthy();
  expect(await screen.findByTestId('ranked-top-empty')).toHaveTextContent(/10 players/);
  // The page title opens Ranked, so its first section has no chalk line; the next one does.
  expect(screen.queryByTestId('ranked-mine-chalk', { includeHiddenElements: true })).toBeNull();
  expect(screen.getByTestId('ranked-top-chalk', { includeHiddenElements: true })).toBeTruthy();
});

it('the map lists courts with the data credit', async () => {
  await open('/');
  expect((await screen.findAllByTestId(/^explore-court-/)).length).toBeGreaterThan(0);
  expect(screen.getByText(/OpenStreetMap contributors \(ODbL\)/)).toBeTruthy();
});

it('Explore filters and searches the list', async () => {
  const capture = jest.fn();
  setAnalyticsClientForTests({ capture, screen: jest.fn(), getFeatureFlag: () => undefined, onFeatureFlags: () => () => {} } as never);
  await open('/');
  const all = (await screen.findAllByTestId(/^explore-court-/)).length;
  await fireEvent.press(screen.getByTestId('explore-filter-grass'));
  expect(screen.queryAllByTestId(/^explore-court-/)).toHaveLength(0);
  // The server (here the sample catalog) has no grass court anywhere.
  expect(await screen.findByText(/No court in the catalog matches these filters\. Try fewer filters/)).toBeTruthy();
  // Filters that match nothing get no drawing, so it does not pop in and out with each tap.
  expect(screen.queryByTestId('map-list-empty-corner', HIDDEN)).toBeNull();
  await fireEvent.press(screen.getByTestId('explore-filter-grass'));
  expect(screen.queryAllByTestId(/^explore-court-/)).toHaveLength(all);
  await fireEvent.changeText(screen.getByTestId('explore-search'), 'zzzz no such court');
  expect(screen.queryAllByTestId(/^explore-court-/)).toHaveLength(0);
  expect(await screen.findByText(/No courts by that name/)).toBeTruthy();
  // Never while typing, so it does not flicker on each keystroke.
  expect(screen.queryByTestId('map-list-empty-corner', HIDDEN)).toBeNull();
  // Analytics: which filter and which way, and a search that found nothing by its length only.
  const sent = (name: string) => capture.mock.calls.filter((c) => c[0] === name).map((c) => c[1]);
  expect(sent('filter_used')).toEqual([
    { filter: 'grass', on: true, active: 1 },
    { filter: 'grass', on: false, active: 0 },
  ]);
  await waitFor(() => expect(sent('search_no_results')).toEqual([{ query_length: 18 }]));
  expect(JSON.stringify(capture.mock.calls)).not.toMatch(/zzzz|no such court|sample-|40\.\d+/);
  setAnalyticsClientForTests(undefined);
});

describe('winter guides', () => {
  it('Home lists the guides under Play this week, and a guide opens with its intro and courts', async () => {
    const capture = jest.fn();
    setAnalyticsClientForTests({ capture, screen: jest.fn(), getFeatureFlag: () => undefined, onFeatureFlags: () => () => {} } as never);
    try {
      await open('/home');
      const section = await screen.findByTestId('home-guides');
      expect(within(section).getByText('Bubbles open this winter, by borough')).toBeTruthy();
      expect(within(section).getByText('The cheapest indoor hour')).toBeTruthy();
      expect(within(section).getByText('Courts with lights')).toBeTruthy();
      expect(within(section).getByText('Clay in New York')).toBeTruthy();
      // Below Play this week.
      // Queries return nodes in tree order.
      expect(screen.getAllByTestId(/^home-(play|guides)$/).map((n) => n.props.testID)).toEqual(['home-play', 'home-guides']);

      await fireEvent.press(within(section).getByTestId('guide-link-clay'));
      expect(await screen.findByTestId('guide-intro')).toHaveTextContent(/Red and green clay/);
      // The sample catalog's clay court, with its open line, linking to its court page.
      const row = await screen.findByTestId('guide-court-sample-central-park-tennis-center');
      expect(within(row).getByText(/Open today|Closed for the season/)).toBeTruthy();
      expect(capture).toHaveBeenCalledWith('guide_opened', { guide: 'clay' });
      await fireEvent.press(row);
      expect(await screen.findByTestId('court-screen')).toBeTruthy();
    } finally {
      setAnalyticsClientForTests(undefined);
    }
  });

  it('the map list links to the guides, and each says what the catalog holds', async () => {
    await open('/');
    await fireEvent.press(await screen.findByTestId('map-list-guides'));
    expect(await screen.findByTestId('guides-screen')).toBeTruthy();
    expect(await screen.findByText(/Every red and green clay court|places? open now|closed until the season opens/)).toBeTruthy();
    for (const id of ['bubbles', 'cheapest-indoor', 'lights', 'clay']) expect(screen.getByTestId(`guide-link-${id}`)).toBeTruthy();
  });

  it('an unknown guide says so', async () => {
    await open('/guides/nope');
    expect(await screen.findByTestId('guide-unknown')).toBeTruthy();
  });
});

it('Home "See all on the map" opens the courts list with Open today on, again after it is switched off', async () => {
  await open('/home');
  await fireEvent.press(await screen.findByTestId('home-see-all'));
  expect(await screen.findByTestId('explore-filter-open')).toHaveProp('accessibilityState', { selected: true });
  expect(screen.getByTestId('explore-filter-indoor')).toHaveProp('accessibilityState', { selected: false });
  await fireEvent.press(screen.getByTestId('explore-filter-open'));
  expect(screen.getByTestId('explore-filter-open')).toHaveProp('accessibilityState', { selected: false });
  await act(async () => router.navigate('/home'));
  await fireEvent.press(await screen.findByTestId('home-see-all'));
  expect(await screen.findByTestId('explore-filter-open')).toHaveProp('accessibilityState', { selected: true });
});

it('Explore filters cover 10 km and name the nearest match when nothing is near', async () => {
  await open('/');
  await screen.findAllByTestId(/^explore-court-/);
  // From Central Park the only indoor sample court (BJK, Flushing) is past 10 km: the list
  // says so and still shows it, instead of going blank.
  await fireEvent.press(screen.getByTestId('explore-filter-indoor'));
  expect(await screen.findByTestId('map-list-nothing-near')).toHaveTextContent(
    /^Nothing that matches within (6\.2 mi|10\.0 km)\. Nearest: USTA Billie Jean King National Tennis Center, [\d.]+ (mi|km)$/,
  );
  expect(screen.getByTestId('explore-court-sample-usta-bjk')).toBeTruthy();
  // Clay is within 10 km: matching courts, no "nothing near" line.
  await fireEvent.press(screen.getByTestId('explore-filter-indoor'));
  await fireEvent.press(screen.getByTestId('explore-filter-clay'));
  // McCarren (hard, 7 km away) is past what the map loaded first; Central Park's green clay counts as clay.
  expect(await screen.findByTestId('explore-court-sample-central-park-tennis-center')).toBeTruthy();
  expect(screen.getByTestId('explore-court-sample-riverside-96')).toBeTruthy();
  expect(screen.queryByTestId('map-list-nothing-near')).toBeNull();
  expect(screen.queryByTestId('explore-court-sample-mccarren')).toBeNull();
});

it('Explore rows say whether the court is open and where the data came from', async () => {
  await open('/');
  const detail = await screen.findByTestId('explore-court-sample-riverside-96-detail');
  expect(detail).toHaveTextContent(/^(Open today|Closed for the season|Opening hours not confirmed|Closed)/);
  expect(screen.getByTestId('explore-court-sample-riverside-96-note')).toHaveTextContent(/Example court/);
});

it('Explore search finds a court in the catalog and opens it', async () => {
  await open('/');
  await screen.findAllByTestId(/^explore-court-/);
  await fireEvent.changeText(screen.getByTestId('explore-search'), 'mccarren');
  await fireEvent.press(await screen.findByTestId('explore-court-sample-mccarren'));
  expect(await screen.findByTestId('court-screen')).toBeTruthy();
  expect(screen.getByText('McCarren Park tennis courts')).toBeTruthy();
});

it('Explore rows open the court page', async () => {
  await open('/');
  await fireEvent.press(await screen.findByTestId('explore-court-sample-riverside-96'));
  expect(await screen.findByTestId('court-screen')).toBeTruthy();
  expect(screen.getByTestId('court-access-headline')).toHaveTextContent(/Permit needed/);
});

it('a court page offers a check-in and promises counts with ratings, never facts', async () => {
  await open('/court/sample-mccarren');
  expect(screen.getByText('McCarren Park tennis courts')).toBeTruthy();
  expect(screen.getByTestId('court-checkin')).toBeTruthy();
  expect(screen.getByTestId('court-ratings')).toHaveTextContent(/how\s+many players rated it and when/);
});

it('a court page sets the court count and surface large', async () => {
  await open('/court/sample-mccarren');
  expect(screen.getByTestId('court-facts')).toHaveTextContent(/7\s*courts\s*Hard/);
});

it('a court page says who can play, who runs it, what it costs and where the prices came from', async () => {
  const { toCourtAccess } = jest.requireActual('@/lib/courts/access');
  mockAccess.mockResolvedValueOnce(
    toCourtAccess({
      operator: 'NYC Parks',
      access_note: 'Each player needs a Parks permit from early April to the Sunday before Thanksgiving.',
      access_checked_on: '2026-12-15',
      court_prices: [
        {
          position: 0, kind: 'permit', label: 'Season permit, adults 18 to 61', amount_cents: 10000, max_cents: null, unit: 'season',
          note: '$90 with IDNYC', url: 'https://www.nycgovparks.org/permits/tennis-permits/apply',
          source_url: 'https://www.nycgovparks.org/rules/section-2-09', checked_on: '2026-12-15',
        },
      ],
    }),
  );
  await open('/court/sample-mccarren');
  expect(await screen.findByTestId('court-prices')).toHaveTextContent(/Season permit, adults 18 to 61\s*\$100\s*a season/);
  expect(screen.getByTestId('court-access-headline')).toHaveTextContent('NYC Parks permit needed in season');
  expect(screen.getByTestId('court-operator')).toHaveTextContent('Run by NYC Parks');
  expect(screen.getByTestId('court-access-note')).toHaveTextContent(/Each player needs a Parks permit/);
  expect(screen.getByTestId('court-link-Buy a permit')).toBeTruthy();
  expect(screen.getByTestId('court-prices-source')).toHaveTextContent(
    'Prices from nycgovparks.org, checked December 15, 2026. Confirm with the venue before you go.',
  );
  // The prices sit in one framed panel with their source at its foot, and each section opens with a chalk line.
  expect(within(screen.getByTestId('court-prices')).getByTestId('court-prices-source')).toBeTruthy();
  expect(screen.getByLabelText('Season permit, adults 18 to 61: $100 a season. $90 with IDNYC')).toBeTruthy();
  for (const id of ['court-access', 'court-ratings']) {
    expect(screen.getByTestId(`${id}-chalk`, { includeHiddenElements: true })).toBeTruthy();
  }
  expect(mockAccess).toHaveBeenCalledWith('sample-mccarren');
});

it('a court page without published prices says to ask the venue, never invents one', async () => {
  await open('/court/sample-mccarren');
  expect(await screen.findByTestId('court-prices-none')).toHaveTextContent('No published prices yet. Ask the venue.');
  expect(screen.queryByTestId('court-prices')).toBeNull();
  expect(screen.getByTestId('court-access-headline')).toHaveTextContent('Permit needed');
});

it("a court page shows players' meters with counts, and hides thin ones (Rule 2)", async () => {
  mockSummary.value = {
    score: 8.4,
    scorePlayers: 312,
    lastRatedAt: new Date(Date.now() - 2 * 86400000).toISOString(),
    yourRank: 2,
    ratings: 204,
    meters: [
      { id: 'surface', label: 'Surface', mean: 4.3, n: 198 },
      { id: 'value', label: 'Value', mean: 5, n: 2 },
    ],
    wait: { top: 'walked_on', count: 120, n: 180 },
    leadTime: { top: '1_2_days', count: 3, n: 4 },
    surfaces: [
      { surface: 'clay', mean: 3.8, n: 4 },
      { surface: 'hard', mean: 3.1, n: 6 },
    ],
    live: { free: 4, total: 26, reports: 9, minutes: 30 },
    typical: null,
  };
  await open('/court/sample-mccarren');
  // Paid courts: typical lead time from 3 answers; multi-surface venues: surface per surface played.
  expect(screen.getByTestId('court-lead-time')).toHaveTextContent(/Typical lead time: 1 to 2 days ahead, say 3 of 4 players/);
  expect(screen.getByLabelText('Red clay surface 3.8 of 5 from 4 players')).toBeTruthy();
  expect(screen.getByLabelText('Hard surface 3.1 of 5 from 6 players')).toBeTruthy();
  expect(screen.getByText('8.4')).toBeTruthy();
  expect(screen.getByLabelText('Surface 4.3 of 5 from 198 players')).toBeTruthy();
  expect(screen.queryByText('Value')).toBeNull();
  expect(screen.getByTestId('court-wait')).toHaveTextContent(/walked on, say 120 of 180 players/);
  expect(screen.getByTestId('court-ratings-count')).toHaveTextContent(
    '204 ratings in the last year, latest 2 days ago',
  );
  expect(screen.getByTestId('court-busy')).toHaveTextContent(/About 4 of 26 courts free/);
  // Condition meters lead; the overall number follows, labelled as players' preference, with the explainer.
  expect(screen.getByTestId('court-ratings')).toHaveTextContent(
    /Surface.*204 ratings in the last year.*Players' preference.*8\.4 of 10 from head-to-head picks by 312 players.*How scores work/,
  );
  expect(screen.getByTestId('ratings-report')).toBeTruthy();
  await fireEvent.press(screen.getByTestId('court-scores-help'));
  expect(await screen.findByTestId('scores-screen')).toHaveTextContent(/preference, not an inspection/);
  mockSummary.value = null;
});

it('a new court shows its Google Maps rating and photos under players, with attribution', async () => {
  mockGoogle.mockClear();
  mockGoogle.mockResolvedValueOnce({
    name: 'McCarren Park Tennis Courts',
    rating: 4.3,
    ratingCount: 212,
    mapsUri: 'https://maps.google.com/?cid=1',
    photos: [{ uri: 'https://lh3.googleusercontent.com/p1', width: 1200, height: 800, authors: [{ name: 'Ana', uri: null }], mapsUri: null }],
  });
  await open('/court/sample-mccarren');
  expect(await screen.findByTestId('google-place')).toBeTruthy();
  expect(screen.getByTestId('google-attribution')).toHaveTextContent('Google Maps');
  expect(screen.getByTestId('google-rating')).toHaveTextContent('4.3 out of 5 from 212 reviews');
  expect(screen.getByText('Ana')).toBeTruthy();
  expect(mockGoogle).toHaveBeenCalledWith('sample-mccarren');
});

it('a court players have rated well enough skips the live Google call and keeps a plain link', async () => {
  mockGoogle.mockClear();
  mockSummary.value = { ...jest.requireActual('@/lib/courts/summary').EMPTY_SUMMARY, ratings: 40, scorePlayers: 25 };
  await open('/court/sample-mccarren');
  expect(screen.getByText('Look it up on Google Maps')).toBeTruthy();
  expect(screen.queryByTestId('google-place')).toBeNull();
  expect(mockGoogle).not.toHaveBeenCalled();
  mockSummary.value = null;
});

it("a court page puts the word on the court under players' ratings and above Google Maps", async () => {
  const { parseBrief } = jest.requireActual('@/lib/courts/brief');
  mockBrief.mockResolvedValueOnce(
    parseBrief({
      id: 'b1',
      court_id: 'sample-mccarren',
      researched_on: '2026-12-15',
      state: 'published',
      summary: 'Players on Reddit say the nets were replaced this fall.',
      sources: [{ url: 'https://www.reddit.com/r/nyctennis/abc', title: 'Nets', site: 'Reddit', kind: 'forum' }],
      paume_ratings: 3,
      paume_checkins_90d: 9,
    }),
  );
  await open('/court/sample-mccarren');
  expect(await screen.findByTestId('court-brief-summary')).toHaveTextContent(/Players on Reddit say/);
  expect(screen.getByTestId('court-brief-credit')).toHaveTextContent(/^Summarized by AI from 1 source, researched Dec 15\. May be wrong or out of date\./);
  expect(mockBrief).toHaveBeenCalledWith('sample-mccarren');
  const tree = JSON.stringify(screen.toJSON());
  const at = (id: string) => tree.indexOf(`"testID":"${id}"`);
  expect(at('court-ratings')).toBeGreaterThan(-1);
  expect(at('court-brief')).toBeGreaterThan(at('court-ratings'));
  expect(at('court-google')).toBeGreaterThan(at('court-brief'));
});

it('a court page without a brief shows no word on the court', async () => {
  await open('/court/sample-mccarren');
  expect(screen.queryByTestId('court-brief')).toBeNull();
  expect(screen.queryByText('Word on the court')).toBeNull();
});

it('a court page tells analytics the kind of court, never which one', async () => {
  const capture = jest.fn();
  setAnalyticsClientForTests({ capture, screen: jest.fn(), getFeatureFlag: () => undefined, onFeatureFlags: () => () => {} } as never);
  try {
    await open('/court/sample-mccarren');
    expect(capture).toHaveBeenCalledWith('court_opened', { surface: 'hard', access: 'permit', indoor: false });
    expect(JSON.stringify(capture.mock.calls)).not.toMatch(/sample-mccarren|McCarren|40\.\d+/);
  } finally {
    setAnalyticsClientForTests(undefined);
  }
});

it('a court outside the public catalog is refused', async () => {
  await open('/court/does-not-exist');
  expect(await screen.findByText(/not in the public catalog/)).toBeTruthy();
});

it('a court page opens a court the map never loaded: spinner, then the page', async () => {
  let release: () => void = () => {};
  const gate = new Promise<void>((r) => (release = r));
  const courts = mockServerCourts.value;
  mockServerCourts.value = [];
  // Hold the server answer so the spinner shows first.
  jest.spyOn(jest.requireMock('@/lib/courts/repository'), 'getCourtsByIds').mockImplementationOnce(async () => {
    await gate;
    return courts;
  });
  await open(`/court/${UNCACHED_ID}`);
  expect(screen.getByTestId('court-loading')).toBeTruthy();
  expect(screen.queryByText(/not in the public catalog/)).toBeNull();
  await act(async () => release());
  expect(await screen.findByTestId('court-screen')).toBeTruthy();
  expect(screen.getByText('Astoria Park tennis courts')).toBeTruthy();
  expect(screen.getByTestId('court-checkin')).toBeTruthy();
});

it('a court page says it could not load, not that the court is private, when offline', async () => {
  mockServerCourts.fail = true;
  await open(`/court/${UNCACHED_ID}`);
  expect(await screen.findByText(/Could not load this court/)).toBeTruthy();
  expect(screen.queryByText(/not in the public catalog/)).toBeNull();
});

it('a court page that failed to load offers Try again, and then shows the court', async () => {
  mockServerCourts.fail = true;
  await open(`/court/${UNCACHED_ID}`);
  expect(await screen.findByText(/Could not load this court/)).toBeTruthy();
  mockServerCourts.fail = false;
  await fireEvent.press(screen.getByTestId('court-retry'));
  expect(await screen.findByTestId('court-screen')).toBeTruthy();
  expect(screen.getByText('Astoria Park tennis courts')).toBeTruthy();
});

it('Home explains location first and offers the check-in, no photo needed', async () => {
  jest.mocked(Location.requestForegroundPermissionsAsync).mockClear();
  await open('/home');
  expect(await screen.findByTestId('home-use-location')).toBeTruthy();
  expect(Location.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
  expect(screen.getByTestId('home-open-checkin')).toHaveTextContent('Check in');
  expect(screen.getByText(/No photo needed/)).toBeTruthy();
});

it('a link to /checkin still opens the check-in flow now that the tab is gone', async () => {
  perm.value = { granted: true, canAskAgain: true, ios: { accuracy: 'full' } };
  await open('/checkin');
  expect(screen.getByTestId('checkin-ready')).toBeTruthy();
  expect(screen.queryByTestId('home-screen')).toBeNull();
});

it('the check-in flow asks for location with a reason before anything else', async () => {
  perm.value = { granted: false, canAskAgain: true, ios: { accuracy: 'none' } };
  await open('/checkin');
  expect(screen.getByTestId('checkin-primer-continue')).toHaveTextContent('Continue');
  expect(screen.getByText(/Your exact location is deleted after 30 days; the check-in \(court, date and time\) stays in your record\./)).toBeTruthy();
  // App Store 5.1.1(iv): no "Not now" before the OS prompt; the corner close is the way out.
  expect(screen.queryByText('Not now')).toBeNull();
  expect(screen.queryByText('Allow location')).toBeNull();
  expect(screen.getByRole('button', { name: 'Close' })).toBeTruthy();
});

it('the check-in flow refuses approximate location and points to Settings', async () => {
  perm.value = { granted: true, canAskAgain: true, ios: { accuracy: 'reduced' } };
  await open('/checkin');
  expect(screen.getByText('Precise location')).toBeTruthy();
  expect(screen.getByText('Open Settings to allow')).toBeTruthy();
});

it('with precise location, the check-in flow shows one button', async () => {
  perm.value = { granted: true, canAskAgain: true, ios: { accuracy: 'full' } };
  await open('/checkin');
  expect(screen.getByTestId('checkin-ready')).toBeTruthy();
  expect(screen.getByTestId('checkin-submit')).toHaveTextContent('I played here');
});

it('the court page shows friends who played here, never a ranking count, nothing when empty', async () => {
  await open('/court/sample-mccarren');
  expect(screen.queryByTestId('court-friends')).toBeNull();
  mockCourtFriends.value = {
    played: [{ username: 'ben', last_played_on: '2026-12-10', days: 2 }],
    more: 3,
    ranked_top10: 4,
  };
  await open('/court/sample-mccarren');
  expect(await screen.findByTestId('court-friend-ben')).toHaveTextContent(/Dec 10, 2 days here/);
  expect(screen.getByTestId('court-friends-more')).toHaveTextContent('and 3 more');
  expect(screen.queryByText(/top 10/)).toBeNull();
});

it('Social shows friends by court and day, never a time, with report and block', async () => {
  await open('/social');
  expect(screen.getByText(/Only people you approve/)).toBeTruthy();
  expect(screen.getByTestId('feed-ben-2026-12-10-line')).toHaveTextContent('ben played McCarren Park tennis courts, Dec 10');
  expect(screen.queryByText(/\d{1,2}:\d{2}/)).toBeNull();
  expect(screen.getByLabelText('Report or block ben')).toBeTruthy();
  expect(screen.getByTestId('social-connections')).toHaveTextContent(/1 waiting/);
});

it('Social is closed to under-18s with an explainer and no feed', async () => {
  social.gate = 'under_18';
  await open('/social');
  expect(screen.getByTestId('social-under-18')).toHaveTextContent(/18 and over/);
  expect(screen.queryByTestId('social-feed')).toBeNull();
});

it('Social tells a suspended account what still works and how to ask for review', async () => {
  social.gate = 'suspended';
  await open('/social');
  expect(screen.getByTestId('social-suspended')).toHaveTextContent(/paused on your account/);
  expect(screen.getByTestId('social-suspended')).toHaveTextContent(/hello@playpaume.com/);
  expect(screen.queryByTestId('social-feed')).toBeNull();
});

it('Social opens before the age and terms step; the first invite or follow opens one gate', async () => {
  for (const gate of ['needs_age', 'needs_terms']) {
    social.gate = gate;
    await open('/social');
    expect(screen.getByTestId('social-first-step')).toHaveTextContent(/18 and over/);
    // No feed, no requests: nothing social loads before the gate.
    expect(screen.queryByTestId('social-feed')).toBeNull();
    expect(screen.queryByTestId('social-connections')).toBeNull();
    await fireEvent.press(screen.getByTestId('social-invite'));
    expect(screen).toHavePathname('/friends/gate');
    expect(screen).toHaveSearchParams({ next: 'invite' });
  }
});

it('the one gate asks the birth year and shows the terms together, never a plain yes', async () => {
  social.gate = 'needs_age';
  await open('/friends/gate');
  expect(screen.getByTestId('gate-age')).toBeTruthy();
  expect(screen.getByTestId('age-year')).toBeTruthy();
  expect(screen.getByTestId('gate-terms')).toBeTruthy();
  expect(screen.getByText(/Never use Paume to follow, track or find someone/)).toBeTruthy();
  expect(screen.getByText(/no checking in at private or closed courts/)).toBeTruthy();
  expect(screen.getByText(/Add only photos you took, of the court or of you there/)).toBeTruthy();
  expect(screen.getByTestId('gate-continue')).toHaveTextContent('Agree and continue');
  expect(screen.queryByText(/I am 18 or older/)).toBeNull();
  expect(screen.getByText(/never the year/)).toBeTruthy();
});

it('with the age saved, the gate shows the terms alone; the old routes open the same screen', async () => {
  social.gate = 'needs_terms';
  await open('/friends/terms');
  expect(screen.getByTestId('gate-screen')).toBeTruthy();
  expect(screen.queryByTestId('gate-age')).toBeNull();
  expect(screen.getByTestId('gate-continue')).toHaveTextContent('I agree');
  social.gate = 'needs_age';
  await open('/friends/age');
  expect(screen.getByTestId('gate-age')).toBeTruthy();
});

it('follow requests can be approved, and every row can be reported or blocked', async () => {
  await open('/friends');
  expect(await screen.findByTestId('approve-cat')).toBeTruthy();
  expect(screen.getByLabelText('Report or block cat')).toBeTruthy();
});

it('find friends is exact username only', async () => {
  await open('/friends/find');
  expect(screen.getByTestId('find-input')).toBeTruthy();
  expect(screen.getByText(/no suggestions or people search/)).toBeTruthy();
});

it('Profile shows the username, lusi hic since, counts from verified check-ins, and points', async () => {
  await open('/profile');
  expect(screen.getByTestId('profile-header')).toHaveTextContent(/salar/);
  expect(screen.getByTestId('profile-header')).toHaveTextContent(/lusi hic since December 2026/);
  // Glossed where a new player first sees it.
  expect(screen.getByTestId('profile-header')).toHaveTextContent(/Latin for .played here./);
  expect(screen.getByTestId('profile-stats')).toHaveTextContent(/3 check-ins, 95 points/);
});

it('Profile Stadium counts courts, boroughs, and surfaces from verified check-ins', async () => {
  await open('/profile');
  expect(screen.getByTestId('profile-stadium')).toHaveTextContent(/2 courts in 2 boroughs/);
  expect(screen.getByTestId('profile-stadium')).toHaveTextContent(/Hard, Clay\. Grass and carpet still to play\./);
  expect(screen.getByTestId('profile-courts')).toHaveTextContent(/McCarren Park tennis courts/);
  expect(screen.getByTestId('profile-courts')).toHaveTextContent(/2 times/);
  // Pending check-ins stay out of Stadium.
  expect(screen.getByTestId('profile-courts')).not.toHaveTextContent(/Fort Greene/);
});

it('Stadium draws surfaces played and not yet, and shows your ranked list', async () => {
  mockRanking.value = ['sample-riverside-96', 'sample-mccarren'];
  await open('/profile');
  expect(screen.getByTestId('profile-header')).toHaveTextContent(/salar's Stadium/);
  expect(screen.getByTestId('profile-figures')).toHaveTextContent(/2courts/);
  expect(screen.getByLabelText('Hard: 2 courts')).toBeTruthy();
  expect(screen.getByLabelText('Carpet: not yet')).toBeTruthy();
  expect(await screen.findByTestId('profile-ranking')).toHaveTextContent(/1Riverside/);
  // Rank later: verified and not on the list (McCarren is ranked; Fort Greene is still pending).
  expect(await screen.findByTestId('profile-rank-later')).toHaveTextContent(/Central Park Tennis Center/);
  expect(screen.queryByTestId('rank-later-sample-mccarren')).toBeNull();
  expect(screen.queryByTestId('rank-later-sample-fort-greene')).toBeNull();
  mockRanking.value = [];
});

it("Stadium's top courts name and open courts the map never loaded", async () => {
  mockRanking.value = [UNCACHED_ID];
  await open('/profile');
  expect(await screen.findByTestId('profile-ranking')).toHaveTextContent(/1Astoria Park tennis courts/);
  await fireEvent.press(screen.getByTestId(`profile-ranking-${UNCACHED_ID}`));
  expect(await screen.findByTestId('court-screen')).toBeTruthy();
  mockRanking.value = [];
});

it('the check-in list labels pending check-ins and offers hide from friends', async () => {
  await open('/checkins');
  expect(screen.getByText(/Waiting to confirm/)).toBeTruthy();
  expect(screen.getByTestId('checkin-hide-k1')).toHaveTextContent('Hide from friends');
});

it('signed out, Stadium and Friends offer sign-in and show no feed', async () => {
  auth.session = null;
  auth.profile = null;
  await open('/profile');
  expect(screen.getByTestId('profile-sign-in')).toBeTruthy();
  await open('/social');
  expect(screen.getByTestId('social-sign-in')).toBeTruthy();
  expect(screen.queryByTestId('social-feed')).toBeNull();
});

it('signed out, Stadium shows none of the last account: no top courts, figures, or courts (Rule 1)', async () => {
  // The last account's list is still on hand (a mounted tab, a slow clear); signed out it never shows.
  mockRanking.value = ['sample-riverside-96', 'sample-mccarren'];
  auth.session = null;
  auth.profile = null;
  await open('/profile');
  expect(screen.getByTestId('profile-signed-out')).toBeTruthy();
  expect(screen.queryByTestId('profile-ranking')).toBeNull();
  expect(screen.queryByTestId('profile-figures')).toBeNull();
  expect(screen.queryByTestId('profile-stats')).toBeNull();
  expect(screen.queryByTestId('profile-courts')).toBeNull();
  expect(screen.queryByTestId('profile-stadium')).toBeNull();
  mockRanking.value = [];
});

it('a session with a stale profile still counts as signed out on Stadium', async () => {
  mockRanking.value = ['sample-mccarren'];
  auth.session = null;
  await open('/profile');
  expect(screen.queryByTestId('profile-header')).toBeNull();
  expect(screen.queryByTestId('profile-ranking')).toBeNull();
  mockRanking.value = [];
});

it('Stadium title opens username setup when there is no username yet', async () => {
  auth.profile = { id: 'u1', username: null, memberSince: '2026-12-13T20:00:00Z' };
  await open('/profile');
  expect(screen.getByTestId('profile-choose-username')).toHaveTextContent('Choose a username');
});

it('signed in with no check-ins, Stadium shows its empty state', async () => {
  mine.checkins = [];
  mine.points = 0;
  await open('/profile');
  expect(screen.getByTestId('profile-empty')).toBeTruthy();
  expect(screen.queryByTestId('profile-stadium')).toBeNull();
});

describe('tennis kit drawings sit in empty, waiting and finished moments, one per view', () => {
  it('Ranked shows the ball hopper while scores wait for 10 players, only once you have a list', async () => {
    mockRanking.value = ['sample-mccarren'];
    await open('/ranked');
    expect(await screen.findByTestId('ranked-top-hopper', HIDDEN)).toBeTruthy();
    mockRanking.value = [];
    await open('/ranked');
    expect(await screen.findByTestId('ranked-mine-empty')).toBeTruthy();
    expect(screen.queryByTestId('ranked-top-hopper', HIDDEN)).toBeNull();
  });

  it('Ranked has no hopper once players have scored courts', async () => {
    mockRanking.value = ['sample-mccarren'];
    mockTop.value = [
      { courtId: 'sample-riverside-96', name: 'Riverside Clay', surfaces: ['clay'], borough: null, score: 8, players: 11 },
    ];
    await open('/ranked');
    expect(await screen.findByText(/8\.0 of 10 from head-to-head picks by 11 players/)).toBeTruthy();
    expect(screen.queryByTestId('ranked-top-hopper', HIDDEN)).toBeNull();
    mockRanking.value = [];
    mockTop.value = [];
  });

  it('the check-in flow draws a racket when ready and the court with a player on the location primer', async () => {
    perm.value = { granted: true, canAskAgain: true, ios: { accuracy: 'full' } };
    await open('/checkin');
    expect(screen.getByTestId('checkin-ready-racket', HIDDEN)).toBeTruthy();
    expect(screen.queryByTestId('checkin-primer-court', HIDDEN)).toBeNull();
    perm.value = { granted: false, canAskAgain: true, ios: { accuracy: 'none' } };
    await open('/checkin');
    expect(screen.getByTestId('checkin-primer-court', HIDDEN)).toBeTruthy();
    expect(screen.queryByTestId('checkin-ready-racket', HIDDEN)).toBeNull();
    perm.value = { granted: true, canAskAgain: true, ios: { accuracy: 'reduced' } };
    await open('/checkin');
    expect(screen.getByTestId('checkin-primer-court', HIDDEN)).toBeTruthy();
  });

  it('the Friends gates show the net; denials and the feed do not get a new drawing', async () => {
    social.gate = 'needs_username';
    await open('/social');
    expect(screen.getByTestId('social-needs-username-net', HIDDEN)).toBeTruthy();
    social.gate = 'under_18';
    await open('/social');
    expect(screen.getByTestId('social-under-18')).toBeTruthy();
    expect(screen.queryAllByTestId(/-net$/, HIDDEN)).toHaveLength(0);
    social.gate = 'ready';
    await open('/social');
    expect(screen.queryByTestId(/social-needs-.*-net/, HIDDEN)).toBeNull();
  });

  it('a court outside the public catalog gets a court corner; the load error stays plain', async () => {
    await open('/court/does-not-exist');
    expect(await screen.findByTestId('court-missing-corner', HIDDEN)).toBeTruthy();
    mockServerCourts.fail = true;
    await open(`/court/${UNCACHED_ID}`);
    expect(await screen.findByText(/Could not load this court/)).toBeTruthy();
    expect(screen.queryByTestId('court-missing-corner', HIDDEN)).toBeNull();
  });

  it('a court page with a court has no court corner', async () => {
    await open(`/court/${UNCACHED_ID}`);
    expect(await screen.findByTestId('court-screen')).toBeTruthy();
    expect(screen.queryByTestId('court-missing-corner', HIDDEN)).toBeNull();
  });

  it('an empty check-in list shows the ball can; a list with check-ins does not', async () => {
    await open('/checkins');
    expect(screen.queryByTestId('checkins-empty-can', HIDDEN)).toBeNull();
    mine.checkins = [];
    await open('/checkins');
    expect(screen.getByTestId('checkins-empty')).toHaveTextContent('No check-ins yet.');
    expect(screen.getByTestId('checkins-empty-can', HIDDEN)).toBeTruthy();
  });
});

describe('Stadium NYC goals and Next up', () => {
  it('shows goals quietly from verified check-ins: counts, a tick when done, no points', async () => {
    mine.checkins = [
      ...mine.checkins,
      checkin('k5', 'sample-club', 'A members club', '2026-12-14', {
        access: 'members',
        borough: 'Queens',
      }),
    ];
    await open('/profile');
    const goals = screen.getByTestId('profile-goals');
    expect(goals).toHaveTextContent(/NYC goals/);
    expect(goals).toHaveTextContent(/Only you see these, and they earn no points/);
    // Brooklyn, Manhattan and Queens: the pending Fort Greene check-in adds nothing.
    expect(screen.getByTestId('goal-boroughs-progress')).toHaveTextContent('3 of 5');
    expect(screen.getByLabelText(/^All five boroughs: 3 of 5\. The Bronx and Staten Island to go$/)).toBeTruthy();
    expect(screen.getByTestId('goal-venues-progress')).toHaveTextContent('3 of 10');
    expect(screen.getByTestId('goal-club-progress')).toHaveTextContent('Done');
    expect(screen.getByTestId('goal-club-tick', HIDDEN)).toBeTruthy();
    expect(screen.queryByTestId('goal-night-tick', HIDDEN)).toBeNull();
    expect(screen.getByTestId('goal-night-progress')).toHaveTextContent('Not yet');
    // A goal is never a badge wall or a public figure: no Next up once you have played.
    expect(screen.queryByTestId('profile-next-up')).toBeNull();
  });

  it('a brand new player gets Next up: a court open this week and how check-in works', async () => {
    mine.checkins = [];
    mine.points = 0;
    const repo = jest.requireMock('@/lib/courts/repository') as typeof import('@/lib/courts/repository');
    const nearby = jest.spyOn(repo, 'getNearbyCourts').mockResolvedValue({
      source: 'supabase',
      courts: [
        {
          ...uncachedCourt,
          id: 'resting',
          name: 'Resting Parks courts',
          inSeason: false,
          distanceM: 300,
        },
        {
          ...uncachedCourt,
          id: 'bubble',
          name: 'Indoor venue',
          indoor: true,
          access: 'pay_and_play',
          distanceM: 900,
        },
      ],
    } as never);
    await open('/profile');
    expect(screen.getByTestId('profile-empty')).toBeTruthy();
    expect(screen.getByTestId('profile-next-up')).toBeTruthy();
    expect(screen.getByTestId('profile-next-up-how')).toHaveTextContent(/tap Check in.*No photo needed/);
    const court = await screen.findByTestId('profile-next-up-court');
    // Location was never allowed here: the suggestion says where it is measured from, and Stadium never prompts.
    expect(court).toHaveTextContent(/Near Central Park/);
    expect(jest.mocked(Location.requestForegroundPermissionsAsync)).not.toHaveBeenCalled();
    expect(court).toHaveTextContent(/Indoor venue/);
    // Every goal starts at zero.
    expect(screen.getByTestId('goal-boroughs-progress')).toHaveTextContent('0 of 5');
    nearby.mockRestore();
  });

  it('with nothing open near, Next up still offers the map', async () => {
    mine.checkins = [];
    const repo = jest.requireMock('@/lib/courts/repository') as typeof import('@/lib/courts/repository');
    const nearby = jest.spyOn(repo, 'getNearbyCourts').mockResolvedValue({
      source: 'supabase',
      courts: [{ ...uncachedCourt, id: 'resting', inSeason: false, distanceM: 300 }],
    } as never);
    await open('/profile');
    expect(await screen.findByTestId('profile-next-up-map')).toHaveTextContent('See courts on the map');
    nearby.mockRestore();
  });

  it('signed out, no goals and no Next up', async () => {
    auth.session = null;
    auth.profile = null;
    await open('/profile');
    expect(screen.queryByTestId('profile-goals')).toBeNull();
    expect(screen.queryByTestId('profile-next-up')).toBeNull();
  });
});
