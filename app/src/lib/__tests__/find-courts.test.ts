import { act, renderHook } from '@testing-library/react-native';

import { FIND_DELAY_MS, useFindCourts } from '@/hooks/use-find-courts';
import { courtListOpenLine, courtSourceLabel, monthDayLabel } from '@/lib/courts/describe';
import { applyCourtFilters, filterKey, toFindFilters, type CourtFilter } from '@/lib/courts/filters';
import { FALLBACK_ROWS, findCourts, findLocal, nothingNearbyLine, type FindResult } from '@/lib/courts/find';
import type { Court, LatLng } from '@/lib/courts/types';
import { formatDistanceFor } from '@/lib/geo/format';

const mockRpc = jest.fn();
const mockClient: { value: unknown } = { value: null };
jest.mock('@/lib/supabase', () => ({ getSupabase: () => mockClient.value }));

const CENTRAL_PARK: LatLng = { latitude: 40.7812, longitude: -73.9665 };

const court = (id: string, at: LatLng, over: Partial<Court> = {}): Court => ({
  id,
  name: `Court ${id}`,
  location: at,
  courtCount: 4,
  surfaces: ['hard'],
  indoor: false,
  lit: true,
  access: 'permit',
  status: 'open',
  reviewStatus: 'approved',
  inSeason: true,
  borough: 'Manhattan',
  bookingUrl: null,
  sourceName: 'nyc_parks',
  sourceUrl: null,
  sourceLicense: 'NYC Open Data',
  ...over,
});

const set = (...f: CourtFilter[]) => new Set<CourtFilter>(f);

const catalog: Court[] = [
  court('sutton', { latitude: 40.759, longitude: -73.959 }, { surfaces: ['clay'], indoor: true, access: 'pay_and_play', name: 'Sutton East' }),
  court('cp', { latitude: 40.7896, longitude: -73.9621 }, { surfaces: ['green_clay', 'hard'], lit: false, inSeason: false }),
  court('closed', { latitude: 40.796, longitude: -73.976 }, { status: 'closed' }),
  court('westside', { latitude: 40.719, longitude: -73.846 }, { surfaces: ['grass'], access: 'members', name: 'West Side Tennis Club' }),
  court('private-grass', { latitude: 40.7813, longitude: -73.9666 }, { surfaces: ['grass'], access: 'private' }),
  court('rejected-grass', { latitude: 40.7814, longitude: -73.9667 }, { surfaces: ['grass'], reviewStatus: 'rejected' }),
];

describe('filters as find_courts arguments', () => {
  it('expands surface families and groups access, null meaning any', () => {
    expect(toFindFilters(set())).toEqual({ surfaces: null, indoor: null, lit: null, access: null, openToday: false });
    expect(toFindFilters(set('clay', 'grass', 'indoor', 'lights', 'public', 'paid', 'open'))).toEqual({
      surfaces: ['clay', 'green_clay', 'grass', 'artificial_grass'],
      indoor: true,
      lit: true,
      access: ['public', 'permit', 'pay_and_play'],
      openToday: true,
    });
    expect(toFindFilters(set('members')).access).toEqual(['members']);
  });

  it('keys a filter set the same whatever the order', () => {
    expect(filterKey(set('lights', 'clay'))).toBe(filterKey(set('clay', 'lights')));
    expect(filterKey(set())).toBe('');
  });

  it('applies open today, access and indoor to loaded courts too', () => {
    const ids = (f: Set<CourtFilter>) => applyCourtFilters(catalog, f, '').map((c) => c.id);
    expect(ids(set('open'))).toEqual(['sutton', 'westside', 'private-grass', 'rejected-grass']);
    expect(ids(set('paid'))).toEqual(['sutton']);
    expect(ids(set('public', 'members'))).toEqual(['cp', 'closed', 'westside', 'rejected-grass']);
    expect(ids(set('indoor', 'clay'))).toEqual(['sutton']);
  });
});

