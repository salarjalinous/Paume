import { act, fireEvent, screen, within } from '@testing-library/react-native';
import { useLocalSearchParams } from 'expo-router';
import { renderRouter } from 'expo-router/testing-library';
import { createElement } from 'react';
import { Text } from 'react-native';

import HomeScreen from '@/app/(tabs)/home';
import { setAnalyticsClientForTests } from '@/lib/analytics';
import type { MyCheckin, MyRecord } from '@/lib/checkin/mine';
import { clearCourtCacheForTests } from '@/lib/courts/cache';
import { clearCourtHoursForTests } from '@/lib/courts/hours-api';
import type { NearbyCourtRow } from '@/lib/courts/repository';
import type { AreaWeather } from '@/lib/home/briefs';
import { newYorkDowHour } from '@/lib/home/courts';
import type { ActivityRow } from '@/lib/social/api';
import { formatRecency } from '@/lib/time/recency';

/** Drawings are hidden from screen readers, so queries for them include hidden elements. */
const HIDDEN = { includeHiddenElements: true };

// The player stands near Union Square. Their exact position must never leave the phone.
const HERE = { latitude: 40.735912, longitude: -73.991134 };

jest.mock('expo-location', () => ({
  getForegroundPermissionsAsync: jest.fn(),
  requestForegroundPermissionsAsync: jest.fn().mockResolvedValue({ status: 'denied' }),
  getCurrentPositionAsync: jest.fn(),
  Accuracy: { Balanced: 3 },
}));
jest.mock('@/components/checkin/stamp', () => {
  const { createElement: h } = jest.requireActual('react');
  const { Text: T } = jest.requireActual('react-native');
  return {
    LusiHicStamp: (p: { username: string | null; isoDate: string; court: string }) =>
      h(T, { testID: 'lusi-hic-stamp' }, `${p.username} lusi hic, ${p.isoDate}, ${p.court}`),
  };
});

// A stand-in Supabase client that answers like the server and records every request.
type Call = { kind: 'rpc' | 'from'; name: string; args: unknown };
const mockDb = {
  calls: [] as Call[],
  courts: [] as NearbyCourtRow[],
  summaries: {} as Record<string, unknown>,
  busyness: {} as Record<string, unknown>,
  weather: null as AreaWeather | null,
  friends: [] as ActivityRow[],
  prices: {} as Record<string, Record<string, unknown>[]>,
  hits: [] as Record<string, unknown>[],
  saved: [] as Record<string, unknown>[],
};
/** courts.hours by court id, as the hours read (lib/courts/hours-api.ts) gets them. */
const mockHours: Record<string, unknown> = {};
jest.mock('@/lib/supabase', () => {
  const client = {
    rpc: async (name: string, args: Record<string, unknown>) => {
      mockDb.calls.push({ kind: 'rpc', name, args });
      const id = args?.p_court_id as string;
      if (name === 'nearby_courts') return { data: mockDb.courts, error: null };
      if (name === 'court_summary') return { data: mockDb.summaries[id] ?? null, error: null };
      if (name === 'court_busyness') return { data: mockDb.busyness[id] ?? null, error: null };
      if (name === 'friends_activity') return { data: mockDb.friends, error: null };
      if (name === 'my_hits') return { data: mockDb.hits, error: null };
      if (name === 'courts_by_id') {
        const ids = args.p_ids as string[];
        return { data: mockDb.courts.filter((c) => ids.includes(c.id)), error: null };
      }
      return { data: null, error: { message: `unexpected ${name}` } };
    },
    from: (table: string) => {
      const query: unknown[] = [];
      const builder = {
        select: (cols: string) => (query.push(['select', cols]), builder),
        eq: (col: string, value: unknown) => (query.push(['eq', col, value]), builder),
        order: (col: string) => (query.push(['order', col]), builder),
        limit: async (k: number) => {
          mockDb.calls.push({ kind: 'from', name: table, args: [...query, ['limit', k]] });
          return { data: table === 'saved_courts' ? mockDb.saved : [], error: null };
        },
        in: async (col: string, ids: string[]) => {
          mockDb.calls.push({ kind: 'from', name: table, args: [...query, ['in', col, ids]] });
          if (table === 'courts') return { data: ids.filter((id) => id in mockHours).map((id) => ({ id, hours: mockHours[id] })), error: null };
          if (table !== 'court_prices') return { data: [], error: null };
          return { data: ids.flatMap((id) => (mockDb.prices[id] ?? []).map((p) => ({ court_id: id, ...p }))), error: null };
        },
        maybeSingle: async () => {
          mockDb.calls.push({ kind: 'from', name: table, args: query });
          if (table === 'area_weather') {
            const area = query.find((q) => Array.isArray(q) && q[0] === 'eq' && q[1] === 'area') as unknown[];
            return { data: mockDb.weather && mockDb.weather.area === area?.[2] ? mockDb.weather : null, error: null };
          }
          return { data: null, error: null };
        },
      };
      return builder;
    },
  };
  return { getSupabase: () => client };
});

