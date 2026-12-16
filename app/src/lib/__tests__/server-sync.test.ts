import { ratingsLine } from '@/lib/courts/summary';
import { loadCourtSummary, toCourtSummary } from '@/lib/courts/summary-api';
import { answer, comparisons, skip, startInsertion } from '@/lib/ranking/insertion';
import { loadRanking, saveRanking } from '@/lib/ranking/store';
import { loadTopCourts } from '@/lib/ranking/top';

const mockStore: Record<string, string> = {};
jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    getItem: async (k: string) => mockStore[k] ?? null,
    setItem: async (k: string, v: string) => {
      mockStore[k] = v;
    },
  },
}));

const mockRpc = jest.fn();
const mockSelect = jest.fn();
const mockSession: { value: unknown } = { value: { user: { id: 'u1' } } };
const mockClient: { value: unknown } = { value: null };
jest.mock('@/lib/supabase', () => ({ getSupabase: () => mockClient.value }));

function client() {
  return {
    rpc: mockRpc,
    auth: { getSession: async () => ({ data: { session: mockSession.value } }) },
    from: () => ({ select: () => ({ order: mockSelect }) }),
  };
}

beforeEach(() => {
  for (const k of Object.keys(mockStore)) delete mockStore[k];
  mockRpc.mockReset();
  mockSelect.mockReset();
  mockSession.value = { user: { id: 'u1' } };
  mockClient.value = client();
});

describe('court summary from the server', () => {
  it('maps meters to labels, picks the usual wait, and keeps counts', () => {
    const s = toCourtSummary({
      ratings: 37,
      last_rated_on: '2026-12-12',
      meters: [
        { id: 'surface', mean: 4.2, n: 37 },
        { id: 'unknown_meter', mean: 3, n: 9 },
      ],
      wait: { walked_on: 4, '15_to_45': 9, n: 13 },
      score: 8.1,
      score_players: 22,
      score_new: true,
      your_rank: 3,
    });
    expect(s).toMatchObject({
      score: 8.1,
      scorePlayers: 22,
      scoreNew: true,
      yourRank: 3,
      ratings: 37,
      lastRatedAt: '2026-12-12T12:00:00',
      meters: [{ id: 'surface', label: 'Surface', mean: 4.2, n: 37 }],
      wait: { top: '15_to_45', count: 9, n: 13 },
      live: null,
    });
  });

  it('handles a court with nothing yet', () => {
    const s = toCourtSummary({
      ratings: 0,
      last_rated_on: null,
      meters: [],
      wait: null,
      score: null,
      score_players: 0,
    });
    expect(s).toMatchObject({ score: null, scoreNew: false, ratings: 0, lastRatedAt: null, meters: [], wait: null });
    expect(toCourtSummary(null)).toBeNull();
  });

  it('calls court_summary and returns null when it fails', async () => {
    mockRpc.mockResolvedValueOnce({ data: { ratings: 3, meters: [] }, error: null });
    expect(await loadCourtSummary('c1')).toMatchObject({ ratings: 3 });
    expect(mockRpc).toHaveBeenCalledWith('court_summary', { p_court_id: 'c1' });
    mockRpc.mockResolvedValueOnce({ data: null, error: { code: 'PGRST202', message: 'missing' } });
    expect(await loadCourtSummary('c1')).toBeNull();
    mockClient.value = null;
    expect(await loadCourtSummary('c1')).toBeNull();
  });

  it('words ratings as counts with recency', () => {
    const now = new Date('2026-12-15T15:00:00');
    expect(ratingsLine(1, null, now)).toBe('1 rating in the last year');
    expect(ratingsLine(37, '2026-12-12T12:00:00', now)).toBe('37 ratings in the last year, latest 3 days ago');
  });
});

describe('ranking answers', () => {
  it('turns answers into winner and loser pairs, ties included', () => {
    let s = startInsertion(['a', 'b', 'c'], 'n');
    s = answer(s, 'worse'); // vs b
    s = answer(s, 'same'); // vs c
    expect(comparisons(s)).toEqual([
      { winner: 'b', loser: 'n', tie: false },
      { winner: 'n', loser: 'c', tie: true },
    ]);
    s = startInsertion(['a', 'b', 'c'], 'n');
    expect(comparisons(skip(answer(s, 'better')))).toEqual([]);
  });
});

describe('ranking store', () => {
  it('saves locally and on the server with the answers', async () => {
    mockRpc.mockResolvedValue({ data: 2, error: null });
    await saveRanking(['a', 'b', 'a'], [{ winner: 'a', loser: 'b', tie: false }]);
    expect(JSON.parse(mockStore['paume.ranking.v1'])).toEqual(['a', 'b']);
    expect(mockRpc).toHaveBeenCalledWith('save_ranking', {
      p_list: ['a', 'b'],
      p_comparisons: [{ winner: 'a', loser: 'b', tie: false }],
    });
  });

  it('stays local when signed out', async () => {
    mockSession.value = null;
    await saveRanking(['a']);
    expect(mockRpc).not.toHaveBeenCalled();
    expect(await loadRanking()).toEqual(['a']);
  });

  it('prefers the server list and refreshes the local copy', async () => {
    mockStore['paume.ranking.v1'] = JSON.stringify(['x', 'a']);
    mockSelect.mockResolvedValue({ data: [{ court_id: 'a', position: 1 }], error: null });
    expect(await loadRanking()).toEqual(['a']);
    expect(JSON.parse(mockStore['paume.ranking.v1'])).toEqual(['a']);
  });

  it('sends up a list made before the server had one', async () => {
    mockStore['paume.ranking.v1'] = JSON.stringify(['a', 'b']);
    mockSelect.mockResolvedValue({ data: [], error: null });
    mockRpc.mockResolvedValue({ data: 2, error: null });
    expect(await loadRanking()).toEqual(['a', 'b']);
    expect(mockRpc).toHaveBeenCalledWith('save_ranking', { p_list: ['a', 'b'], p_comparisons: [] });
  });

  it('falls back to the local list when the server fails', async () => {
    mockStore['paume.ranking.v1'] = JSON.stringify(['a']);
    mockSelect.mockResolvedValue({ data: null, error: { message: 'offline' } });
    expect(await loadRanking()).toEqual(['a']);
  });
});

describe('top courts', () => {
  it('reads the citywide list from top_courts, with counts, and drops courts under 25 players', async () => {
    const rpc = jest.fn().mockResolvedValue({
      data: [
        { court_id: 'c1', name: 'Riverside', surfaces: ['clay'], borough: 'Manhattan', score: '8.6', players: 31 },
        { court_id: 'c2', name: 'Thin', surfaces: null, borough: null, score: 9.9, players: 14 },
      ],
      error: null,
    });
    mockClient.value = { rpc };
    expect(await loadTopCourts(5)).toEqual([
      { courtId: 'c1', name: 'Riverside', surfaces: ['clay'], borough: 'Manhattan', score: 8.6, players: 31 },
    ]);
    expect(rpc).toHaveBeenCalledWith('top_courts', { p_limit: 5 });
    mockClient.value = { rpc: jest.fn().mockResolvedValue({ data: null, error: { message: 'offline' } }) };
    expect(await loadTopCourts()).toEqual([]);
    mockClient.value = null;
    expect(await loadTopCourts()).toEqual([]);
  });
});
