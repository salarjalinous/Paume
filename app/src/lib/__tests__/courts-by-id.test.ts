import { act, renderHook, waitFor } from '@testing-library/react-native';

import { useCourt, useCourts } from '@/hooks/use-courts';
import { clearCourtCacheForTests, ensureCourts, findCourt, rememberCourts } from '@/lib/courts/cache';
import { courtFromRow, getCourtsByIds, MAX_IDS_PER_CALL, type CourtRow } from '@/lib/courts/repository';

const mockRpc = jest.fn();
const mockClient: { value: unknown } = { value: null };
jest.mock('@/lib/supabase', () => ({ getSupabase: () => mockClient.value }));

const A = '00000000-0000-4000-8000-00000000000a';
const B = '00000000-0000-4000-8000-00000000000b';
const P = '00000000-0000-4000-8000-00000000000f';

const row = (over: Partial<CourtRow> = {}): CourtRow => ({
  id: A,
  name: 'Court A',
  latitude: 40.7,
  longitude: -73.9,
  court_count: 4,
  surfaces: ['hard'],
  indoor: false,
  lit: true,
  access: 'public',
  status: 'open',
  review_status: 'approved',
  in_season: false,
  borough: 'Queens',
  booking_url: null,
  source_name: 'NYC Parks',
  source_url: null,
  source_license: 'NYC Open Data',
  ...over,
});

/** Answers courts_by_id from a fake table, the way the database would after RLS. */
function serve(rows: CourtRow[]) {
  mockRpc.mockImplementation(async (_fn: string, args: { p_ids: string[] }) => ({
    data: rows.filter((r) => args.p_ids.includes(r.id)),
    error: null,
  }));
}

beforeEach(() => {
  mockRpc.mockReset();
  mockClient.value = { rpc: mockRpc };
  clearCourtCacheForTests();
});