const auth: { session: unknown; profile: unknown } = { session: null, profile: null };
jest.mock('@/lib/auth/session', () => ({ useSession: () => auth.session }));
jest.mock('@/lib/auth/profile', () => ({ useProfile: () => ({ profile: auth.profile, reload: () => {} }) }));
const mine: { checkins: MyCheckin[] } = { checkins: [] };
jest.mock('@/lib/checkin/mine', () => ({
  ...jest.requireActual('@/lib/checkin/mine'),
  useMyRecord: (): MyRecord =>
    auth.session ? { mode: 'mine', checkins: mine.checkins, points: 0, error: null } : { mode: 'signed-out' },
}));
const social: { gate: string } = { gate: 'ready' };
jest.mock('@/lib/social/api', () => ({
  ...jest.requireActual('@/lib/social/api'),
  useSocialGate: () => ({ gate: auth.session ? social.gate : undefined, reload: async () => {} }),
}));

const Location = jest.requireMock('expo-location') as {
  getForegroundPermissionsAsync: jest.Mock;
  requestForegroundPermissionsAsync: jest.Mock;
  getCurrentPositionAsync: jest.Mock;
};

/** A court row `m` meters north of the player. */
let n = 0;
function row(m: number, extra: Partial<NearbyCourtRow> = {}): NearbyCourtRow {
  n++;
  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    name: `Court ${n}`,
    latitude: HERE.latitude + m / 111_195,
    longitude: HERE.longitude,
    court_count: 6,
    surfaces: ['hard'],
    indoor: false,
    lit: false,
    access: 'permit',
    status: 'open',
    review_status: 'approved',
    in_season: true,
    borough: 'Manhattan',
    booking_url: null,
    source_name: 'nyc_parks',
    source_url: null,
    source_license: 'NYC Open Data',
    distance_m: m,
    ...extra,
  };
}

let courts: Record<string, NearbyCourtRow>;
const daysAgo = (d: number) => {
  const t = new Date(Date.now() - d * 86_400_000);
  return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
};

