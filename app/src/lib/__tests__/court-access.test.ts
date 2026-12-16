import {
  accessHeadline,
  accessLinks,
  formatCheckedOn,
  formatDollars,
  formatPrice,
  priceParts,
  pricesSourceLine,
  toCourtAccess,
  type CourtAccessRow,
} from '@/lib/courts/access';
import { courtOpenLine } from '@/lib/courts/describe';
import { countText, courtFacts, factsDetailLine, factsLabel, surfaceText } from '@/lib/courts/facts';

jest.mock('@/lib/supabase', () => ({ getSupabase: () => null }));

const PARKS_RULES = 'https://www.nycgovparks.org/rules/section-2-09';
const row: CourtAccessRow = {
  operator: 'NYC Parks',
  address: ' Cross Island Parkway ',
  website_url: 'http://insecure.example.org',
  access_note: 'Each player needs a Parks permit.',
  access_checked_on: '2026-12-15',
  court_prices: [
    { position: 1, kind: 'permit', label: 'Single play permit', amount_cents: 1500, max_cents: null, unit: 'visit', note: null, url: null, source_url: PARKS_RULES, checked_on: '2026-12-15' },
    { position: 0, kind: 'permit', label: 'Season permit, adults 18 to 61', amount_cents: 10000, max_cents: null, unit: 'season', note: '$90 with IDNYC', url: 'https://www.nycgovparks.org/permits/tennis-permits/apply', source_url: PARKS_RULES, checked_on: '2026-12-15' },
    // Malformed rows never render: no source, unknown kind, http source.
    { position: 2, kind: 'permit', label: 'No source', amount_cents: 100, unit: 'visit', source_url: undefined, checked_on: '2026-12-15' },
    { position: 3, kind: 'bribe', label: 'Odd', amount_cents: 100, unit: 'visit', source_url: PARKS_RULES, checked_on: '2026-12-15' },
    { position: 4, kind: 'other', label: 'Plain http', amount_cents: 100, unit: 'visit', source_url: 'http://x.org/a', checked_on: '2026-12-15' },
  ],
};

