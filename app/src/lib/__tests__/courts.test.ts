import { clearCourtCacheForTests, findCourt, rememberCourts } from '@/lib/courts/cache';
import { courtStatusLine, sourceCredit } from '@/lib/courts/describe';
import { discoverCourts, NYC_CENTER } from '@/lib/courts/discover';
import { courtsToGeoJSON, markerSurface } from '@/lib/courts/geojson';
import { courtsInRange, IN_RANGE_HINT_M } from '@/lib/courts/in-range';
import { filterNearby, MAX_RADIUS_M, type NearbyCourt } from '@/lib/courts/nearby';
import { getNearbyCourts, rowToCourt, type NearbyCourtRow } from '@/lib/courts/repository';
import { SAMPLE_COURTS } from '@/lib/courts/sample-courts';
import { inSeason } from '@/lib/courts/season';
import { courtSummary, isVisibleCourt, scoresPointsToday, type Court } from '@/lib/courts/types';

const mockRpc = jest.fn();
const mockClient: { value: unknown } = { value: null };
jest.mock('@/lib/supabase', () => ({ getSupabase: () => mockClient.value }));

const court = (over: Partial<Court> = {}): Court => ({
  id: 'c1',
  name: 'Test courts',
  location: { latitude: 40.72, longitude: -73.95 },
  courtCount: 4,
  surfaces: ['hard'],
  indoor: false,
  lit: true,
  access: 'public',
  status: 'open',
  reviewStatus: 'approved',
  inSeason: true,
  borough: 'Brooklyn',
  bookingUrl: null,
  sourceName: 'NYC Parks',
  sourceUrl: null,
  sourceLicense: 'NYC Open Data',
  ...over,
});

beforeEach(() => {
  mockClient.value = null;
  mockRpc.mockReset();
  clearCourtCacheForTests();
});

describe('visibility (Rule 1) and points (Rule 4)', () => {
  it('never shows private, removed, or rejected courts', () => {
    expect(isVisibleCourt(court())).toBe(true);
    expect(isVisibleCourt(court({ access: 'private' }))).toBe(false);
    expect(isVisibleCourt(court({ status: 'removed' }))).toBe(false);
    expect(isVisibleCourt(court({ reviewStatus: 'rejected' }))).toBe(false);
  });
  it('scores points only at approved, open, in-season, non-private courts', () => {
    expect(scoresPointsToday(court())).toBe(true);
    expect(scoresPointsToday(court({ reviewStatus: 'needs_review' }))).toBe(false);
    expect(scoresPointsToday(court({ status: 'closed' }))).toBe(false);
    expect(scoresPointsToday(court({ inSeason: false }))).toBe(false);
    expect(scoresPointsToday(court({ access: 'school' }))).toBe(false);
    expect(scoresPointsToday(court({ access: 'members' }))).toBe(true);
  });
  it('the cache refuses courts that are not visible', () => {
    rememberCourts([court({ id: 'p', access: 'private' }), court({ id: 'ok' })]);
    expect(findCourt('p')).toBeNull();
    expect(findCourt('ok')?.name).toBe('Test courts');
    expect(findCourt('sample-mccarren')?.borough).toBe('Brooklyn');
  });
});

describe('season', () => {
  it('matches court_in_season, including seasons that wrap the year', () => {
    expect(inSeason(407, 1118, new Date(2027, 3, 7))).toBe(true);
    expect(inSeason(407, 1118, new Date(2027, 0, 10))).toBe(false);
    expect(inSeason(1101, 331, new Date(2027, 0, 10))).toBe(true);
    expect(inSeason(1101, 331, new Date(2027, 5, 1))).toBe(false);
    expect(inSeason(null, null, new Date(2027, 0, 10))).toBe(true);
  });
});