beforeEach(() => {
  n = 0;
  clearCourtCacheForTests();
  clearCourtHoursForTests();
  for (const id of Object.keys(mockHours)) delete mockHours[id];
  setAnalyticsClientForTests(undefined);
  Location.getForegroundPermissionsAsync.mockResolvedValue({ status: 'granted' });
  Location.getCurrentPositionAsync.mockResolvedValue({ coords: HERE, timestamp: Date.now() });
  Location.requestForegroundPermissionsAsync.mockClear();
  courts = {
    parksNear: row(250, { name: 'Union Square Park courts', in_season: false }),
    closed: row(400, { name: 'Closed courts', status: 'closed' }),
    parksMid: row(600, { name: 'Stuyvesant courts', in_season: false }),
    indoor: row(900, {
      name: 'Manhattan Plaza Racquet Club',
      indoor: true,
      lit: true,
      access: 'pay_and_play',
      court_count: 5,
      source_name: 'paume_curated',
      booking_url: 'https://advantagetennisclubs.com/book',
    }),
    bubble: row(1500, { name: 'Sutton East', indoor: true, access: 'pay_and_play', court_count: 8 }),
    club: row(2000, { name: 'Hudson River Tennis Club', indoor: true, access: 'members', court_count: 4 }),
    hidden: row(50, { name: 'Condo rooftop', access: 'private' }),
    farParks: row(5000, { name: 'Riverside courts', in_season: false }),
  };
  mockDb.calls = [];
  mockDb.courts = Object.values(courts);
  const { dow, hour } = newYorkDowHour(new Date());
  mockDb.summaries = {
    [courts.indoor.id]: {
      ratings: 20,
      last_rated_on: daysAgo(3),
      meters: [{ id: 'surface', mean: 4.2, n: 12 }],
      score: 8.4,
      score_players: 14,
    },
    [courts.bubble.id]: { ratings: 2, meters: [{ id: 'surface', mean: 5, n: 2 }], score: 9.9, score_players: 3 },
  };
  mockDb.busyness = {
    [courts.indoor.id]: {
      live_supported: false,
      live: null,
      typical: [{ dow, hour, share: 0.9 }],
      typical_checkins: 41,
      typical_players: 17,
      typical_weeks: 8,
      in_season: true,
    },
  };
  mockDb.weather = {
    area: 'manhattan',
    fetched_at: new Date(Date.now() - 30 * 60_000).toISOString(),
    temp_f: 41,
    wind_mph: 14,
    gust_mph: 25,
    precip_pct: 10,
    short_forecast: 'Mostly Cloudy',
    is_daytime: true,
  };
  mockDb.friends = [
    {
      checkin_id: 'f1',
      username: 'ben',
      played_on: daysAgo(3),
      court_id: courts.indoor.id,
      court_name: 'Manhattan Plaza Racquet Club',
      borough: 'Manhattan',
      surfaces: ['hard'],
    },
  ];
  const parksPrice = { source_url: 'https://www.nycgovparks.org/rules/section-2-09', checked_on: '2026-12-15' };
  const venuePrice = { source_url: 'https://advantagetennisclubs.com/court-rates/', checked_on: '2026-12-15' };
  mockDb.prices = {
    [courts.indoor.id]: [
      { position: 0, kind: 'court_time', label: 'Non-members', amount_cents: 6500, max_cents: 30000, unit: 'hour', ...venuePrice },
      { position: 1, kind: 'court_time', label: 'Members, off-peak to prime time', amount_cents: 5500, max_cents: 17800, unit: 'hour', ...venuePrice },
    ],
    [courts.parksNear.id]: [
      { position: 0, kind: 'permit', label: 'Single play permit', amount_cents: 1500, max_cents: null, unit: 'visit', ...parksPrice },
    ],
  };
  social.gate = 'ready';
  auth.session = null;
  auth.profile = null;
  mine.checkins = [];
  mockDb.hits = [];
  mockDb.saved = [];
});

function CheckinFlowStub() {
  const { courtId } = useLocalSearchParams<{ courtId?: string }>();
  return createElement(Text, { testID: 'checkin-flow' }, `flow ${courtId ?? 'no court'}`);
}

function MapStub() {
  const p = useLocalSearchParams<{ view?: string; filter?: string; k?: string }>();
  return createElement(Text, { testID: 'map-stub' }, `map ${p.view ?? ''} ${p.filter ?? ''} ${p.k ? 'keyed' : ''}`);
}

/** Order of the first element carrying each testID in the rendered tree. */
function treeOrder(ids: string[]): string[] {
  const seen: string[] = [];
  type Node = { props?: { testID?: unknown }; children?: (Node | string)[] | null };
  const walk = (n: Node | Node[] | string | null) => {
    if (!n || typeof n === 'string') return;
    if (Array.isArray(n)) return n.forEach(walk);
    const id = n.props?.testID;
    if (typeof id === 'string' && ids.includes(id) && !seen.includes(id)) seen.push(id);
    (n.children ?? []).forEach(walk);
  };
  walk(screen.toJSON() as Node | Node[] | null);
  return seen;
}

async function openHome() {
  await renderRouter(
    {
      home: HomeScreen,
      index: MapStub,
      social: () => null,
      checkin: CheckinFlowStub,
      checkins: () => null,
      'court/[id]': () => null,
      'sign-in': () => null,
    },
    { initialUrl: '/home' },
  );
  await act(async () => {});
  await act(async () => {});
}

const signIn = () => {
  auth.session = { user: { id: 'u1' } };
  auth.profile = { id: 'u1', username: 'salar', memberSince: '2026-12-01T00:00:00Z' };
  mine.checkins = [
    {
      id: 'k1',
      courtId: courts.indoor.id,
      courtName: 'Manhattan Plaza Racquet Club',
      surfaces: ['hard'],
      borough: 'Manhattan',
      playedOn: daysAgo(1),
      checkedInAt: new Date(Date.now() - 86_400_000),
      status: 'verified',
      hidden: false,
    },
  ];
};