describe('getCourtsByIds', () => {
  it('falls back to the sample catalog without Supabase', async () => {
    mockClient.value = null;
    const courts = await getCourtsByIds(['sample-mccarren', 'nope']);
    expect(courts.map((c) => c.id)).toEqual(['sample-mccarren']);
  });

  it('calls courts_by_id with unique UUIDs only, and maps rows to courts', async () => {
    serve([row(), row({ id: B, name: 'Court B', surfaces: null })]);
    const courts = await getCourtsByIds([A, A, B, 'sample-mccarren', '../../etc', '']);
    expect(mockRpc).toHaveBeenCalledTimes(1);
    expect(mockRpc).toHaveBeenCalledWith('courts_by_id', { p_ids: [A, B] });
    expect(courts.map((c) => c.name)).toEqual(['Court A', 'Court B']);
    expect(courts[0]).toMatchObject({ location: { latitude: 40.7, longitude: -73.9 }, inSeason: false });
    expect(courts[1].surfaces).toEqual(['unknown']);
    expect(courts[0]).not.toHaveProperty('distanceM');
  });

  it('never sends a request for ids that cannot be courts', async () => {
    expect(await getCourtsByIds(['does-not-exist'])).toEqual([]);
    expect(mockRpc).not.toHaveBeenCalled();
  });

  it('drops private, removed, and rejected rows the server should never send (Rule 1)', async () => {
    serve([
      row(),
      row({ id: P, access: 'private' }),
      row({ id: B, status: 'removed' }),
      row({ id: '00000000-0000-4000-8000-00000000000c', review_status: 'rejected' }),
    ]);
    const courts = await getCourtsByIds([A, B, P, '00000000-0000-4000-8000-00000000000c']);
    expect(courts.map((c) => c.id)).toEqual([A]);
  });

  it('sends at most 200 ids per call', async () => {
    serve([]);
    const ids = Array.from({ length: 450 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`);
    await getCourtsByIds(ids);
    expect(MAX_IDS_PER_CALL).toBe(200);
    expect(mockRpc.mock.calls.map(([, a]) => (a as { p_ids: string[] }).p_ids.length)).toEqual([200, 200, 50]);
  });

  it('throws when the server fails', async () => {
    mockRpc.mockResolvedValue({ data: null, error: { message: 'boom' } });
    await expect(getCourtsByIds([A])).rejects.toThrow('courts_by_id failed: boom');
  });
});

describe('ensureCourts', () => {
  it('fetches only missing ids, remembers them, and returns visible courts', async () => {
    rememberCourts([courtFromRow(row({ id: B, name: 'Cached B' }))]);
    serve([row()]);
    const courts = await ensureCourts([A, B]);
    expect(mockRpc).toHaveBeenCalledWith('courts_by_id', { p_ids: [A] });
    expect(courts.map((c) => c.name)).toEqual(['Court A', 'Cached B']);
    expect(findCourt(A)?.name).toBe('Court A');

    mockRpc.mockClear();
    await ensureCourts([A, B]);
    expect(mockRpc).not.toHaveBeenCalled();
  });

  it('remembers ids the server has no public court for, and does not ask again', async () => {
    serve([]);
    expect(await ensureCourts([P])).toEqual([]);
    expect(await ensureCourts([P])).toEqual([]);
    expect(mockRpc).toHaveBeenCalledTimes(1);
    expect(findCourt(P)).toBeNull();
  });

  it('shares one request between callers asking at once', async () => {
    serve([row()]);
    const [a, b] = await Promise.all([ensureCourts([A]), ensureCourts([A])]);
    expect(mockRpc).toHaveBeenCalledTimes(1);
    expect(a[0].id).toBe(A);
    expect(b[0].id).toBe(A);
  });

  it('rejects when offline, and tries again next time', async () => {
    mockRpc.mockRejectedValueOnce(new Error('offline'));
    await expect(ensureCourts([A])).rejects.toThrow('offline');
    serve([row()]);
    expect((await ensureCourts([A]))[0].name).toBe('Court A');
  });
});

describe('useCourts', () => {
  it('returns cached courts at once and re-renders when the rest arrive', async () => {
    rememberCourts([courtFromRow(row({ id: B, name: 'Cached B' }))]);
    let resolve: (v: unknown) => void = () => {};
    mockRpc.mockReturnValue(new Promise((r) => (resolve = r)));
    const { result } = await renderHook(() => useCourts([A, B, null]));
    expect(result.current.get(B)?.name).toBe('Cached B');
    expect(result.current.get(A)).toBeNull();
    expect(result.current.loading).toBe(true);
    await act(async () => resolve({ data: [row()], error: null }));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.get(A)?.name).toBe('Court A');
    expect(result.current.failed).toBe(false);
  });

  it('useCourt says not loading and not failed when the server has no such public court', async () => {
    serve([]);
    const { result } = await renderHook(() => useCourt(P));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current).toMatchObject({ court: null, loading: false, failed: false });
  });

  it('useCourt reports a failed fetch, so the page does not claim the court is not public', async () => {
    mockRpc.mockRejectedValue(new Error('offline'));
    const { result } = await renderHook(() => useCourt(A));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.failed).toBe(true);
  });

  // The jest transform runs the React Compiler (jest.config.js), as the phone build does. Before the
  // fix, the compiler memoized the lookup on the id, so this court stayed null after courts_by_id answered.
  it('useCourt fetches a court the map never loaded by id and re-renders with it', async () => {
    let resolve: (v: unknown) => void = () => {};
    mockRpc.mockReturnValue(new Promise((r) => (resolve = r)));
    const { result } = await renderHook(() => useCourt(A));
    expect(result.current).toMatchObject({ court: null, loading: true, failed: false });
    expect(mockRpc).toHaveBeenCalledWith('courts_by_id', { p_ids: [A] });
    await act(async () => resolve({ data: [row()], error: null }));
    await waitFor(() => expect(result.current.court?.name).toBe('Court A'));
    expect(result.current.loading).toBe(false);
  });

  it('useCourt picks up a court another screen loads later', async () => {
    serve([]);
    const { result } = await renderHook(() => useCourt(B));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.court).toBeNull();
    await act(async () => rememberCourts([courtFromRow(row({ id: B, name: 'Court B' }))]));
    expect(result.current.court?.name).toBe('Court B');
  });

  it('useCourt retries after a failed fetch: loading again, then the court', async () => {
    mockRpc.mockRejectedValueOnce(new Error('offline'));
    const { result } = await renderHook(() => useCourt(A));
    await waitFor(() => expect(result.current.failed).toBe(true));
    let resolve: (v: unknown) => void = () => {};
    mockRpc.mockReturnValueOnce(new Promise((r) => (resolve = r)));
    await act(async () => result.current.retry());
    expect(result.current).toMatchObject({ court: null, loading: true, failed: false });
    await act(async () => resolve({ data: [row()], error: null }));
    await waitFor(() => expect(result.current.court?.name).toBe('Court A'));
    expect(result.current.failed).toBe(false);
  });

  it('useCourt needs no request for a court already loaded', async () => {
    const { result } = await renderHook(() => useCourt('sample-mccarren'));
    expect(result.current.court?.name).toBe('McCarren Park tennis courts');
    expect(result.current.loading).toBe(false);
    expect(mockRpc).not.toHaveBeenCalled();
  });
});
