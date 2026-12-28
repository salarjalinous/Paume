import { act, fireEvent, screen, within } from '@testing-library/react-native';
import { renderRouter } from 'expo-router/testing-library';
import { createElement } from 'react';
import { Text } from 'react-native';

import ProfileScreen from '@/app/(tabs)/profile';
import CourtScreen from '@/app/court/[id]';
import { setAnalyticsClientForTests } from '@/lib/analytics';
import { clearCourtCacheForTests, rememberCourts } from '@/lib/courts/cache';
import type { Court } from '@/lib/courts/types';
import { invalidate, resetRefreshForTests } from '@/lib/data/refresh';
import { clearVenuesForTests, type CourtVenueRow } from '@/lib/venues/api';

import { expectNoPlace } from './support/analytics';

// Saved courts (docs/specs/saved-courts.md): the court page's Save control, Stadium's
// "Want to play" and "Favorites", and a court moving off "Want to play" after a check-in.

const OUTDOOR = '00000000-0000-4000-8000-000000000001';
const BUBBLE = '00000000-0000-4000-8000-000000000002';
const LONE = '00000000-0000-4000-8000-000000000003';
const VENUE = '00000000-0000-4000-8000-0000000000aa';

type Row = { court_id: string; kind: string; note: string | null; created_at: string; courts: { venue_id: string | null } };

/** The fake database: the signed-in player's saved_courts rows, and every write the app sent. */
const mockDb = {
  rows: [] as Row[],
  writes: [] as { op: string; args: unknown[] }[],
  venues: [] as CourtVenueRow[],
};

