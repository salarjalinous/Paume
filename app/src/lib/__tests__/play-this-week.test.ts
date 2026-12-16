import type { CourtPrice } from '@/lib/courts/access';
import { filtersFromParam } from '@/lib/courts/filters';
import type { NearbyCourt } from '@/lib/courts/nearby';
import { isIndoorSeason, newYorkMonthDay, PLAY_LIMIT, playThisWeek } from '@/lib/home/courts';
import { bookLink, cheapestPriceLine, isRestrictedPrice, loadCourtPrices } from '@/lib/home/prices';
import { openTodayListHref } from '@/lib/navigation';

const mockClient: { rows: unknown[] | null; error: unknown; calls: unknown[][] } = { rows: [], error: null, calls: [] };
jest.mock('@/lib/supabase', () => ({
  getSupabase: () => ({
    from: (table: string) => ({
      select: (cols: string) => ({
        in: async (col: string, ids: string[]) => {
          mockClient.calls.push([table, cols, col, ids]);
          return { data: mockClient.rows, error: mockClient.error };
        },
      }),
    }),
  }),
}));

const court = (id: string, distanceM: number, extra: Partial<NearbyCourt> = {}): NearbyCourt => ({
  id,
  name: `Court ${id}`,
  location: { latitude: 40.74, longitude: -73.99 },
  courtCount: 6,
  surfaces: ['hard'],
  indoor: false,
  lit: false,
  access: 'public',
  status: 'open',
  reviewStatus: 'approved',
  inSeason: true,
  borough: 'Manhattan',
  bookingUrl: null,
  sourceName: 'nyc_parks',
  sourceUrl: null,
  sourceLicense: 'NYC Open Data',
  distanceM,
  ...extra,
});

const price = (p: Partial<CourtPrice>): CourtPrice => ({
  kind: 'court_time',
  label: 'Court time',
  amountCents: 5000,
  maxCents: null,
  unit: 'hour',
  note: null,
  url: null,
  sourceUrl: 'https://venue.example.com/rates',
  checkedOn: '2026-12-15',
  ...p,
});

describe('indoor season', () => {
  it('follows the NYC Parks outdoor season in New York time, whatever the phone zone', () => {
    // Apr 7 opens the season and Nov 18 is its last day.
    expect(isIndoorSeason(new Date('2027-04-06T16:00:00Z'))).toBe(true);
    expect(isIndoorSeason(new Date('2027-04-07T16:00:00Z'))).toBe(false);
    expect(isIndoorSeason(new Date('2027-11-18T16:00:00Z'))).toBe(false);
    expect(isIndoorSeason(new Date('2027-11-19T16:00:00Z'))).toBe(true);
    expect(isIndoorSeason(new Date('2027-01-10T16:00:00Z'))).toBe(true);
    // 1 am UTC on April 7 is still April 6 in New York.
    expect(newYorkMonthDay(new Date('2027-04-07T01:00:00Z'))).toBe(406);
  });
});

