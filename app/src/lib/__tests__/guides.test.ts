import type { CourtPrice } from '@/lib/courts/access';
import type { CourtHours } from '@/lib/hits/planner';
import {
  GUIDE_FILTER,
  GUIDE_SELECT,
  guideCourtFromRow,
  loadGuideCourts,
  type GuideRow,
} from '@/lib/guides/api';
import {
  bubblesThisWinter,
  buildGuide,
  buildGuides,
  cheapestHour,
  cheapestIndoorHour,
  clayInNewYork,
  courtsWithLights,
  daysUntil,
  GUIDE_IDS,
  inSeasonOn,
  newYorkClock,
  openNow,
  outdoorLightsEmptyLine,
  type GuideCourt,
} from '@/lib/guides/guides';

const mockSupabase: { value: unknown } = { value: null };
jest.mock('@/lib/supabase', () => ({ getSupabase: () => mockSupabase.value }));

/** Wednesday Dec 16 2026, 5:30 pm in New York: indoor season, after dark. */
const NOW = new Date('2026-12-16T22:30:00Z');
const EVERY_DAY = (o: string, c: string): CourtHours =>
  Object.fromEntries(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].map((d) => [d, [[o, c]]])) as CourtHours;

let n = 0;
function court(over: Partial<GuideCourt> = {}): GuideCourt {
  n += 1;
  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    name: `Court ${n}`,
    courtCount: 4,
    surfaces: ['hard'],
    indoor: true,
    lit: true,
    access: 'pay_and_play',
    status: 'open',
    reviewStatus: 'approved',
    borough: 'Manhattan',
    sourceName: 'paume_curated',
    sourceLicense: 'CC0',
    seasonOpenMd: null,
    seasonCloseMd: null,
    venueId: null,
    venueName: null,
    hours: null,
    prices: [],
    ...over,
  };
}

function price(over: Partial<CourtPrice> = {}): CourtPrice {
  return {
    kind: 'court_time',
    label: 'Non-members',
    amountCents: 6000,
    maxCents: null,
    unit: 'hour',
    note: null,
    url: null,
    sourceUrl: 'https://example.com/prices',
    checkedOn: '2026-12-12',
    ...over,
  };
}

const bubble = (over: Partial<GuideCourt> = {}) => court({ seasonOpenMd: 1015, seasonCloseMd: 415, ...over });
const parksOutdoor = (over: Partial<GuideCourt> = {}) =>
  court({ indoor: false, sourceName: 'nyc_parks', access: 'permit', seasonOpenMd: 407, seasonCloseMd: 1118, ...over });

describe('seasons and the clock', () => {
  it('reads seasons that wrap the new year', () => {
    expect(inSeasonOn({ seasonOpenMd: 1015, seasonCloseMd: 415 }, 1216)).toBe(true);
    expect(inSeasonOn({ seasonOpenMd: 1015, seasonCloseMd: 415 }, 110)).toBe(true);
    expect(inSeasonOn({ seasonOpenMd: 1015, seasonCloseMd: 415 }, 601)).toBe(false);
    expect(inSeasonOn({ seasonOpenMd: 407, seasonCloseMd: 1118 }, 1216)).toBe(false);
    expect(inSeasonOn({ seasonOpenMd: null, seasonCloseMd: null }, 1216)).toBe(true);
  });

  it('counts days forward across the year end', () => {
    expect(daysUntil(1216, 1220)).toBe(4);
    expect(daysUntil(1216, 115)).toBe(30);
    expect(daysUntil(1216, 1216)).toBe(0);
  });

  it('uses New York time whatever the phone says', () => {
    expect(newYorkClock(NOW)).toEqual({ dow: 3, minutes: 17 * 60 + 30 });
  });

  it('knows whether listed hours have a court open now, including past midnight', () => {
    expect(openNow(null, NOW)).toBeNull();
    expect(openNow(EVERY_DAY('07:00', '23:00'), NOW)).toEqual({ open: true, until: 23 * 60 });
    expect(openNow(EVERY_DAY('06:00', '12:00'), NOW)).toEqual({ open: false, until: null });
    // 1:30 am Thursday: Wednesday's 18:00 to 02:00 still runs.
    const late = new Date('2026-12-17T06:30:00Z');
    expect(openNow({ wed: [['18:00', '02:00']] }, late)).toEqual({ open: true, until: 120 });
    expect(openNow({ wed: [['18:00', '01:00']] }, late)).toEqual({ open: false, until: null });
  });
});