describe('nearby', () => {
  it('filters by radius, sorts by distance, caps the radius, and drops private courts', () => {
    const near = court({ id: 'near', location: { latitude: 40.7201, longitude: -73.95 } });
    const far = court({ id: 'far', location: { latitude: 40.9, longitude: -73.95 } });
    const hidden = court({ id: 'hidden', access: 'private' });
    expect(filterNearby([far, hidden, near], { latitude: 40.72, longitude: -73.95 }, 1000).map((c) => c.id)).toEqual([
      'near',
    ]);
    expect(filterNearby([far], { latitude: 40.72, longitude: -73.95 }, 1e9)).toEqual([]);
    expect(MAX_RADIUS_M).toBe(10_000);
    expect(filterNearby([near], { latitude: Number.NaN, longitude: 0 })).toEqual([]);
  });
  it('lists in-range courts by the client hint only', () => {
    const rows = [
      { ...court({ id: 'a' }), distanceM: IN_RANGE_HINT_M },
      { ...court({ id: 'b' }), distanceM: 151 },
    ];
    expect(courtsInRange(rows).map((c) => c.id)).toEqual(['a']);
  });
  it('falls back to the sample catalog without Supabase', async () => {
    const r = await getNearbyCourts(NYC_CENTER, 10_000);
    expect(r.source).toBe('sample');
    expect(r.courts.length).toBeGreaterThan(0);
  });
  it('sends only a coarsened center and drops private rows the server should never send', async () => {
    const row: NearbyCourtRow = {
      id: 'x',
      name: 'X',
      latitude: 40.7,
      longitude: -73.9,
      court_count: null,
      surfaces: null,
      indoor: null,
      lit: null,
      access: 'public',
      status: 'unknown',
      review_status: 'needs_review',
      in_season: null,
      borough: null,
      booking_url: null,
      source_name: 'OpenStreetMap',
      source_url: null,
      source_license: 'ODbL-1.0',
      distance_m: 10,
    };
    mockRpc.mockResolvedValue({ data: [row, { ...row, id: 'p', access: 'private' }], error: null });
    mockClient.value = { rpc: mockRpc };
    const r = await getNearbyCourts({ latitude: 40.712345, longitude: -73.954321 }, 50_000);
    expect(mockRpc).toHaveBeenCalledWith('nearby_courts', { lat: 40.712, lng: -73.954, radius_m: 10_000 });
    expect(r.courts.map((c) => c.id)).toEqual(['x']);
    expect(rowToCourt(row).surfaces).toEqual(['unknown']);
  });
  it('widens to 10 km, then New York, before giving up', async () => {
    const calls: number[] = [];
    const res = await discoverCourts({ latitude: 0, longitude: 0 }, async (_c, radius) => {
      calls.push(radius);
      return { courts: calls.length === 3 ? [{ ...court(), distanceM: 1 }] : [], source: 'supabase' };
    });
    expect(calls).toEqual([3000, 10_000, 10_000]);
    expect(res.scope).toBe('city');
    expect(res.focus).toEqual(NYC_CENTER);
  });
});

describe('describing a court', () => {
  it('summarizes surfaces, count, indoor, and lights', () => {
    expect(courtSummary(court({ surfaces: ['green_clay', 'hard'], courtCount: 1, indoor: true }))).toBe(
      'Green clay and hard, 1 court, indoor, lights',
    );
    expect(courtSummary(court({ surfaces: ['unknown'], courtCount: null, lit: false }))).toBe('');
  });
  it('says closed and out of season before access', () => {
    expect(courtStatusLine(court({ status: 'closed' }))).toBe('Closed');
    expect(courtStatusLine(court({ inSeason: false }))).toMatch(/Out of season/);
    expect(courtStatusLine(court({ access: 'permit' }))).toBe('Permit needed');
  });
  it('credits OpenStreetMap under ODbL', () => {
    expect(sourceCredit(court({ sourceLicense: 'ODbL-1.0', sourceName: 'OpenStreetMap' }))).toBe(
      '© OpenStreetMap contributors, ODbL',
    );
    expect(sourceCredit(court())).toBe('NYC Parks');
  });
  it('colors markers by the first known surface, and carries no user data', () => {
    expect(markerSurface(['unknown', 'clay'])).toBe('clay');
    expect(markerSurface(['other'])).toBe('other');
    expect(markerSurface([])).toBe('unknown');
    const fc = courtsToGeoJSON([{ ...court(), distanceM: 5 } as NearbyCourt]);
    expect(fc.features[0].geometry.coordinates).toEqual([-73.95, 40.72]);
    expect(Object.keys(fc.features[0].properties).sort()).toEqual(['count', 'id', 'scores', 'surface', 'venue']);
  });
  it('sample courts are all visible and none are private', () => {
    expect(SAMPLE_COURTS.every(isVisibleCourt)).toBe(true);
  });
});