jest.mock('@/lib/supabase', () => {
  const savedTable = () => {
    const filters: { col: string; vals: unknown[] }[] = [];
    let op: { name: string; value?: unknown } = { name: 'select' };
    const run = () => {
      if (op.name === 'select') return { data: mockDb.rows, error: null };
      mockDb.writes.push({ op: op.name, args: [op.value, ...filters] });
      const hit = (r: Row) => filters.every((f) => f.vals.includes((r as unknown as Record<string, unknown>)[f.col]));
      if (op.name === 'delete') mockDb.rows = mockDb.rows.filter((r) => !hit(r));
      if (op.name === 'update')
        mockDb.rows = mockDb.rows.map((r) => (hit(r) ? { ...r, ...(op.value as Partial<Row>) } : r));
      return { data: null, error: null };
    };
    const q: Record<string, unknown> = {
      select: () => q,
      order: () => q,
      limit: () => q,
      eq: (col: string, v: unknown) => (filters.push({ col, vals: [v] }), q),
      in: (col: string, vs: unknown[]) => (filters.push({ col, vals: vs }), q),
      delete: () => ((op = { name: 'delete' }), q),
      update: (value: unknown) => ((op = { name: 'update', value }), q),
      insert: async (value: { court_id: string; kind: string; note: string | null }) => {
        mockDb.writes.push({ op: 'insert', args: [value] });
        mockDb.rows = [
          ...mockDb.rows,
          {
            ...value,
            created_at: new Date().toISOString(),
            courts: { venue_id: mockDb.venues.find((v) => v.id === value.court_id)?.venue_id ?? null },
          },
        ];
        return { data: null, error: null };
      },
      then: (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) =>
        Promise.resolve(run()).then(resolve, reject),
    };
    return q;
  };
  const client = {
    from: (table: string) => {
      if (table === 'saved_courts') return savedTable();
      const q: Record<string, unknown> = {};
      for (const m of ['select', 'eq', 'in', 'order', 'limit']) q[m] = () => q;
      q.maybeSingle = async () => ({ data: null, error: null });
      q.then = (resolve: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(resolve);
      return q;
    },
    rpc: async (name: string, args: Record<string, unknown>) => {
      if (name === 'court_venues') {
        const ids = args.p_court_ids as string[];
        const asked = new Set(mockDb.venues.filter((v) => ids.includes(v.id)).map((v) => v.venue_id));
        return { data: mockDb.venues.filter((v) => asked.has(v.venue_id)), error: null };
      }
      return { data: [], error: null };
    },
  };
  return { getSupabase: () => client };
});

const auth: { session: unknown; profile: unknown } = { session: null, profile: null };
jest.mock('@/lib/auth/session', () => ({ useSession: () => auth.session }));
jest.mock('@/lib/auth/profile', () => ({ useProfile: () => ({ profile: auth.profile, reload: () => {} }) }));
jest.mock('@/lib/checkin/mine', () => ({
  ...jest.requireActual('@/lib/checkin/mine'),
  useMyRecord: () => ({ mode: 'mine', checkins: [], points: 0, error: null }),
}));
jest.mock('@/lib/ranking/store', () => ({ loadRanking: async () => [], saveRanking: async () => {} }));
jest.mock('@/lib/ranking/set-aside', () => ({ loadSetAside: async () => [], setAsideForLater: async () => {} }));
jest.mock('@/hooks/use-court-summary', () => {
  const summary = () => jest.requireActual('@/lib/courts/summary').EMPTY_SUMMARY;
  return { useCourtSummary: summary, useCourtSummaryState: () => ({ data: summary(), loaded: true }) };
});
jest.mock('@/lib/courts/access', () => ({
  ...jest.requireActual('@/lib/courts/access'),
  loadCourtAccess: async () => null,
}));
jest.mock('@/lib/courts/brief', () => ({ ...jest.requireActual('@/lib/courts/brief'), loadCourtBrief: async () => null }));
jest.mock('@/lib/google/places', () => ({
  ...jest.requireActual('@/lib/google/places'),
  loadGooglePlace: async () => null,
}));

const court = (id: string, name: string, extra: Partial<Court> = {}): Court => ({
  id,
  name,
  location: { latitude: 40.72, longitude: -73.95 },
  courtCount: 7,
  surfaces: ['hard'],
  indoor: false,
  lit: false,
  access: 'permit',
  status: 'open',
  reviewStatus: 'approved',
  inSeason: true,
  borough: 'Brooklyn',
  bookingUrl: null,
  sourceName: 'nyc_parks',
  sourceUrl: null,
  sourceLicense: 'NYC Open Data',
  ...extra,
});

const outdoor = court(OUTDOOR, 'McCarren Park', { inSeason: false });
const bubble = court(BUBBLE, 'McCarren Tennis Center', { indoor: true, access: 'pay_and_play' });
const lone = court(LONE, 'Lone courts', { borough: 'Queens' });

const venueRow = (c: Court): CourtVenueRow => ({
  id: c.id,
  name: c.name,
  latitude: c.location.latitude,
  longitude: c.location.longitude,
  court_count: c.courtCount,
  surfaces: c.surfaces,
  indoor: c.indoor,
  lit: c.lit,
  access: c.access,
  status: c.status,
  review_status: c.reviewStatus,
  in_season: c.inSeason,
  borough: c.borough,
  booking_url: null,
  source_name: c.sourceName,
  source_url: null,
  source_license: c.sourceLicense,
  venue_id: VENUE,
  venue_name: 'McCarren Tennis Center',
  season_open_md: null,
  season_close_md: null,
});

const savedRow = (courtId: string, kind: string, extra: Partial<Row> = {}): Row => ({
  court_id: courtId,
  kind,
  note: null,
  created_at: '2026-12-10T10:00:00Z',
  courts: { venue_id: courtId === LONE ? null : VENUE },
  ...extra,
});

function SignIn() {
  return createElement(Text, { testID: 'sign-in-screen' }, 'sign in');
}

async function open(path: string) {
  await renderRouter(
    { profile: ProfileScreen, 'court/[id]': CourtScreen, 'sign-in': SignIn, checkin: () => null },
    { initialUrl: path },
  );
  await act(async () => {});
  await act(async () => {});
}

/** Lets saves, reloads and re-renders settle. */
async function flush() {
  await act(async () => {});
  await act(async () => {});
}

const checked = (id: string) => screen.getByTestId(id).props.accessibilityState?.checked;

beforeEach(() => {
  resetRefreshForTests();
  clearCourtCacheForTests();
  clearVenuesForTests();
  rememberCourts([outdoor, bubble, lone]);
  mockDb.rows = [];
  mockDb.writes = [];
  mockDb.venues = [venueRow(outdoor), venueRow(bubble)];
  auth.session = { user: { id: 'u1' } };
  auth.profile = { id: 'u1', username: 'salar', memberSince: '2026-12-13T20:00:00Z' };
});

describe('court page Save control', () => {
  it('saves to Want to play and Favorite on their own, and takes them off again', async () => {
    const capture = jest.fn();
    setAnalyticsClientForTests({ capture, screen: jest.fn(), getFeatureFlag: () => undefined, onFeatureFlags: () => () => {} } as never);
    try {
      await open(`/court/${LONE}`);
      expect(checked('save-want_to_play')).toBe(false);
      expect(checked('save-favorite')).toBe(false);

      await fireEvent.press(screen.getByTestId('save-want_to_play'));
      await flush();
      expect(mockDb.writes).toEqual([{ op: 'insert', args: [{ court_id: LONE, kind: 'want_to_play', note: null }] }]);
      expect(checked('save-want_to_play')).toBe(true);
      expect(checked('save-favorite')).toBe(false);
      expect(screen.getByText('Only you see your saved courts.')).toBeTruthy();

      await fireEvent.press(screen.getByTestId('save-favorite'));
      await flush();
      expect(checked('save-favorite')).toBe(true);

      await fireEvent.press(screen.getByTestId('save-want_to_play'));
      await flush();
      expect(mockDb.writes[2]).toEqual({
        op: 'delete',
        args: [undefined, { col: 'kind', vals: ['want_to_play'] }, { col: 'court_id', vals: [LONE] }],
      });
      expect(checked('save-want_to_play')).toBe(false);
      expect(checked('save-favorite')).toBe(true);

      // Never in analytics with the court (docs/specs/saved-courts.md, privacy): the list and which way only.
      expect(JSON.stringify(capture.mock.calls)).not.toContain(LONE);
      const saves = capture.mock.calls.filter((c) => c[0] === 'save_toggled').map((c) => c[1]);
      expect(saves).toEqual([
        { list: 'want_to_play', saved: true },
        { list: 'favorite', saved: true },
        { list: 'want_to_play', saved: false },
      ]);
      for (const p of saves) expectNoPlace(p, [LONE]);
    } finally {
      setAnalyticsClientForTests(undefined);
    }
  });

  it('a saved twin row reads as the venue saved, and unsaving takes off every row', async () => {
    mockDb.rows = [savedRow(BUBBLE, 'want_to_play')];
    await open(`/court/${OUTDOOR}`);
    expect(checked('save-want_to_play')).toBe(true);
    await fireEvent.press(screen.getByTestId('save-want_to_play'));
    await flush();
    expect(mockDb.writes[0]).toEqual({
      op: 'delete',
      args: [undefined, { col: 'kind', vals: ['want_to_play'] }, { col: 'court_id', vals: [BUBBLE] }],
    });
    expect(mockDb.rows).toEqual([]);
    expect(checked('save-want_to_play')).toBe(false);
  });

  it('keeps a note to self on the saved court', async () => {
    mockDb.rows = [savedRow(LONE, 'favorite')];
    await open(`/court/${LONE}`);
    await fireEvent.press(screen.getByTestId('save-add-note'));
    await flush();
    const input = screen.getByTestId('save-note-input');
    expect(input.props.maxLength).toBe(140);
    await fireEvent.changeText(input, '  Weekday mornings are quiet ');
    await fireEvent(screen.getByTestId('save-note-input'), 'submitEditing');
    await flush();
    expect(mockDb.writes[0]).toEqual({
      op: 'update',
      args: [{ note: 'Weekday mornings are quiet' }, { col: 'court_id', vals: [LONE] }],
    });
    expect(mockDb.writes).toHaveLength(1);
    expect(await screen.findByText('Weekday mornings are quiet')).toBeTruthy();
  });

  it('signed out, a tap opens sign-in and saves nothing', async () => {
    auth.session = null;
    auth.profile = null;
    await open(`/court/${LONE}`);
    await fireEvent.press(screen.getByTestId('save-favorite'));
    await flush();
    expect(await screen.findByTestId('sign-in-screen')).toBeTruthy();
    expect(mockDb.writes).toEqual([]);
  });
});

describe('Stadium saved lists', () => {
  it('shows Want to play and Favorites, one entry per venue, with notes', async () => {
    mockDb.rows = [
      savedRow(BUBBLE, 'want_to_play', { created_at: '2026-12-12T10:00:00Z' }),
      savedRow(OUTDOOR, 'want_to_play', { created_at: '2026-12-11T10:00:00Z' }),
      savedRow(LONE, 'want_to_play', { note: 'Bring a can of balls' }),
      savedRow(LONE, 'favorite'),
    ];
    await open('/profile');
    const want = within(screen.getByTestId('stadium-want-to-play'));
    expect(want.getByTestId(`stadium-want-to-play-${BUBBLE}`)).toBeTruthy();
    expect(want.queryByTestId(`stadium-want-to-play-${OUTDOOR}`)).toBeNull();
    expect(want.getByText('McCarren Tennis Center')).toBeTruthy();
    expect(want.getByText('Bring a can of balls')).toBeTruthy();
    const favs = within(screen.getByTestId('stadium-favorites'));
    expect(favs.getByTestId(`stadium-favorite-${LONE}`)).toBeTruthy();
    expect(favs.getByText('Lone courts')).toBeTruthy();
  });

  it('with nothing saved, says how to start a Want to play list and hides Favorites', async () => {
    await open('/profile');
    expect(screen.getByTestId('stadium-want-to-play-empty')).toBeTruthy();
    expect(screen.queryByTestId('stadium-favorites')).toBeNull();
  });

  it('a save on the court page shows in Stadium (refresh bus)', async () => {
    await open('/profile');
    expect(screen.queryByTestId(`stadium-favorite-${LONE}`)).toBeNull();
    // Another screen saved a court: the write invalidates the saved topic.
    await act(async () => {
      mockDb.rows = [savedRow(LONE, 'favorite')];
      invalidate('saved');
    });
    expect(await screen.findByTestId(`stadium-favorite-${LONE}`)).toBeTruthy();
  });

  it('a check-in moves the court off Want to play; a favorite stays', async () => {
    mockDb.rows = [savedRow(LONE, 'want_to_play'), savedRow(LONE, 'favorite'), savedRow(BUBBLE, 'want_to_play')];
    await open('/profile');
    expect(screen.getByTestId(`stadium-want-to-play-${LONE}`)).toBeTruthy();
    // A verified check-in: the server trigger (saved_courts_mark_played) drops the
    // want-to-play row, and submitCheckin invalidates the checkins topic.
    await act(async () => {
      mockDb.rows = mockDb.rows.filter((r) => !(r.court_id === LONE && r.kind === 'want_to_play'));
      invalidate('checkins');
    });
    expect(screen.queryByTestId(`stadium-want-to-play-${LONE}`)).toBeNull();
    expect(screen.getByTestId(`stadium-want-to-play-${BUBBLE}`)).toBeTruthy();
    expect(screen.getByTestId(`stadium-favorite-${LONE}`)).toBeTruthy();
  });
});