describe('Bubbles open this winter', () => {
  it('lists bubbles in season or opening soon, by borough in a fixed order, one per venue', () => {
    const courts = [
      bubble({ name: 'Queens bubble', borough: 'Queens' }),
      bubble({ name: 'Bronx bubble', borough: 'Bronx' }),
      bubble({ name: 'Soon bubble', borough: 'Manhattan', seasonOpenMd: 105, seasonCloseMd: 331 }),
      bubble({ name: 'Spring only', borough: 'Manhattan', seasonOpenMd: 301, seasonCloseMd: 331 }),
      bubble({ name: 'Closed bubble', borough: 'Manhattan', status: 'closed' }),
      bubble({ name: 'Private bubble', borough: 'Manhattan', access: 'private' }),
      bubble({ name: 'Twin bubble row', borough: 'Brooklyn', venueId: 'v1', venueName: 'McCarren Park' }),
      parksOutdoor({ name: 'Twin outdoor row', borough: 'Brooklyn', venueId: 'v1', venueName: 'McCarren Park' }),
      court({ name: 'Year-round indoor', borough: 'Manhattan' }),
      bubble({ name: 'Nowhere bubble', borough: null }),
    ];
    const sections = bubblesThisWinter(courts, NOW);
    expect(sections.map((s) => s.title)).toEqual(['Manhattan', 'Brooklyn', 'Queens', 'The Bronx', 'Borough not listed']);
    expect(sections[0].entries.map((e) => [e.name, e.open])).toEqual([['Soon bubble', 'Opens for the winter Jan 5']]);
    // The venue's name, one entry for the venue, linking to the bubble row.
    expect(sections[1].entries).toHaveLength(1);
    expect(sections[1].entries[0].name).toBe('McCarren Park');
    expect(sections[1].entries[0].courtId).toBe(courts[6].id);
    expect(sections[2].entries[0].open).toBe('Open today, season ends Apr 15');
    const names = sections.flatMap((s) => s.entries.map((e) => e.name));
    expect(names).not.toEqual(expect.arrayContaining(['Spring only']));
    expect(names.join()).not.toMatch(/Closed bubble|Private bubble|Year-round indoor|Twin outdoor/);
  });

  it('says plainly when there is none', () => {
    const g = buildGuide('bubbles', [parksOutdoor()], NOW);
    expect(g.count).toBe(0);
    expect(g.sections[0].empty).toBe('No bubble in the catalog is open or opening soon.');
  });
});

