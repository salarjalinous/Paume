const mockRpc = jest.fn();
const mockTrack = jest.fn();
jest.mock('@/lib/supabase', () => ({ getSupabase: () => ({ rpc: (...a: unknown[]) => mockRpc(...a) }) }));
jest.mock('@/lib/analytics', () => ({ track: (...a: unknown[]) => mockTrack(...a) }));

// eslint-disable-next-line import/first
import { answerHit, createHit, hitErrorMessage, loadHit, loadPlayedWith, rowToHit } from '@/lib/hits/api';

const row = {
  code: 'Xq7k2mWp9rTa',
  status: 'open' as const,
  starts_at: '2026-12-19T14:00:00+00:00',
  duration_min: 90,
  spots: 2,
  spots_left: 1,
  level: '3.5',
  court_id: 'c1',
  court_name: 'McCarren Tennis Center',
  venue_name: 'McCarren Park',
  borough: 'Brooklyn',
  host_username: 'salar',
};

beforeEach(() => jest.clearAllMocks());

describe('hits api', () => {
  it('maps a preview row; a preview has no players or note', () => {
    const h = rowToHit(row);
    expect(h).toMatchObject({ code: 'Xq7k2mWp9rTa', spotsLeft: 1, venueName: 'McCarren Park', role: null, players: null, note: null });
    expect(h.startsAt.toISOString()).toBe('2026-12-19T14:00:00.000Z');
  });

  it('asks for the preview signed out and the full view signed in, and never for a malformed code', async () => {
    mockRpc.mockResolvedValue({ data: row, error: null });
    await loadHit('Xq7k2mWp9rTa', false);
    expect(mockRpc).toHaveBeenLastCalledWith('hit_preview', { p_code: 'Xq7k2mWp9rTa' });
    await loadHit('Xq7k2mWp9rTa', true);
    expect(mockRpc).toHaveBeenLastCalledWith('hit_view', { p_code: 'Xq7k2mWp9rTa' });
    mockRpc.mockClear();
    expect(await loadHit('nope', true)).toBeNull();
    expect(mockRpc).not.toHaveBeenCalled();
    mockRpc.mockResolvedValue({ data: null, error: null });
    expect(await loadHit('Xq7k2mWp9rTa', false)).toBeNull();
  });

  it('plans a hit and sends analytics without the court, time or code', async () => {
    mockRpc.mockResolvedValue({ data: 'Xq7k2mWp9rTa', error: null });
    const code = await createHit({
      courtId: 'c1',
      startsAt: new Date('2026-12-19T14:00:00Z'),
      durationMin: 90,
      spots: 1,
      level: null,
      note: '  ',
    });
    expect(code).toBe('Xq7k2mWp9rTa');
    expect(mockRpc).toHaveBeenCalledWith('create_hit', {
      p_court_id: 'c1',
      p_starts_at: '2026-12-19T14:00:00.000Z',
      p_duration_min: 90,
      p_spots: 1,
      p_level: null,
      p_note: null,
    });
    expect(mockTrack).toHaveBeenCalledWith('hit_planned', { spots: 1, duration_min: 90 });
    expect(JSON.stringify(mockTrack.mock.calls)).not.toMatch(/c1|Xq7k|2026/);
  });

  it('answers through join_hit and leave_hit', async () => {
    mockRpc.mockResolvedValue({ data: 'in', error: null });
    await answerHit('Xq7k2mWp9rTa', 'in');
    expect(mockRpc).toHaveBeenLastCalledWith('join_hit', { p_code: 'Xq7k2mWp9rTa' });
    await answerHit('Xq7k2mWp9rTa', 'out');
    expect(mockRpc).toHaveBeenLastCalledWith('leave_hit', { p_code: 'Xq7k2mWp9rTa' });
    expect(mockTrack).toHaveBeenLastCalledWith('hit_answered', { answer: 'out' });
  });

  it('passes the server wording through and names the gate', () => {
    expect(hitErrorMessage({ message: 'This hit is full.' })).toMatchObject({ message: 'This hit is full.', kind: 'rejected' });
    expect(hitErrorMessage({ message: 'social needs 18+ and accepted terms' }).kind).toBe('gate');
    expect(hitErrorMessage({ message: 'fetch failed' }).kind).toBe('offline');
    expect(hitErrorMessage({ message: 'x', code: 'PGRST202' }).message).toMatch(/open soon/);
  });

  it('reads played-with names and stays quiet on error', async () => {
    mockRpc.mockResolvedValue({ data: [{ username: 'nadia' }], error: null });
    expect(await loadPlayedWith('ck1')).toEqual(['nadia']);
    mockRpc.mockResolvedValue({ data: null, error: { message: 'boom' } });
    expect(await loadPlayedWith('ck1')).toEqual([]);
  });
});