describe('court access', () => {
  it('maps the server row in display order, keeping only well-formed prices and https links', () => {
    const info = toCourtAccess(row)!;
    expect(info.operator).toBe('NYC Parks');
    expect(info.address).toBe('Cross Island Parkway');
    expect(info.websiteUrl).toBeNull();
    expect(info.prices.map((p) => p.label)).toEqual(['Season permit, adults 18 to 61', 'Single play permit']);
    expect(info.prices[0]).toMatchObject({ amountCents: 10000, unit: 'season', note: '$90 with IDNYC', sourceUrl: PARKS_RULES });
    expect(toCourtAccess(null)).toBeNull();
    expect(toCourtAccess({})!.prices).toEqual([]);
  });

  it('formats prices as a player reads them', () => {
    expect(formatDollars(10000)).toBe('$100');
    expect(formatDollars(4410)).toBe('$44.10');
    expect(formatDollars(237000)).toBe('$2,370');
    expect(formatPrice({ amountCents: 10000, maxCents: null, unit: 'season' })).toBe('$100 a season');
    expect(formatPrice({ amountCents: 7900, maxCents: 26300, unit: 'hour' })).toBe('$79 to $263 an hour');
    expect(formatPrice({ amountCents: 75000, maxCents: null, unit: 'one_time' })).toBe('$750 one time');
  });

  it('splits a price into the figure and its unit for the price panel', () => {
    expect(priceParts({ amountCents: 7900, maxCents: 26300, unit: 'hour' })).toEqual({ amount: '$79 to $263', unit: 'an hour' });
    expect(priceParts({ amountCents: 4410, maxCents: null, unit: 'visit' })).toEqual({ amount: '$44.10', unit: 'a visit' });
  });

  it('leads with the rule for each kind of court', () => {
    expect(accessHeadline({ access: 'permit' }, 'NYC Parks')).toBe('NYC Parks permit needed in season');
    expect(accessHeadline({ access: 'permit' }, null)).toBe('Permit needed');
    expect(accessHeadline({ access: 'pay_and_play' }, 'Advantage Tennis Clubs')).toBe('Anyone can book and pay');
    expect(accessHeadline({ access: 'members' }, null)).toBe('Members and their guests');
    expect(accessHeadline({ access: 'public' }, null)).toBe('Free and open to everyone');
    expect(accessHeadline({ access: 'unknown' }, null)).toBe('Access not confirmed yet');
  });

  it('lists booking first, then buy or reserve links, then the website, one per address', () => {
    const info = toCourtAccess({
      website_url: 'https://club.example.org',
      court_prices: [
        { position: 0, kind: 'permit', label: 'Season', amount_cents: 10000, unit: 'season', url: 'https://parks.example.org/buy', source_url: PARKS_RULES, checked_on: '2026-12-15' },
        { position: 1, kind: 'permit', label: 'Seniors', amount_cents: 2000, unit: 'season', url: 'https://parks.example.org/buy', source_url: PARKS_RULES, checked_on: '2026-12-15' },
        { position: 2, kind: 'court_time', label: 'Reserve', amount_cents: 1500, unit: 'hour', url: 'https://parks.example.org/reserve', source_url: PARKS_RULES, checked_on: '2026-12-15' },
      ],
    })!;
    expect(accessLinks({ bookingUrl: 'https://club.example.org/book' }, info)).toEqual([
      { label: 'Book a court', url: 'https://club.example.org/book' },
      { label: 'Buy a permit', url: 'https://parks.example.org/buy' },
      { label: 'Reserve a court', url: 'https://parks.example.org/reserve' },
      { label: 'Venue website', url: 'https://club.example.org' },
    ]);
    expect(accessLinks({ bookingUrl: 'javascript:alert(1)' }, { websiteUrl: null, prices: [] })).toEqual([]);
  });

  it('always says where prices came from and when', () => {
    const info = toCourtAccess(row)!;
    expect(pricesSourceLine(info.prices)).toBe(
      'Prices from nycgovparks.org, checked December 15, 2026. Confirm with the venue before you go.',
    );
    const mixed = [...info.prices, { ...info.prices[0], sourceUrl: 'https://club.example.org/rates', checkedOn: '2026-12-10' }];
    expect(pricesSourceLine(mixed)).toMatch(/^Prices from the venue's own pages, checked December 15, 2026/);
    expect(pricesSourceLine([])).toBeNull();
    expect(formatCheckedOn('2027-03-01')).toBe('March 1, 2027');
  });
});

it('the court page status line only speaks up when a court is not simply open', () => {
  expect(courtOpenLine({ status: 'open', inSeason: true })).toBeNull();
  expect(courtOpenLine({ status: 'closed', inSeason: true })).toBe('Closed');
  expect(courtOpenLine({ status: 'open', inSeason: false })).toBe('Out of season, nets may be down');
  expect(courtOpenLine({ status: 'unknown', inSeason: true })).toBe('Opening hours not confirmed');
});

describe('court facts', () => {
  it('breaks out count and surface so screens can set them large', () => {
    const f = courtFacts({ courtCount: 26, surfaces: ['green_clay', 'hard'], indoor: false, lit: true });
    expect(countText(f)).toBe('26 courts');
    expect(surfaceText(f)).toBe('Green clay and hard');
    expect(f.surface).toBe('green_clay');
    expect(f.setting).toBe('Outdoor');
    expect(factsLabel(f)).toBe('26 courts, green clay and hard, outdoor, lights');
    expect(factsDetailLine(f, '0.4 mi')).toBe('Lights, 0.4 mi');
  });

  it('says what is not confirmed instead of guessing', () => {
    const f = courtFacts({ courtCount: null, surfaces: ['unknown'], indoor: null, lit: null });
    expect(countText(f)).toBeNull();
    expect(surfaceText(f)).toBeNull();
    expect(f.surface).toBeNull();
    expect(factsLabel(f)).toBe('Court count not confirmed, surface not confirmed');
    expect(factsDetailLine(f, null)).toBe('');
    expect(countText(courtFacts({ courtCount: 1, surfaces: ['hard'], indoor: true, lit: true }))).toBe('1 court');
    expect(factsDetailLine(courtFacts({ courtCount: 1, surfaces: ['hard'], indoor: true, lit: true }), null)).toBe('Indoor, lights');
  });
});