it('signed out: check in, courts near you, briefs, and an invitation to keep a record', async () => {
  await openHome();
  expect(screen.getByTestId('home-open-checkin')).toHaveTextContent('Check in');
  expect(await screen.findByTestId(`home-court-${courts.indoor.id}`)).toBeTruthy();
  expect(screen.getByTestId('home-activity-signed-out')).toHaveTextContent(/keep a record of where you play/);
  expect(screen.getByTestId('home-sign-in')).toBeTruthy();
  expect(screen.queryByTestId('home-streak')).toBeNull();
  expect(screen.queryByTestId('home-friends')).toBeNull();
  // Signed out, nobody's friends are asked for.
  expect(mockDb.calls.some((c) => c.name === 'friends_activity')).toBe(false);
});

it('Play this week: open courts only, one per venue, members clubs last, the closed ones counted', async () => {
  await openHome();
  const rows = await screen.findAllByTestId(/^home-court-[0-9a-f-]+$/);
  expect(rows.map((r) => r.props.testID.replace('home-court-', ''))).toEqual([
    courts.indoor.id,
    courts.bubble.id,
    courts.club.id,
  ]);
  expect(screen.queryByText('Condo rooftop')).toBeNull();
  expect(screen.queryByText('Union Square Park courts')).toBeNull();
  expect(screen.getByTestId(`home-court-${courts.indoor.id}-facts`)).toHaveTextContent('5 hard courts, indoor');
  expect(screen.getByTestId(`home-court-${courts.indoor.id}-condition`)).toHaveTextContent('Pay and play');
  expect(screen.getByTestId(`home-court-${courts.indoor.id}-open`)).toHaveTextContent('Open today, year round');
  expect(screen.getByTestId(`home-court-${courts.club.id}-condition`)).toHaveTextContent('Members club');
  // Three closed or resting courts are nearer than the club; the far Parks court is not.
  expect(screen.getByTestId('home-closer')).toHaveTextContent(
    /^3 courts within [\d.]+ mi are closed or out of season, so they are not listed$/,
  );
  expect(
    screen.getByLabelText(/^Manhattan Plaza Racquet Club\. 0\.6 mi\. 5 hard courts, indoor\. Pay and play\. From \$65 an hour\. /),
  ).toBeTruthy();
});

it('prices: the cheapest anyone can pay as plain text, and a Book link to the venue', async () => {
  await openHome();
  expect(await screen.findByTestId(`home-court-${courts.indoor.id}-price`)).toHaveTextContent('From $65 an hour');
  // No published prices at a pay-and-play venue: said plainly, never guessed.
  expect(screen.getByTestId(`home-court-${courts.bubble.id}-price`)).toHaveTextContent('Prices not published yet');
  expect(screen.queryByTestId(`home-court-${courts.club.id}-price`)).toBeNull();
  // One request for the listed courts' prices, by court id only.
  const priceCalls = mockDb.calls.filter((c) => c.name === 'court_prices');
  expect(priceCalls).toHaveLength(1);
  expect((priceCalls[0].args as unknown[][]).at(-1)?.[2]).toEqual(
    expect.arrayContaining([courts.indoor.id, courts.bubble.id, courts.club.id]),
  );
  const book = screen.getByTestId(`home-court-${courts.indoor.id}-book`);
  expect(book).toHaveTextContent('Book a court');
  expect(screen.getByLabelText('Book a court at Manhattan Plaza Racquet Club')).toBeTruthy();
  const open = jest.spyOn(jest.requireActual('react-native').Linking, 'openURL').mockResolvedValue(true);
  await fireEvent.press(book);
  expect(open).toHaveBeenCalledWith('https://advantagetennisclubs.com/book');
  open.mockRestore();
  expect(screen.queryByTestId(`home-court-${courts.bubble.id}-book`)).toBeNull();
});

it('"See all on the map" opens the list with Open today on', async () => {
  await openHome();
  await fireEvent.press(await screen.findByTestId('home-see-all'));
  expect(await screen.findByTestId('map-stub')).toHaveTextContent('map list open keyed');
});