describe('play this week selection', () => {
  const JAN = new Date('2027-01-12T17:00:00Z');
  const JUNE = new Date('2027-06-12T16:00:00Z');

  it('lists at most PLAY_LIMIT venues, never private, removed, rejected, closed or out of season', () => {
    const courts = [
      ...Array.from({ length: 10 }, (_, i) => court(`open-${i}`, 1000 + i * 100, { indoor: true, access: 'pay_and_play' })),
      court('private', 10, { access: 'private' }),
      court('removed', 20, { status: 'removed' }),
      court('rejected', 30, { reviewStatus: 'rejected' }),
      court('closed', 40, { status: 'closed' }),
      court('resting', 50, { inSeason: false }),
    ];
    const list = playThisWeek(courts, JAN);
    expect(PLAY_LIMIT).toBeGreaterThanOrEqual(5);
    expect(PLAY_LIMIT).toBeLessThanOrEqual(8);
    expect(list.courts).toHaveLength(PLAY_LIMIT);
    expect(list.courts.every((c) => c.id.startsWith('open-'))).toBe(true);
    // Only the visible closed courts are counted as left out.
    expect(list.closer).toEqual({ closed: 1, outOfSeason: 1, withinM: 50 });
  });

  it('winter: indoor and bubbles first, then open outdoor courts, members clubs last', () => {
    const courts = [
      court('outdoor-open', 200, { access: 'public' }),
      court('club', 300, { access: 'members', indoor: true }),
      court('bubble', 1500, { access: 'pay_and_play', indoor: true }),
      court('indoor-unconfirmed', 800, { access: 'pay_and_play', indoor: true, status: 'unknown' }),
      court('indoor', 2500, { access: 'pay_and_play', indoor: true }),
    ];
    expect(playThisWeek(courts, JAN).courts.map((c) => c.id)).toEqual([
      'bubble',
      'indoor',
      'indoor-unconfirmed',
      'outdoor-open',
      'club',
    ]);
  });

  it('summer: courts anyone can use by open then distance, members clubs last', () => {
    const courts = [
      court('outdoor-open', 200, { access: 'public' }),
      court('club', 100, { access: 'members', indoor: true }),
      court('bubble', 1500, { access: 'pay_and_play', indoor: true }),
      court('park', 700, { access: 'permit' }),
      court('osm', 50, { status: 'unknown' }),
    ];
    expect(playThisWeek(courts, JUNE).courts.map((c) => c.id)).toEqual([
      'outdoor-open',
      'park',
      'bubble',
      'osm',
      'club',
    ]);
  });
});

describe('price line', () => {
  it('gives the cheapest court time anyone can buy, never a members, senior or junior rate', () => {
    const alleyPond = [
      price({ label: 'Online booking, off-peak to prime time', amountCents: 3800, maxCents: 6700 }),
      price({ label: 'Walk-in, off-peak to prime time', amountCents: 3600, maxCents: 5100 }),
      price({ label: 'Seniors, any time', amountCents: 3500 }),
    ];
    expect(cheapestPriceLine({ access: 'pay_and_play' }, alleyPond)).toBe('From $36 an hour');
    const sportime = [
      price({ label: 'Associates (non-members)', amountCents: 8200, maxCents: 12500 }),
      price({ label: 'Members', amountCents: 4900, maxCents: 8800 }),
      price({ kind: 'membership', label: 'Bronze membership, individual', amountCents: 12000, unit: 'month' }),
    ];
    expect(cheapestPriceLine({ access: 'members' }, sportime)).toBe('From $82 an hour');
    expect(cheapestPriceLine({ access: 'pay_and_play' }, [price({ amountCents: 11000 })])).toBe('$110 an hour');
  });

  it('NYC Parks: single play per visit, else the season permit', () => {
    const permits = [
      price({ kind: 'permit', label: 'Season permit, adults 18 to 61', amountCents: 10000, unit: 'season' }),
      price({ kind: 'permit', label: 'Season permit, seniors 62 and up', amountCents: 2000, unit: 'season' }),
      price({ kind: 'permit', label: 'Season permit, under 18', amountCents: 1000, unit: 'season' }),
      price({ kind: 'permit', label: 'Single play permit', amountCents: 1500, unit: 'visit' }),
    ];
    expect(cheapestPriceLine({ access: 'permit' }, permits)).toBe('$15 a visit');
    expect(cheapestPriceLine({ access: 'permit' }, permits.slice(0, 3))).toBe('Permit $100 a season');
  });

  it('memberships only, free, and nothing published', () => {
    const cityView = [
      price({ kind: 'membership', label: 'Peak tennis membership', amountCents: 42500, unit: 'month' }),
      price({ kind: 'membership', label: 'Padel plus off-peak tennis', amountCents: 35000, unit: 'month' }),
      price({ kind: 'membership', label: 'Yearly', amountCents: 300000, unit: 'year' }),
    ];
    expect(cheapestPriceLine({ access: 'members' }, cityView)).toBe('Membership from $350 a month');
    expect(cheapestPriceLine({ access: 'pay_and_play' }, [price({ amountCents: 0 })])).toBe('Free');
    expect(cheapestPriceLine({ access: 'pay_and_play' }, [])).toBe('Prices not published yet');
    // A free public court's access line already says "Public and free".
    expect(cheapestPriceLine({ access: 'public' }, [])).toBeNull();
    expect(cheapestPriceLine({ access: 'members' }, [])).toBeNull();
  });

  it('tells restricted rates apart', () => {
    expect(isRestrictedPrice({ label: 'Non-members, indoor' })).toBe(false);
    expect(isRestrictedPrice({ label: 'Members, indoor' })).toBe(true);
    expect(isRestrictedPrice({ label: 'Adults 62 and up, weekdays noon to 4 pm' })).toBe(true);
    expect(isRestrictedPrice({ label: 'Guest of an off-peak member' })).toBe(true);
  });
});