describe('findLocal (mirror of find_courts)', () => {
  it('returns matches within 10 km, nearest first, never a hidden court', () => {
    const r = findLocal(catalog, CENTRAL_PARK, set('clay'));
    expect(r.beyond).toBe(false);
    expect(r.courts.map((c) => c.id)).toEqual(['cp', 'sutton']);
  });

  it('with nothing near, returns the nearest matches beyond the radius', () => {
    const r = findLocal(catalog, CENTRAL_PARK, set('grass'));
    expect(r.beyond).toBe(true);
    expect(r.courts.map((c) => c.id)).toEqual(['westside']);
    expect(r.courts[0].distanceM).toBeGreaterThan(11_000);
    const many = Array.from({ length: 5 }, (_, i) => court(`far${i}`, { latitude: 41 + i / 100, longitude: -74 }));
    expect(findLocal(many, CENTRAL_PARK, set()).courts).toHaveLength(FALLBACK_ROWS);
  });

  it('returns nothing for a bad center or no match anywhere', () => {
    expect(findLocal(catalog, { latitude: 91, longitude: 0 }, set())).toEqual({ courts: [], beyond: false });
    expect(findLocal(catalog, CENTRAL_PARK, set('grass', 'indoor'))).toEqual({ courts: [], beyond: false });
  });
});

describe('findCourts', () => {
  afterEach(() => {
    mockClient.value = null;
    mockRpc.mockReset();
  });

  const row = (id: string, over: Record<string, unknown> = {}) => ({
    id,
    name: 'West Side Tennis Club',
    latitude: 40.719,
    longitude: -73.846,
    court_count: 10,
    surfaces: ['grass'],
    indoor: false,
    lit: false,
    access: 'members',
    status: 'open',
    review_status: 'approved',
    in_season: true,
    borough: 'Queens',
    booking_url: null,
    source_name: 'paume_curated',
    source_url: null,
    source_license: 'ODbL-1.0',
    distance_m: 12_500,
    season_open_md: null,
    season_close_md: null,
    beyond_radius: true,
    ...over,
  });

  it('sends the coarsened center and the filters, and marks the fallback', async () => {
    mockClient.value = { rpc: mockRpc };
    mockRpc.mockResolvedValue({ data: [row('w'), row('p', { access: 'private' })], error: null });
    const r = await findCourts({ latitude: 40.781234, longitude: -73.966789 }, set('grass', 'members'));
    expect(mockRpc).toHaveBeenCalledWith('find_courts', {
      lat: 40.781,
      lng: -73.967,
      radius_m: 10_000,
      p_surfaces: ['grass', 'artificial_grass'],
      p_indoor: null,
      p_lit: null,
      p_access: ['members'],
      p_open_today: false,
      p_limit: 100,
    });
    // Defense in depth: a private row never renders.
    expect(r.courts.map((c) => c.id)).toEqual(['w']);
    expect(r.beyond).toBe(true);
    expect(r.courts[0].seasonOpenMd).toBeNull();
    expect(r.source).toBe('supabase');
  });

  it('matches inside the radius are not a fallback, and errors throw', async () => {
    mockClient.value = { rpc: mockRpc };
    mockRpc.mockResolvedValueOnce({ data: [row('w', { beyond_radius: false })], error: null });
    expect((await findCourts(CENTRAL_PARK, set())).beyond).toBe(false);
    mockRpc.mockResolvedValueOnce({ data: [], error: null });
    expect(await findCourts(CENTRAL_PARK, set('grass'))).toEqual({ courts: [], beyond: false, source: 'supabase' });
    mockRpc.mockResolvedValueOnce({ data: null, error: { message: 'boom' } });
    await expect(findCourts(CENTRAL_PARK, set())).rejects.toThrow(/boom/);
  });

  it('uses the sample catalog without a backend', async () => {
    const r = await findCourts(CENTRAL_PARK, set('indoor'));
    expect(r.source).toBe('sample');
    expect(mockRpc).not.toHaveBeenCalled();
  });
});