it('in summer, the nearest open court leads whether indoor or not; in winter, indoor leads', async () => {
  const shuffle = () => {
    mockDb.courts = [
      row(300, { name: 'Outdoor public', access: 'public', in_season: true }),
      row(900, { name: 'Indoor venue', indoor: true, access: 'pay_and_play' }),
    ];
  };
  const names = async () =>
    (await screen.findAllByTestId(/^home-court-[0-9a-f-]+$/)).map((r) => String(r.props.accessibilityLabel).split('.')[0]);
  const timers = { doNotFake: ['nextTick', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'queueMicrotask'] as const };
  try {
    jest.useFakeTimers({ ...timers, doNotFake: [...timers.doNotFake], now: new Date('2027-07-12T16:00:00Z') });
    shuffle();
    await openHome();
    expect(await names()).toEqual(['Outdoor public', 'Indoor venue']);
    jest.setSystemTime(new Date('2027-01-12T17:00:00Z'));
    shuffle();
    await openHome();
    expect(await names()).toEqual(['Indoor venue', 'Outdoor public']);
  } finally {
    jest.useRealTimers();
  }
});

it('shows ratings only above the thresholds, always with a count (Rule 2), and typical busyness for this hour', async () => {
  await openHome();
  expect(await screen.findByTestId(`home-court-${courts.indoor.id}-rating`)).toHaveTextContent(
    // A rating day reads as noon that day, so "3 days ago" before noon reads "2 days ago": take it from the formatter.
    `Players' preference 8.4 of 10 from head-to-head picks by 14 players, surface 4.2 of 5 from 12 players. Latest rating ${formatRecency(`${daysAgo(3)}T12:00:00`)}`,
  );
  expect(screen.queryByTestId(`home-court-${courts.bubble.id}-rating`)).toBeNull();
  expect(screen.queryByText(/9\.9/)).toBeNull();
  expect(screen.getByTestId(`home-court-${courts.indoor.id}-busy`)).toHaveTextContent(
    'Around now is usually one of its busiest hours (41 check-ins by 17 players, last 8 weeks)',
  );
  // Busyness is asked for open walk-on or pay-and-play courts only, never a members club.
  const busyIds = mockDb.calls
    .filter((c) => c.name === 'court_busyness')
    .map((c) => (c.args as { p_court_id: string }).p_court_id);
  expect(busyIds).toContain(courts.indoor.id);
  expect(busyIds).not.toContain(courts.club.id);
  expect(busyIds).not.toContain(courts.parksNear.id);
});

it('shows fresh weather for the nearest borough with the wind line, plus sunset and the season', async () => {
  await openHome();
  expect(await screen.findByTestId('home-weather')).toHaveTextContent(/Manhattan: 41°F, mostly cloudy/);
  expect(screen.getByTestId('home-wind')).toHaveTextContent('Wind 14 mph, gusts 25: expect a tough toss outdoors');
  expect(screen.getByTestId('home-sunset')).toHaveTextContent(
    /^(Sunset|Dark since|Dark until) \d{1,2}:\d{2} [ap]m\. 3 open courts above are indoor$/,
  );
  expect(screen.getByTestId('home-season')).toHaveTextContent(
    /^NYC Parks outdoor courts reopen in April\. 3 indoor and bubble venues within [\d.]+ mi are open$/,
  );  // Sectioned, not floating (founder ask 2026-12-16): a chalk line opens each section but the
  // first under the title, and the briefs sit in rows with what each line is about beside it.
  expect(screen.getByTestId('home-briefs-chalk', { includeHiddenElements: true })).toBeTruthy();
  expect(screen.queryByTestId('home-play-chalk', { includeHiddenElements: true })).toBeNull();
  const labels = within(screen.getByTestId('home-briefs'))
    .getAllByText(/^(Weather|Light|Season|Streak)$/)
    .map((t) => t.props.children);
  expect(labels).toEqual(['Weather', 'Light', 'Season']);
});

it('hides the weather when it is stale or missing', async () => {
  mockDb.weather = { ...mockDb.weather!, fetched_at: new Date(Date.now() - 4 * 3_600_000).toISOString() };
  await openHome();
  expect(await screen.findByTestId('home-sunset')).toBeTruthy();
  expect(screen.queryByTestId('home-weather')).toBeNull();
  mockDb.weather = null;
  await openHome();
  expect(await screen.findByTestId('home-sunset')).toBeTruthy();
  expect(screen.queryByTestId('home-weather')).toBeNull();
});