describe('book link', () => {
  it("prefers the venue's booking page, then a reservation page, https only", () => {
    expect(bookLink({ access: 'pay_and_play', bookingUrl: 'https://cunninghamtennis.com/book' }, [])).toEqual({
      label: 'Book a court',
      url: 'https://cunninghamtennis.com/book',
    });
    const parks = [price({ label: 'Reserve a court online', amountCents: 1500, url: 'https://www.nycgovparks.org/tennisreservation' })];
    expect(bookLink({ access: 'permit', bookingUrl: null }, parks)).toEqual({
      label: 'Reserve a court',
      url: 'https://www.nycgovparks.org/tennisreservation',
    });
    expect(bookLink({ access: 'pay_and_play', bookingUrl: 'http://insecure.example.com' }, [])).toBeNull();
  });

  it('gives no link at a members club that sells no court time to non-members', () => {
    const club = [price({ kind: 'membership', label: 'Membership', unit: 'year', amountCents: 68500 })];
    expect(bookLink({ access: 'members', bookingUrl: 'https://club.example.com/join' }, club)).toBeNull();
    const sportime = [price({ label: 'Associates (non-members)', amountCents: 8200 })];
    expect(bookLink({ access: 'members', bookingUrl: 'https://sportimeny.com/nyc' }, sportime)?.label).toBe('Book a court');
  });
});

describe('loading prices', () => {
  const A = '00000000-0000-4000-8000-000000000001';
  const B = '00000000-0000-4000-8000-000000000002';
  beforeEach(() => {
    mockClient.calls = [];
    mockClient.error = null;
  });

  it('asks once for every listed court and drops malformed prices', async () => {
    mockClient.rows = [
      { court_id: A, position: 1, kind: 'court_time', label: 'Weekends', amount_cents: 4400, max_cents: 9200, unit: 'hour', source_url: 'https://venue.example.com', checked_on: '2026-12-15' },
      { court_id: A, position: 0, kind: 'court_time', label: 'Weekdays', amount_cents: 4000, max_cents: null, unit: 'hour', source_url: 'https://venue.example.com', checked_on: '2026-12-15' },
      { court_id: B, position: 0, kind: 'court_time', label: 'No source', amount_cents: 100, unit: 'hour', source_url: 'http://x', checked_on: '2026-12-15' },
    ];
    const prices = await loadCourtPrices([A, B, A, 'not-a-uuid']);
    expect(mockClient.calls).toEqual([['court_prices', expect.stringContaining('amount_cents'), 'court_id', [A, B]]]);
    expect(prices.get(A)?.map((p) => p.label)).toEqual(['Weekdays', 'Weekends']);
    expect(prices.get(B)).toEqual([]);
  });

  it('returns nothing on an error, and asks nothing for no courts', async () => {
    mockClient.error = { message: 'boom' };
    expect((await loadCourtPrices([A])).size).toBe(0);
    mockClient.calls = [];
    expect((await loadCourtPrices([])).size).toBe(0);
    expect(mockClient.calls).toEqual([]);
  });
});

describe('see all', () => {
  it('opens the list with Open today on', () => {
    expect(openTodayListHref('k1')).toEqual({ pathname: '/', params: { view: 'list', filter: 'open', k: 'k1' } });
    expect([...filtersFromParam('open')]).toEqual(['open']);
    expect([...filtersFromParam('indoor,open,bogus')]).toEqual(['open', 'indoor']);
    expect([...filtersFromParam(undefined)]).toEqual([]);
    expect([...filtersFromParam(['open', 'clay'])]).toEqual(['open', 'clay']);
  });
});