describe('The cheapest indoor hour', () => {
  it('ranks indoor venues by their lowest hourly price open to anyone', () => {
    const cheap = court({ name: 'Cheap', prices: [price({ amountCents: 4000, label: 'Off-peak' }), price({ amountCents: 9000 })] });
    const members = court({ name: 'Members rate', prices: [price({ amountCents: 1000, label: 'Members' }), price({ amountCents: 8000 })] });
    const monthly = court({ name: 'Monthly only', prices: [price({ amountCents: 500, unit: 'month', kind: 'membership' })] });
    const outdoor = parksOutdoor({ name: 'Outdoor', prices: [price({ amountCents: 100 })] });
    const closed = court({ name: 'Closed', status: 'closed', prices: [price({ amountCents: 200 })] });
    const offSeason = bubble({ name: 'Bubble in spring', seasonOpenMd: 301, seasonCloseMd: 331, prices: [price({ amountCents: 300 })] });
    const twinA = bubble({ name: 'Twin A', venueId: 'v2', venueName: 'Twin venue', prices: [price({ amountCents: 7000 })] });
    const twinB = court({ name: 'Twin B', venueId: 'v2', venueName: 'Twin venue', prices: [price({ amountCents: 5000 })] });
    const r = cheapestIndoorHour([members, cheap, monthly, outdoor, closed, offSeason, twinA, twinB], NOW);
    expect(r.entries.map((e) => [e.name, e.price])).toEqual([
      ['Cheap', '$40 an hour, off-peak'],
      ['Twin venue', '$50 an hour, non-members'],
      ['Members rate', '$80 an hour, non-members'],
    ]);
    expect(r.entries[1].courtId).toBe(twinB.id);
  });

  it('keeps to the limit and names where prices came from', () => {
    const courts = Array.from({ length: 14 }, (_, i) => court({ prices: [price({ amountCents: 3000 + i * 100 })] }));
    const g = buildGuide('cheapest-indoor', courts, NOW);
    expect(g.count).toBe(10);
    expect(g.blurb).toBe('From $30 an hour, lowest first');
    expect(g.note).toBe("Prices are each venue's published rates, last checked Dec 12. Confirm with the venue before you book.");
  });

  it('a free hour reads Free, and restricted rates never set the price', () => {
    expect(cheapestHour([price({ amountCents: 0, label: 'Seniors 62 and up' })])).toBeNull();
    const free = cheapestIndoorHour([court({ prices: [price({ amountCents: 0, label: 'Weekday mornings' })] })], NOW);
    expect(free.entries[0].price).toBe('Free, weekday mornings');
  });
});

describe('Courts with lights', () => {
  it('lists lit outdoor and indoor courts open now, with closing time when hours are listed', () => {
    const late = court({ name: 'Open late', hours: EVERY_DAY('07:00', '23:00') });
    const morning = court({ name: 'Mornings only', hours: EVERY_DAY('06:00', '12:00') });
    const noHours = court({ name: 'No hours listed' });
    const unconfirmed = court({ name: 'Unconfirmed', status: 'unknown' });
    const litYearRound = court({ name: 'Lit outdoor club', indoor: false, lit: true, access: 'members' });
    const darkOutdoor = court({ name: 'Dark outdoor', indoor: false, lit: false });
    const parksLit = parksOutdoor({ name: 'Parks lit', lit: true });
    const r = courtsWithLights([late, morning, noHours, unconfirmed, litYearRound, darkOutdoor, parksLit], NOW);
    expect(r.indoor.map((e) => [e.name, e.open])).toEqual([
      ['No hours listed', 'Open today, year round'],
      ['Open late', 'Open now, until 11:00 pm'],
    ]);
    expect(r.outdoor.map((e) => e.name)).toEqual(['Lit outdoor club']);
    expect(r.outdoorClosed).toEqual({ count: 1, reopens: 407 });
  });

  it('in winter says why no outdoor court with lights is listed', () => {
    const g = buildGuide('lights', [parksOutdoor({ lit: true }), parksOutdoor({ lit: true })], NOW);
    expect(g.sections[0].entries).toEqual([]);
    expect(g.sections[0].empty).toBe(
      'No outdoor court with lights is open now. 2 outdoor places with lights are closed for the season, the first reopening Apr 7.',
    );
    expect(outdoorLightsEmptyLine({ count: 0, reopens: null })).toBe('No outdoor court with lights is open now.');
  });
});

describe('Clay in New York', () => {
  it('lists red and green clay, open first, then closed for the season with the day it reopens', () => {
    const indoorClay = court({ name: 'Indoor clay', surfaces: ['clay'] });
    const parksClay = parksOutdoor({ name: 'Parks green clay', surfaces: ['green_clay', 'hard'] });
    const hard = court({ name: 'Hard only' });
    const r = clayInNewYork([parksClay, hard, indoorClay], NOW);
    expect(r.open.map((e) => e.name)).toEqual(['Indoor clay']);
    expect(r.closed.map((e) => [e.name, e.open])).toEqual([['Parks green clay', 'Closed for the season, reopens Apr 7']]);
    expect(r.closed[0].surface).toBe('green_clay');
  });
});