it('never sends a coordinate finer than 3 decimals, and the weather query carries none at all', async () => {
  signIn();
  await openHome();
  await screen.findByTestId('home-weather');
  expect(mockDb.calls.length).toBeGreaterThan(3);
  const numbers: number[] = [];
  const walk = (v: unknown) => {
    if (typeof v === 'number') numbers.push(v);
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') Object.values(v).forEach(walk);
  };
  mockDb.calls.forEach((c) => walk(c.args));
  for (const x of numbers) expect(Math.abs(x * 1000 - Math.round(x * 1000))).toBeLessThan(1e-6);
  const nearby = mockDb.calls.find((c) => c.name === 'nearby_courts')!.args as { lat: number; lng: number };
  expect(nearby).toMatchObject({ lat: 40.736, lng: -73.991 });
  const weather = mockDb.calls.filter((c) => c.name === 'area_weather');
  expect(weather).toHaveLength(1);
  expect(weather[0].args).toEqual([
    ['select', '*'],
    ['eq', 'area', 'manhattan'],
  ]);
  expect(JSON.stringify(weather[0].args)).not.toMatch(/\d+\.\d+|lat|lng|lon/);
  expect(JSON.stringify(mockDb.calls)).not.toMatch(/40\.7359|73\.9911/);
});

it('signed in: friends as the Friends tab gets them, your streak, and your last stamp', async () => {
  signIn();
  await openHome();
  expect(await screen.findByTestId('home-friend-f1')).toHaveTextContent(
    /ben.*lusi hic at Manhattan Plaza Racquet Club/,
  );
  // Court and day only, never a time (Rule 1).
  expect(screen.getByTestId('home-friend-f1')).not.toHaveTextContent(/\d{1,2}:\d{2}/);
  expect(screen.getByTestId('home-see-friends')).toBeTruthy();
  expect(screen.getByTestId('home-streak')).toHaveTextContent(/1-week streak/);
  expect(screen.getByTestId('lusi-hic-stamp')).toHaveTextContent(/salar lusi hic, .*Manhattan Plaza Racquet Club/);
  expect(screen.getByLabelText(/^Your last check-in: salar lusi hic/)).toBeTruthy();
  expect(mockDb.calls.find((c) => c.name === 'friends_activity')?.args).toEqual({ p_limit: 10 });
});

it('hides friends when the Friends tab is switched off, and asks nothing', async () => {
  signIn();
  setAnalyticsClientForTests({
    getFeatureFlag: () => true,
    onFeatureFlags: () => () => {},
    screen: jest.fn(),
    capture: jest.fn(),
  } as never);
  await openHome();
  expect(await screen.findByTestId('home-activity')).toBeTruthy();
  expect(screen.queryByTestId('home-friends')).toBeNull();
  expect(screen.getByTestId('home-last-checkin')).toBeTruthy();
  expect(mockDb.calls.some((c) => c.name === 'friends_activity')).toBe(false);
});

it('hides friends until the age and terms gate is passed, keeping your own record', async () => {
  signIn();
  for (const gate of ['needs_age', 'needs_terms', 'under_18', 'suspended']) {
    social.gate = gate;
    mockDb.calls = [];
    await openHome();
    expect(await screen.findByTestId('home-activity')).toBeTruthy();
    expect(screen.queryByTestId('home-friends')).toBeNull();
    expect(screen.getByTestId('home-last-checkin')).toBeTruthy();
    expect(mockDb.calls.some((c) => c.name === 'friends_activity')).toBe(false);
  }
});

it('at a court: Check in leads, naming the court, and opens the flow with it as a hint', async () => {
  mockDb.courts = [row(80, { name: 'Courts right here', access: 'public' }), ...mockDb.courts];
  await openHome();
  expect(await screen.findByTestId('home-checkin-hint')).toHaveTextContent("You're at Courts right here");
  expect(treeOrder(['home-checkin', 'home-play', 'home-briefs'])).toEqual(['home-checkin', 'home-play', 'home-briefs']);
  // With a block above it, Play this week opens with a chalk line.
  expect(screen.getByTestId('home-play-chalk', { includeHiddenElements: true })).toBeTruthy();
  await fireEvent.press(screen.getByTestId('home-open-checkin'));
  expect(await screen.findByTestId('checkin-flow')).toHaveTextContent(`flow ${mockDb.courts[0].id}`);
});

