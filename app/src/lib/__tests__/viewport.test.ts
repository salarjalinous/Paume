import { act, renderHook } from '@testing-library/react-native';

import { IDLE_LOAD_DELAY_MS, useMapCourts } from '@/hooks/use-map-courts';
import { clearCourtCacheForTests } from '@/lib/courts/cache';
import { NYC_CENTER } from '@/lib/courts/discover';
import { MAX_RADIUS_M, MAX_RESULTS, type NearbyCourt } from '@/lib/courts/nearby';
import type { NearbyResult } from '@/lib/courts/repository';
import { mergeSuggestions, searchCourts, searchPlace } from '@/lib/courts/search';
import type { Court, LatLng } from '@/lib/courts/types';
import {
  coveredArea,
  isCovered,
  isTooWide,
  loadRadius,
  MIN_LOAD_RADIUS_M,
  mergeCourts,
  requestCenter,
  viewportFromMapState,
  visibleRadius,
  withDistanceFrom,
  type Viewport,
} from '@/lib/courts/viewport';
import { distanceMeters } from '@/lib/geo/distance';

const mockRpc = jest.fn();
const mockClient: { value: unknown } = { value: null };
jest.mock('@/lib/supabase', () => ({ getSupabase: () => mockClient.value }));

const court = (id: string, at: LatLng, over: Partial<Court> = {}): Court => ({
  id,
  name: `Court ${id}`,
  location: at,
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

/** A square view about `halfKm` each way around a point. */
function view(at: LatLng, halfKm: number): Viewport {
  const dLat = halfKm / 111;
  const dLng = halfKm / (111 * Math.cos((at.latitude * Math.PI) / 180));
  return {
    center: at,
    ne: { latitude: at.latitude + dLat, longitude: at.longitude + dLng },
    sw: { latitude: at.latitude - dLat, longitude: at.longitude - dLng },
    zoom: 13,
  };
}

const WILLIAMSBURG = { latitude: 40.7204, longitude: -73.951 };
const MIDTOWN = { latitude: 40.758, longitude: -73.9855 };

describe('viewport math', () => {
  it('reads Mapbox [lng, lat] positions', () => {
    const v = viewportFromMapState([-73.95, 40.72], [-73.9, 40.75], [-74, 40.69], 12);
    expect(v.center).toEqual({ latitude: 40.72, longitude: -73.95 });
    expect(v.ne).toEqual({ latitude: 40.75, longitude: -73.9 });
    expect(v.zoom).toBe(12);
  });

  it('asks a little past the screen edge, never under the floor or over the server cap', () => {
    const v = view(MIDTOWN, 2);
    expect(visibleRadius(v)).toBeGreaterThan(2_700);
    expect(loadRadius(v)).toBeCloseTo(visibleRadius(v) * 1.25, 0);
    expect(loadRadius(view(MIDTOWN, 0.2))).toBe(MIN_LOAD_RADIUS_M);
    expect(loadRadius(view(MIDTOWN, 30))).toBe(MAX_RADIUS_M);
    expect(isTooWide(view(MIDTOWN, 30))).toBe(true);
    expect(isTooWide(view(MIDTOWN, 2))).toBe(false);
  });

  it('knows when a loaded circle already covers the screen', () => {
    const near = [{ center: WILLIAMSBURG, radiusM: 3_000 }];
    expect(isCovered(view(WILLIAMSBURG, 1), near)).toBe(true);
    // Midtown is about 5 km away: not covered, so it loads.
    expect(isCovered(view(MIDTOWN, 1), near)).toBe(false);
    // Zoomed far out over a 10 km load: covered as much as one request can be.
    expect(isCovered(view(MIDTOWN, 40), [{ center: MIDTOWN, radiusM: MAX_RADIUS_M }])).toBe(true);
  });

  it('a request that hit the row cap only covers out to its farthest court', () => {
    const full = Array.from({ length: MAX_RESULTS }, (_, i) => ({ distanceM: i * 5 }) as NearbyCourt);
    expect(coveredArea(MIDTOWN, 5_000, full).radiusM).toBe((MAX_RESULTS - 1) * 5);
    expect(coveredArea(MIDTOWN, 5_000, full.slice(0, 10)).radiusM).toBe(5_000);
  });

  it('sends only the coarsened view center', () => {
    expect(requestCenter(view({ latitude: 40.123456, longitude: -73.987654 }, 1)).latitude).toBe(40.123);
  });

  it('merges by id without request distances, and drops the farthest past the cap', () => {
    const a = court('a', WILLIAMSBURG);
    const b = court('b', MIDTOWN);
    const merged = mergeCourts(new Map([['a', a]]), [{ ...b, distanceM: 12 } as NearbyCourt, { ...a, name: 'New' }], MIDTOWN);
    expect([...merged.keys()].sort()).toEqual(['a', 'b']);
    expect(merged.get('a')!.name).toBe('New');
    expect('distanceM' in merged.get('b')!).toBe(false);
    const capped = mergeCourts(merged, [], MIDTOWN, 1);
    expect([...capped.keys()]).toEqual(['b']);
  });

  it('measures and orders from the given point', () => {
    const list = withDistanceFrom([court('a', WILLIAMSBURG), court('b', MIDTOWN)], MIDTOWN);
    expect(list.map((c) => c.id)).toEqual(['b', 'a']);
    expect(list[1].distanceM).toBeCloseTo(distanceMeters(MIDTOWN, WILLIAMSBURG), 0);
  });
});

describe('useMapCourts', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    clearCourtCacheForTests();
  });
  afterEach(() => jest.useRealTimers());

  const near = court('near', WILLIAMSBURG);
  const midtown = court('midtown', MIDTOWN);
  function fakeServer() {
    return jest.fn(async (at: LatLng, radiusM: number): Promise<NearbyResult> => {
      const courts = [near, midtown]
        .map((c) => ({ ...c, distanceM: distanceMeters(at, c.location) }))
        .filter((c) => c.distanceM <= radiusM);
      return { courts, source: 'supabase' };
    });
  }

  it('loads near the player, then adds Manhattan when the map rests there', async () => {
    const fetch = fakeServer();
    const { result } = await renderHook(() => useMapCourts(WILLIAMSBURG, fetch));
    await act(async () => {});
    expect(result.current.courts.map((c) => c.id)).toEqual(['near']);
    expect(result.current.scope).toBe('nearby');
    expect(fetch).toHaveBeenCalledTimes(1);

    // Small pan inside the loaded area: no request.
    await act(async () => result.current.onViewport(view(WILLIAMSBURG, 1)));
    await act(async () => jest.advanceTimersByTime(IDLE_LOAD_DELAY_MS + 10));
    expect(fetch).toHaveBeenCalledTimes(1);

    // Pan to Midtown: one request, from the coarsened view center, after the map is still.
    await act(async () => result.current.onViewport(view(MIDTOWN, 1)));
    expect(fetch).toHaveBeenCalledTimes(1);
    await act(async () => jest.advanceTimersByTime(IDLE_LOAD_DELAY_MS + 10));
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls[1][0]).toEqual({ latitude: 40.758, longitude: -73.985 });
    expect(result.current.courts.map((c) => c.id).sort()).toEqual(['midtown', 'near']);
    expect(result.current.loading).toBe(false);

    // Back over Midtown: already loaded, no request.
    await act(async () => result.current.onViewport(view(MIDTOWN, 0.5)));
    await act(async () => jest.advanceTimersByTime(IDLE_LOAD_DELAY_MS + 10));
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('a fling is one request: only the view the map rests on loads', async () => {
    const fetch = fakeServer();
    const { result } = await renderHook(() => useMapCourts(WILLIAMSBURG, fetch));
    await act(async () => {});
    await act(async () => result.current.onViewport(view({ latitude: 40.8, longitude: -73.95 }, 1)));
    await act(async () => result.current.onViewport(view(MIDTOWN, 1)));
    await act(async () => jest.advanceTimersByTime(IDLE_LOAD_DELAY_MS + 10));
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('shows the error and retries the current view', async () => {
    const fetch = fakeServer();
    const { result } = await renderHook(() => useMapCourts(WILLIAMSBURG, fetch));
    await act(async () => {});
    fetch.mockRejectedValueOnce(new Error('offline'));
    await act(async () => result.current.onViewport(view(MIDTOWN, 1)));
    await act(async () => jest.advanceTimersByTime(IDLE_LOAD_DELAY_MS + 10));
    expect(result.current.error).toBe('offline');
    await act(async () => result.current.reload());
    expect(result.current.error).toBeNull();
    expect(result.current.courts.map((c) => c.id)).toContain('midtown');
  });

  it('falls back to New York when nothing is near, and says so through scope', async () => {
    const fetch = jest.fn(async (at: LatLng): Promise<NearbyResult> => ({
      courts: at === NYC_CENTER ? [{ ...midtown, distanceM: 1 }] : [],
      source: 'supabase',
    }));
    const { result } = await renderHook(() => useMapCourts({ latitude: 42.36, longitude: -71.06 }, fetch));
    await act(async () => {});
    expect(result.current.scope).toBe('city');
    expect(result.current.focus).toEqual(NYC_CENTER);
  });

  it('search results can be added so the map can select them', async () => {
    const fetch = fakeServer();
    const { result } = await renderHook(() => useMapCourts(WILLIAMSBURG, fetch));
    await act(async () => {});
    await act(async () => result.current.add([court('far', { latitude: 40.85, longitude: -73.87 })]));
    expect(result.current.courts.map((c) => c.id)).toContain('far');
  });
});

describe('court search', () => {
  afterEach(() => {
    mockClient.value = null;
    mockRpc.mockReset();
  });

  it('asks search_courts with the coarsened map center and drops private rows', async () => {
    mockClient.value = { rpc: mockRpc };
    const row = {
      id: 'x',
      name: 'Central Park Tennis Center',
      latitude: 40.79,
      longitude: -73.96,
      court_count: 26,
      surfaces: ['clay'],
      indoor: false,
      lit: false,
      access: 'permit',
      status: 'open',
      review_status: 'approved',
      in_season: true,
      borough: 'Manhattan',
      booking_url: null,
      source_name: 'NYC Parks',
      source_url: null,
      source_license: 'NYC Open Data',
      distance_m: null,
    };
    mockRpc.mockResolvedValue({ data: [row, { ...row, id: 'p', access: 'private' }], error: null });
    const found = await searchCourts(' central park ', { latitude: 40.721234, longitude: -73.951234 });
    expect(mockRpc).toHaveBeenCalledWith('search_courts', { p_query: 'central park', lat: 40.721, lng: -73.951 });
    expect(found.map((c) => c.id)).toEqual(['x']);
    expect('distanceM' in found[0]).toBe(false);
  });

  it('never asks for one letter, and throws on server errors', async () => {
    mockClient.value = { rpc: mockRpc };
    expect(await searchCourts('c', null)).toEqual([]);
    expect(mockRpc).not.toHaveBeenCalled();
    mockRpc.mockResolvedValue({ data: null, error: { message: 'boom' } });
    await expect(searchCourts('central', null)).rejects.toThrow(/boom/);
  });

  it("keeps the server's order (a place before a name that only contains the query)", () => {
    const loaded = [court('oval', MIDTOWN, { name: 'Queensboro Oval' })];
    const remote = [court('astoria', WILLIAMSBURG, { name: 'Astoria Park', borough: 'Queens' })];
    expect(mergeSuggestions(loaded, remote, 'queens').map((c) => c.id)).toEqual(['astoria', 'oval']);
    // Before the server answers, loaded matches show at once.
    expect(mergeSuggestions(loaded, [], 'queens').map((c) => c.id)).toEqual(['oval']);
  });

  it('returns the place a search matched', async () => {
    mockClient.value = { rpc: mockRpc };
    const row = {
      id: 'x', name: 'Slope courts', latitude: 40.67, longitude: -73.98, court_count: 2, surfaces: ['hard'],
      indoor: false, lit: false, access: 'public', status: 'open', review_status: 'approved', in_season: true,
      borough: null, booking_url: null, source_name: 'osm', source_url: null, source_license: 'ODbL-1.0',
      distance_m: 120, season_open_md: null, season_close_md: null, place_name: 'Park Slope',
    };
    mockRpc.mockResolvedValue({ data: [row], error: null });
    const found = await searchCourts('park slope', null);
    expect(found[0].placeName).toBe('Park Slope');
    expect(found[0].seasonOpenMd).toBeNull();
    expect(searchPlace(found)).toBe('Park Slope');
    expect(searchPlace([])).toBeNull();
  });

  it('lists server matches first, then loaded matches not already listed', () => {
    const loaded = [court('a', MIDTOWN, { name: 'Central Park' }), court('b', MIDTOWN, { name: 'Other' })];
    const remote = [court('a', MIDTOWN, { name: 'Central Park' }), court('c', WILLIAMSBURG, { name: 'Central Brooklyn' })];
    expect(mergeSuggestions(loaded, remote, 'central').map((c) => c.id)).toEqual(['a', 'c']);
    expect(mergeSuggestions(loaded, remote, 'central', 1).map((c) => c.id)).toEqual(['a']);
    expect(mergeSuggestions(loaded, remote, '  ')).toEqual([]);
  });
});