describe('guide copy', () => {
  const courts = [bubble(), court({ prices: [price()] }), parksOutdoor({ lit: true, surfaces: ['clay'] })];
  it.each(GUIDE_IDS)('%s is plain: no em dashes, no period in the title, no hype', (id) => {
    const g = buildGuide(id, courts, NOW);
    const all = [g.title, g.blurb, g.intro, g.note ?? '', ...g.sections.flatMap((s) => [s.title ?? '', s.empty ?? ''])].join(' ');
    expect(all).not.toMatch(/\u2014|\u2013/);
    expect(g.title).not.toMatch(/\.$/);
    expect(all).not.toMatch(/\b(best|amazing|ultimate|must|hidden gem|perfect)\b/i);
  });

  it('carries the OpenStreetMap credit for OSM rows', () => {
    const g = buildGuide('lights', [court({ sourceLicense: 'ODbL-1.0', sourceName: 'osm' })], NOW);
    expect(g.credits).toContain('© OpenStreetMap contributors, ODbL');
  });

  it('builds all four guides', () => {
    expect(buildGuides(courts, NOW).map((g) => g.id)).toEqual(['bubbles', 'cheapest-indoor', 'lights', 'clay']);
  });
});

describe('reading the catalog', () => {
  const row: GuideRow = {
    id: '00000000-0000-4000-8000-0000000000aa',
    name: 'McCarren bubble',
    court_count: 6,
    surfaces: ['hard'],
    indoor: true,
    lit: true,
    access: 'pay_and_play',
    status: 'open',
    review_status: 'approved',
    borough: 'Brooklyn',
    season_open_md: 1015,
    season_close_md: 415,
    hours: { mon: [['07:00', '23:00']] },
    source_name: 'paume_curated',
    source_license: 'CC0',
    venue_id: 'v1',
    venues: { name: 'McCarren Park' },
    court_prices: [
      { position: 1, kind: 'court_time', label: 'Prime', amount_cents: 9000, unit: 'hour', source_url: 'https://x.com/p', checked_on: '2026-12-01' },
      { position: 2, kind: 'court_time', label: 'Bad', amount_cents: -1, unit: 'hour', source_url: 'https://x.com/p', checked_on: '2026-12-01' },
    ],
  };

  it('maps a row with its venue name and only well-formed prices', () => {
    const c = guideCourtFromRow(row);
    expect(c.venueName).toBe('McCarren Park');
    expect(c.prices.map((p) => p.label)).toEqual(['Prime']);
    expect(c.hours).toEqual({ mon: [['07:00', '23:00']] });
  });

  it('asks for lit, indoor and clay rows only, never a location, and drops anything private', async () => {
    const calls: unknown[][] = [];
    const chain = {
      select: (...a: unknown[]) => (calls.push(['select', ...a]), chain),
      or: (...a: unknown[]) => (calls.push(['or', ...a]), chain),
      order: (...a: unknown[]) => (calls.push(['order', ...a]), chain),
      limit: async (...a: unknown[]) => {
        calls.push(['limit', ...a]);
        return { data: [row, { ...row, id: 'p', access: 'private' }], error: null };
      },
    };
    mockSupabase.value = { from: (t: string) => (calls.push(['from', t]), chain) };
    const r = await loadGuideCourts();
    expect(r.source).toBe('supabase');
    expect(r.courts.map((c) => c.id)).toEqual([row.id]);
    expect(calls[0]).toEqual(['from', 'courts']);
    expect(calls).toContainEqual(['or', GUIDE_FILTER]);
    expect(GUIDE_SELECT).not.toMatch(/location|latitude|longitude|address|geofence/);
    mockSupabase.value = null;
  });

  it('throws on a failed read so the screen can offer Try again', async () => {
    const chain = { select: () => chain, or: () => chain, order: () => chain, limit: async () => ({ data: null, error: { message: 'boom' } }) };
    mockSupabase.value = { from: () => chain };
    await expect(loadGuideCourts()).rejects.toThrow('guides read failed: boom');
    mockSupabase.value = null;
  });

  it('falls back to the sample catalog without a backend', async () => {
    const r = await loadGuideCourts();
    expect(r.source).toBe('sample');
    expect(r.courts.length).toBeGreaterThan(0);
  });
});