it('away from a court: Play this week leads and Check in is a small entry under it', async () => {
  signIn();
  await openHome();
  await screen.findByTestId('home-friend-f1');
  expect(treeOrder(['home-checkin', 'home-play', 'home-briefs', 'home-activity'])).toEqual([
    'home-play',
    'home-checkin',
    'home-briefs',
    'home-activity',
  ]);
  expect(screen.getByTestId('home-checkin-hint')).toHaveTextContent('On court? Check in there. No photo needed.');
  expect(screen.queryByText(/You're at/)).toBeNull();
  await fireEvent.press(screen.getByTestId('home-open-checkin'));
  expect(await screen.findByTestId('checkin-flow')).toHaveTextContent('flow no court');
});

it('needs nobody else: with no friends, ratings or busyness, Play this week is complete', async () => {
  mockDb.summaries = {};
  mockDb.busyness = {};
  mockDb.friends = [];
  signIn();
  await openHome();
  const row1 = await screen.findByTestId(`home-court-${courts.indoor.id}`);
  expect(row1).toHaveTextContent(/Manhattan Plaza Racquet Club/);
  expect(screen.getByTestId(`home-court-${courts.indoor.id}-price`)).toHaveTextContent('From $65 an hour');
  expect(screen.getByTestId('home-see-all')).toBeTruthy();
  expect(screen.queryByTestId(`home-court-${courts.indoor.id}-rating`)).toBeNull();
  expect(screen.queryByTestId('home-friend-f1')).toBeNull();
});

it('without location: never prompts on its own, explains why, and labels the fallback courts', async () => {
  Location.getForegroundPermissionsAsync.mockResolvedValue({ status: 'undetermined' });
  await openHome();
  expect(await screen.findByTestId('home-location')).toHaveTextContent(/Showing courts near Central Park/);
  expect(screen.getByTestId('home-location')).toHaveTextContent(/only while the app is open/);
  expect(Location.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
  expect(screen.getByTestId('home-checkin-hint')).toHaveTextContent(/No photo needed/);
  await fireEvent.press(screen.getByTestId('home-use-location'));
  expect(Location.requestForegroundPermissionsAsync).toHaveBeenCalledTimes(1);
  // Distances from Central Park would mislead, so rows show none.
  expect(screen.queryByText(/\d mi$/)).toBeNull();
});

it('Activity draws a tennis bag signed out, a ball can before your first check-in, and neither beside a stamp', async () => {
  await openHome();
  expect(screen.getByTestId('home-activity-bag', HIDDEN)).toBeTruthy();
  expect(screen.queryByTestId('home-no-checkins-can', HIDDEN)).toBeNull();

  signIn();
  await openHome();
  expect(await screen.findByTestId('home-last-checkin')).toBeTruthy();
  expect(screen.queryByTestId('home-activity-bag', HIDDEN)).toBeNull();
  expect(screen.queryByTestId('home-no-checkins-can', HIDDEN)).toBeNull();

  mine.checkins = [];
  await openHome();
  expect(await screen.findByTestId('home-no-checkins')).toBeTruthy();
  expect(screen.getByTestId('home-no-checkins-can', HIDDEN)).toBeTruthy();
  expect(screen.queryByTestId('home-activity-bag', HIDDEN)).toBeNull();
});

it('the open line reads the venue\'s posted hours when it has them', async () => {
  const days = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
  mockHours[courts.indoor.id] = Object.fromEntries(days.map((d) => [d, [['06:00', '24:00']]]));
  mockHours[courts.bubble.id] = null;
  await openHome();
  expect(await screen.findByTestId(`home-court-${courts.indoor.id}-open`)).toHaveTextContent('Open today 6 AM to midnight');
  // No posted hours: the line falls back to what the catalog knows.
  expect(screen.getByTestId(`home-court-${courts.bubble.id}-open`)).toHaveTextContent(/^Open today, season ends/);
  // Hours are read by court id only: no coordinates in that request.
  const read = mockDb.calls.find((c) => c.kind === 'from' && c.name === 'courts');
  expect(JSON.stringify(read?.args)).toContain('id, hours');
  expect(JSON.stringify(read?.args)).not.toMatch(/40\.7|-73\.9/);
});

describe("the player's own plans: Plan a hit, the next hit, and saved courts open this week", () => {
  const hitIn = (hours: number, extra: Record<string, unknown> = {}) => ({
    code: `Xq7k2mWp9r${String(hours).padStart(2, '0')}`,
    status: 'open',
    starts_at: new Date(Date.now() + hours * 3_600_000).toISOString(),
    duration_min: 90,
    court_id: courts.indoor.id,
    court_name: 'Manhattan Plaza Racquet Club',
    venue_name: null,
    role: 'host',
    spots: 2,
    players_in: 1,
    ...extra,
  });
  const save = (courtId: string, createdAt: string, note: string | null = null) => ({
    court_id: courtId,
    kind: 'want_to_play',
    note,
    created_at: createdAt,
    courts: { venue_id: null },
  });
  const ORDER = [
    'home-checkin',
    'home-upcoming',
    'home-play',
    'home-want-to-play',
    'home-plan-hit',
    'home-briefs',
    'home-activity',
  ];

  it('with neither: no Upcoming line, no Want to play, and Plan a hit beside Check in', async () => {
    signIn();
    await openHome();
    await screen.findByTestId(`home-court-${courts.indoor.id}`);
    expect(treeOrder(ORDER)).toEqual(['home-play', 'home-checkin', 'home-plan-hit', 'home-briefs', 'home-activity']);
    expect(screen.queryByTestId('home-upcoming')).toBeNull();
    expect(screen.queryByTestId('home-want-to-play')).toBeNull();
    expect(screen.getByTestId('home-plan-hit-button')).toHaveTextContent('Plan a hit');
    expect(screen.getByRole('button', { name: 'Plan a hit' })).toBeTruthy();
  });

  it('with a hit and saved courts: Upcoming above Play this week, Want to play after it', async () => {
    signIn();
    // A cancelled hit sooner than the live one is skipped.
    mockDb.hits = [hitIn(2, { status: 'cancelled' }), hitIn(30), hitIn(80)];
    mockDb.saved = [
      save(courts.bubble.id, '2026-12-14T10:00:00Z', 'Try the 8 am slot'),
      // Closed for the season: saved, but not playable this week.
      save(courts.parksNear.id, '2026-12-15T10:00:00Z'),
      save(courts.indoor.id, '2026-12-13T10:00:00Z'),
    ];
    await openHome();
    expect(await screen.findByTestId('home-want-to-play')).toBeTruthy();
    expect(await screen.findByTestId('home-upcoming')).toBeTruthy();
    expect(treeOrder(ORDER)).toEqual([
      'home-upcoming',
      'home-play',
      'home-want-to-play',
      'home-checkin',
      'home-plan-hit',
      'home-briefs',
      'home-activity',
    ]);
    // The soonest live hit, in one line, opening the hit.
    expect(screen.getByTestId('home-upcoming')).toHaveTextContent(/Manhattan Plaza Racquet Club/);
    expect(screen.getByLabelText(/^Upcoming hit: .+, Manhattan Plaza Racquet Club$/)).toBeTruthy();
    // With a line above it, Play this week opens with a chalk line.
    expect(screen.getByTestId('home-play-chalk', HIDDEN)).toBeTruthy();
    // Newest saved first; the out-of-season Parks court is left out.
    const rows = within(screen.getByTestId('home-want-to-play')).getAllByTestId(/^home-want-[0-9a-f-]+$/);
    expect(rows.map((r) => r.props.testID)).toEqual([`home-want-${courts.bubble.id}`, `home-want-${courts.indoor.id}`]);
    expect(screen.getByTestId(`home-want-${courts.bubble.id}`)).toHaveTextContent(/Try the 8 am slot/);
    expect(screen.queryByTestId(`home-want-${courts.parksNear.id}`)).toBeNull();
    // Saved courts are private: nothing about them goes to analytics, and no coordinate leaves.
    expect(JSON.stringify(mockDb.calls)).not.toMatch(/40\.7359|73\.9911/);
  });

  it('at a court: Check in first, then Upcoming, then Play this week; Plan a hit stays below', async () => {
    signIn();
    mockDb.hits = [hitIn(5)];
    mockDb.courts = [row(80, { name: 'Courts right here', access: 'public' }), ...mockDb.courts];
    await openHome();
    await screen.findByTestId('home-upcoming');
    expect(treeOrder(ORDER)).toEqual([
      'home-checkin',
      'home-upcoming',
      'home-play',
      'home-plan-hit',
      'home-briefs',
      'home-activity',
    ]);
    expect(screen.getAllByTestId('home-open-checkin')).toHaveLength(1);
  });

  it('signed out: no hits or saved courts are asked for', async () => {
    await openHome();
    await screen.findByTestId(`home-court-${courts.indoor.id}`);
    expect(screen.queryByTestId('home-upcoming')).toBeNull();
    expect(screen.queryByTestId('home-want-to-play')).toBeNull();
    expect(screen.getByTestId('home-plan-hit')).toBeTruthy();
    expect(mockDb.calls.some((c) => c.name === 'my_hits' || c.name === 'saved_courts')).toBe(false);
  });
});