describe('nothingNearbyLine', () => {
  const mi = (m: number) => formatDistanceFor(m, 'us');
  const far: FindResult = {
    courts: [{ ...catalog[3], distanceM: 12_500 }],
    beyond: true,
    source: 'supabase',
  };

  it('names the nearest match and its distance instead of a blank list', () => {
    expect(nothingNearbyLine(far, mi, true)).toBe('Nothing that matches within 6.2 mi. Nearest: West Side Tennis Club, 7.8 mi');
    expect(nothingNearbyLine(far, (m) => formatDistanceFor(m, 'metric'), true)).toBe(
      'Nothing that matches within 10.0 km. Nearest: West Side Tennis Club, 12.5 km',
    );
  });

  it('says when no court matches anywhere, and nothing when there are matches', () => {
    expect(nothingNearbyLine({ courts: [], beyond: false }, mi, true)).toMatch(/matches these filters\. Try fewer filters/);
    expect(nothingNearbyLine({ courts: [{ ...catalog[0], distanceM: 2_500 }], beyond: false }, mi, true)).toBeNull();
    expect(nothingNearbyLine(null, mi, true)).toBeNull();
  });
});

describe('useFindCourts', () => {
  it('asks once the view settles, only with a filter on, and again for a new filter', async () => {
    const find = jest.fn(async (_at: LatLng, filters: ReadonlySet<CourtFilter>) => ({
      ...findLocal(catalog, CENTRAL_PARK, filters),
      source: 'sample' as const,
    }));
    const { result, rerender } = await renderHook(
      ({ filters, on }: { filters: Set<CourtFilter>; on: boolean }) => useFindCourts(CENTRAL_PARK, filters, on, find),
      { initialProps: { filters: set(), on: false } },
    );
    expect(result.current.result).toBeNull();
    expect(find).not.toHaveBeenCalled();

    await rerender({ filters: set('grass'), on: true });
    expect(result.current.loading).toBe(true);
    await act(async () => {
      await new Promise((r) => setTimeout(r, FIND_DELAY_MS + 50));
    });
    expect(find).toHaveBeenCalledTimes(1);
    expect(find.mock.calls[0][0]).toEqual({ latitude: 40.781, longitude: -73.966 }); // coarsened
    expect(result.current.loading).toBe(false);
    expect(result.current.result?.beyond).toBe(true);

    await rerender({ filters: set('clay'), on: true });
    expect(result.current.loading).toBe(true);
    await act(async () => {
      await new Promise((r) => setTimeout(r, FIND_DELAY_MS + 50));
    });
    expect(result.current.result?.courts.map((c) => c.id)).toEqual(['cp', 'sutton']);
  });
});

describe('list row lines', () => {
  it('says open today, the season, or when it reopens, from the catalog fields', () => {
    expect(monthDayLabel(407)).toBe('Apr 7');
    expect(monthDayLabel(1118)).toBe('Nov 18');
    const base = { status: 'open' as const, inSeason: true, sourceName: 'paume_curated' };
    expect(courtListOpenLine({ ...base, seasonOpenMd: null, seasonCloseMd: null })).toBe('Open today, year round');
    expect(courtListOpenLine({ ...base, seasonOpenMd: 1015, seasonCloseMd: 427 })).toBe('Open today, season ends Apr 27');
    expect(courtListOpenLine({ ...base, inSeason: false, seasonOpenMd: 407, seasonCloseMd: 1118 })).toBe(
      'Closed for the season, reopens Apr 7',
    );
    // A Parks row loaded without its season (nearby_courts) uses the Parks season.
    expect(courtListOpenLine({ ...base, sourceName: 'nyc_parks', inSeason: false })).toBe(
      'Closed for the season, reopens Apr 7',
    );
    expect(courtListOpenLine({ ...base, inSeason: false })).toBe('Closed for the season');
    expect(courtListOpenLine({ ...base, status: 'closed' })).toBe('Closed');
    expect(courtListOpenLine({ ...base, status: 'unknown' })).toBe('Opening hours not confirmed');
  });

  it('labels the source, with the OpenStreetMap credit on every OSM row', () => {
    expect(courtSourceLabel({ sourceName: 'nyc_parks', sourceLicense: 'NYC Open Data' })).toBe('NYC Parks');
    expect(courtSourceLabel({ sourceName: 'osm', sourceLicense: 'ODbL-1.0' })).toBe(
      'OpenStreetMap, © OpenStreetMap contributors',
    );
    expect(courtSourceLabel({ sourceName: 'paume_curated', sourceLicense: 'facts' })).toBe('Venue site');
    expect(courtSourceLabel({ sourceName: 'paume_curated', sourceLicense: 'ODbL-1.0' })).toBe(
      'Venue site, map © OpenStreetMap contributors',
    );
  });
});
