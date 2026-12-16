import { act, fireEvent, screen } from '@testing-library/react-native';
import { renderRouter } from 'expo-router/testing-library';
import { createElement } from 'react';
import { Alert, Text } from 'react-native';

import HomeScreen from '@/app/(tabs)/home';
import CheckinsScreen from '@/app/checkins';
import PointsScreen from '@/app/points';
import { ResultView } from '@/components/checkin/result-view';
import type { MyCheckin, MyRecord } from '@/lib/checkin/mine';
import type { VerifyResponse } from '@/lib/checkin/types';
import { clearCourtCacheForTests } from '@/lib/courts/cache';
import type { NearbyCourtRow } from '@/lib/courts/repository';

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
    LusiHicStamp: (p: { court: string }) => h(T, { testID: 'lusi-hic-stamp' }, p.court),
  };
});

// Courts exist only around New York: a query from Paris finds nothing, so Home falls back
// to the city (scope 'city').
const mockDb = { courts: [] as NearbyCourtRow[] };
jest.mock('@/lib/supabase', () => {
  const client = {
    rpc: async (name: string, args: Record<string, number>) => {
      if (name === 'nearby_courts') {
        const nearNyc = Math.abs(args.lat - 40.75) < 1 && Math.abs(args.lng + 73.95) < 1;
        return { data: nearNyc ? mockDb.courts : [], error: null };
      }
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

const auth: { session: unknown } = { session: null };
jest.mock('@/lib/auth/session', () => ({ useSession: () => auth.session }));
jest.mock('@/lib/auth/profile', () => ({ useProfile: () => ({ profile: null, reload: () => {} }) }));
const mine: { checkins: MyCheckin[] } = { checkins: [] };
jest.mock('@/lib/checkin/mine', () => ({
  ...jest.requireActual('@/lib/checkin/mine'),
  useMyRecord: (): MyRecord =>
    auth.session ? { mode: 'mine', checkins: mine.checkins, points: 0, error: null } : { mode: 'signed-out' },
}));

const mockMutes = {
  ids: [] as string[],
  mute: jest.fn(async (_id: string) => {}),
  unmute: jest.fn(async (_id: string) => {}),
};
jest.mock('@/lib/social/api', () => ({
  ...jest.requireActual('@/lib/social/api'),
  useSocialGate: () => ({ gate: undefined, reload: async () => {} }),
  loadMutedCourts: async () => mockMutes.ids,
  muteCourt: (id: string) => mockMutes.mute(id),
  unmuteCourt: (id: string) => mockMutes.unmute(id),
}));

const Location = jest.requireMock('expo-location') as {
  getForegroundPermissionsAsync: jest.Mock;
  getCurrentPositionAsync: jest.Mock;
};

const UNION_SQUARE = { latitude: 40.735912, longitude: -73.991134 };
const PARIS = { latitude: 48.8566, longitude: 2.3522 };

let n = 0;
function row(m: number, extra: Partial<NearbyCourtRow> = {}): NearbyCourtRow {
  n++;
  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    name: `Court ${n}`,
    latitude: UNION_SQUARE.latitude + m / 111_195,
    longitude: UNION_SQUARE.longitude,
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

beforeEach(() => {
  n = 0;
  clearCourtCacheForTests();
  auth.session = null;
  mine.checkins = [];
  mockMutes.ids = [];
  mockMutes.mute.mockClear();
  mockMutes.unmute.mockClear();
  Location.getForegroundPermissionsAsync.mockResolvedValue({ status: 'granted' });
  Location.getCurrentPositionAsync.mockResolvedValue({ coords: UNION_SQUARE, timestamp: Date.now() });
  mockDb.courts = [
    row(300, { name: 'Hudson River Tennis Club', indoor: true, access: 'members' }),
    row(500, { name: 'Union Square Park courts', in_season: false }),
    row(900, { name: 'Manhattan Plaza Racquet Club', indoor: true, access: 'pay_and_play' }),
    row(1500, { name: 'Sutton East', indoor: true, access: 'pay_and_play' }),
  ];
});

const settle = async () => {
  await act(async () => {});
  await act(async () => {});
};

async function openHome() {
  await renderRouter(
    { home: HomeScreen, index: () => null, checkin: () => null, 'court/[id]': () => null, 'sign-in': () => null },
    { initialUrl: '/home' },
  );
  await settle();
}

describe('How points work', () => {
  it('explains the rules in plain words', async () => {
    await renderRouter({ points: PointsScreen }, { initialUrl: '/points' });
    expect(screen.getByTestId('points-rule-daily')).toHaveTextContent(/10 points a day at each court/);
    expect(screen.getByTestId('points-rule-new')).toHaveTextContent(/\+25 for a court new to you/);
    expect(screen.getByTestId('points-rule-cap')).toHaveTextContent(/Points from 2 courts a day/);
    expect(screen.getByTestId('points-rule-none')).toHaveTextContent(/private, closed, or out of season/);
  });

  it('opens from the points line after a check-in', async () => {
    const result: VerifyResponse = {
      status: 'verified',
      score: 1,
      reasons: [],
      checkin_id: 'k1',
      played_on: '2026-12-16',
      court: { id: 'c1', name: 'Sutton East' },
      points: 0,
      new_court: false,
      scores_points: true,
      repeat: false,
    };
    const Result = () =>
      createElement(ResultView, {
        state: { kind: 'done', result },
        username: 'salar',
        onDone: () => {},
        onRetry: () => {},
      });
    await renderRouter({ index: Result, points: PointsScreen }, { initialUrl: '/' });
    expect(screen.getByTestId('checkin-points')).toHaveTextContent(
      'On your record. No points this time; your stamp and streak still count.',
    );
    await act(async () => fireEvent.press(screen.getByTestId('checkin-points-help')));
    expect(await screen.findByTestId('points-screen')).toBeTruthy();
  });
});

describe('Home', () => {
  it('lists members clubs after the courts anyone can play, and says how far the left-out courts are', async () => {
    await openHome();
    const rows = await screen.findAllByTestId(/^home-court-[0-9a-f-]+$/);
    const names = rows.map((r) => String(r.props.accessibilityLabel).split('.')[0]);
    expect(names).toEqual([
      'Manhattan Plaza Racquet Club',
      'Sutton East',
      'Hudson River Tennis Club',
    ]);
    // Union Square is out of season: counted, not listed.
    expect(screen.getByTestId('home-closer')).toHaveTextContent(/^1 court within .* is closed for the season/);
    expect(screen.queryByTestId('home-outside-nyc')).toBeNull();
    expect(screen.queryByText(/closer/)).toBeNull();
  });

  it('outside New York, says Paume covers the city for now and hides distances', async () => {
    Location.getCurrentPositionAsync.mockResolvedValue({ coords: PARIS, timestamp: Date.now() });
    await openHome();
    expect(await screen.findByTestId('home-outside-nyc')).toHaveTextContent(/Paume covers New York City for now/);
    const rows = await screen.findAllByTestId(/^home-court-[0-9a-f-]+$/);
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) expect(String(r.props.accessibilityLabel)).not.toMatch(/\d (km|mi)\b/);
    expect(screen.queryByTestId('home-closer')).toBeNull();
    expect(screen.queryByTestId('home-sunset')).toBeNull();
    expect(screen.queryByTestId('home-season')).toBeNull();
  });
});

describe('Check-ins list', () => {
  const checkin = (id: string, courtId: string, courtName: string): MyCheckin => ({
    id,
    courtId,
    courtName,
    surfaces: ['hard'],
    borough: 'Brooklyn',
    playedOn: '2026-12-12',
    checkedInAt: new Date('2026-12-12T15:00:00'),
    status: 'verified',
    hidden: false,
  });

  beforeEach(() => {
    auth.session = { user: { id: 'u1' } };
    mine.checkins = [
      checkin('k1', 'court-home', 'McCarren Park'),
      checkin('k2', 'court-home', 'McCarren Park'),
      checkin('k3', 'court-away', 'Sutton East'),
    ];
  });

  const openList = async () => {
    await renderRouter({ checkins: CheckinsScreen, 'court/[id]': () => createElement(Text, null, 'court') }, {
      initialUrl: '/checkins',
    });
    await settle();
  };

  it('mutes a home court after confirming, for every check-in there', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation((_t, _m, buttons) => {
      buttons?.find((b) => b.text === 'Mute')?.onPress?.();
    });
    await openList();
    expect(screen.getByTestId('checkin-mute-k1')).toHaveTextContent('Mute this court');
    await act(async () => fireEvent.press(screen.getByTestId('checkin-mute-k1')));
    expect(alert).toHaveBeenCalledWith('Mute McCarren Park?', expect.stringMatching(/never see/), expect.any(Array));
    expect(mockMutes.mute).toHaveBeenCalledWith('court-home');
    // Both McCarren check-ins read muted; the other court does not.
    expect(screen.getByTestId('checkin-mute-k1')).toHaveTextContent('Unmute court');
    expect(screen.getByTestId('checkin-mute-k2')).toHaveTextContent('Unmute court');
    expect(screen.getByTestId('checkin-mute-k3')).toHaveTextContent('Mute this court');
    expect(screen.getAllByText(/Court muted for friends/)).toHaveLength(2);
    alert.mockRestore();
  });

  it('shows courts already muted and unmutes them', async () => {
    mockMutes.ids = ['court-away'];
    await openList();
    expect(screen.getByTestId('checkin-mute-k3')).toHaveTextContent('Unmute court');
    await act(async () => fireEvent.press(screen.getByTestId('checkin-mute-k3')));
    expect(mockMutes.unmute).toHaveBeenCalledWith('court-away');
    expect(screen.getByTestId('checkin-mute-k3')).toHaveTextContent('Mute this court');
  });

  it('cancelling the confirmation mutes nothing', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    await openList();
    await act(async () => fireEvent.press(screen.getByTestId('checkin-mute-k3')));
    expect(mockMutes.mute).not.toHaveBeenCalled();
    expect(screen.getByTestId('checkin-mute-k3')).toHaveTextContent('Mute this court');
    alert.mockRestore();
  });
});
