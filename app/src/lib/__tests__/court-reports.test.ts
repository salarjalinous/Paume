import {
  conditionLine,
  crowdPriceLine,
  hoursAgoLabel,
  loadCourtReports,
  monthLabel,
  myTipNote,
  NYC_311_PARKS_URL,
  parseCourtReports,
  parseDollars,
  postTip,
  reportError,
  reportPrice,
  reportTip,
  shows311,
  tipByline,
} from '@/lib/courts/reports';

const mockRpc = jest.fn();
jest.mock('@/lib/supabase', () => ({ getSupabase: () => ({ rpc: (...a: unknown[]) => mockRpc(...a) }) }));
const mockAlert = jest.fn();
jest.mock('@/lib/social/api', () => ({ alertModerators: () => mockAlert() }));

const NOW = new Date(2026, 11, 16, 12);

const raw = (over: Record<string, unknown> = {}) => ({
  court_id: 'c1',
  clay: true,
  paid: true,
  tips: [
    { id: 't1', body: 'Net on court 3 sags', month: '2026-12', username: 'cr_ann' },
    { id: 't2', body: 'Lights off at 10', month: '2026-11', username: null },
    { id: 'bad', body: '', month: '2026-12' },
    { id: 'bad2', body: 'x', month: '2026-13' },
  ],
  conditions: [
    { kind: 'nets', players: 2, hours_ago: 3, values: { up: 2 } },
    { kind: 'clay', players: 3, hours_ago: 0, values: { wet: 2, good: 1, mud: 4 } },
    { kind: 'lines', players: 1, hours_ago: 1, values: { up: 1 } },
  ],
  prices: [
    { peak: true, players: 5, median_cents: 9500, latest_on: '2026-12-14' },
    { peak: false, players: 2, median_cents: 7000, latest_on: '2026-12-14' },
  ],
  mine: {
    social: true,
    condition_checkin_id: 'k1',
    tip_checkin_id: 'k1',
    price_checkin_id: null,
    tip: null,
    conditions: { nets: 'up', clay: 'swamp' },
  },
  ...over,
});

beforeEach(() => {
  mockRpc.mockReset();
  mockAlert.mockClear();
});

it('parses the court_reports answer and drops anything malformed', () => {
  const r = parseCourtReports(raw())!;
  expect(r.tips.map((t) => t.id)).toEqual(['t1', 't2']);
  expect(r.conditions.map((c) => c.kind)).toEqual(['nets', 'clay']);
  expect(r.conditions[1].values).toEqual({ wet: 2, good: 1 });
  // Fewer than 3 players never shows, whatever the server sent.
  expect(r.prices).toHaveLength(1);
  expect(r.mine).toEqual({
    social: true,
    conditionCheckinId: 'k1',
    tipCheckinId: 'k1',
    priceCheckinId: null,
    tip: null,
    conditions: { nets: 'up' },
  });
  expect(parseCourtReports(null)).toBeNull();
  expect(parseCourtReports({ tips: [] })).toBeNull();
  expect(parseCourtReports(raw({ mine: null }))!.mine).toBeNull();
});

it('says conditions as what players say, with how many and how long ago', () => {
  const [nets, clay] = parseCourtReports(raw())!.conditions;
  expect(conditionLine(nets)).toBe('Nets up, say 2 players, 3 hours ago');
  expect(conditionLine(clay)).toBe('Clay: 2 say wet, 1 says good, latest under an hour ago');
  expect(conditionLine({ kind: 'nets', players: 1, hoursAgo: 1, values: { down: 1 } })).toBe(
    'Nets down, says 1 player, 1 hour ago',
  );
  expect(hoursAgoLabel(0)).toBe('under an hour ago');
});

it('names a tip by author and month only, never a day', () => {
  expect(monthLabel('2026-12')).toBe('Dec 2026');
  expect(tipByline({ username: 'cr_ann', month: '2026-12' })).toBe('cr_ann, Dec 2026');
  expect(tipByline({ username: null, month: '2026-11' })).toBe('A player, Nov 2026');
});

it('shows crowd prices as a median with count and latest day', () => {
  const [peak] = parseCourtReports(raw())!.prices;
  expect(crowdPriceLine(peak, NOW)).toBe('Players report paying $95 an hour at peak times (median of 5, latest Dec 14)');
  expect(crowdPriceLine({ ...peak, peak: false }, NOW)).toMatch(/an hour off peak/);
});

it('tells the author when others will see their tip', () => {
  const tip = { id: 't', body: 'x', state: 'live' as const, showsFrom: '2026-12-18T05:00:00Z', expiresAt: '2027-02-14T00:00:00Z' };
  expect(myTipNote(tip, NOW)).toMatch(/^Others see it from .*Dec 18/);
  expect(myTipNote({ ...tip, showsFrom: '2026-12-01T00:00:00Z' }, NOW)).toMatch(/username and the month/);
  expect(myTipNote({ ...tip, state: 'held' }, NOW)).toMatch(/moderator is reviewing/);
  expect(myTipNote({ ...tip, state: 'removed' }, NOW)).toMatch(/took this down/);
});

it('reads dollars typed by a player, from $5 to $500', () => {
  expect(parseDollars('95')).toBe(9500);
  expect(parseDollars('$95.5')).toBe(9550);
  expect(parseDollars(' 120.25 ')).toBe(12025);
  expect(parseDollars('4')).toBeNull();
  expect(parseDollars('501')).toBeNull();
  expect(parseDollars('ninety')).toBeNull();
});

it('links only NYC Parks courts to the official 311 park maintenance page', () => {
  expect(NYC_311_PARKS_URL).toBe('https://portal.311.nyc.gov/article/?kanumber=KA-01060');
  expect(shows311({ sourceName: 'nyc_parks' })).toBe(true);
  expect(shows311({ sourceName: 'paume_curated' })).toBe(false);
});

it('keeps player-facing server messages and hides internals', () => {
  expect(reportError('Tips close 7 days after you play.')).toBe('Tips close 7 days after you play.');
  expect(reportError('social needs 18+ and accepted terms')).toMatch(/18 or over/);
  expect(reportError('new row violates check constraint "x".')).toMatch(/did not go through/);
  expect(reportError(undefined)).toMatch(/did not go through/);
});

it('calls the server functions with the right names and checks the court', async () => {
  mockRpc.mockResolvedValueOnce({ data: raw(), error: null });
  expect((await loadCourtReports('c1'))?.courtId).toBe('c1');
  expect(mockRpc).toHaveBeenCalledWith('court_reports', { p_court_id: 'c1' });
  mockRpc.mockResolvedValueOnce({ data: raw(), error: null });
  expect(await loadCourtReports('other')).toBeNull();
  mockRpc.mockResolvedValueOnce({ data: null, error: { message: 'x' } });
  expect(await loadCourtReports('c1')).toBeNull();

  mockRpc.mockResolvedValueOnce({ data: { id: 't', state: 'held' }, error: null });
  expect(await postTip('k1', 'Net sags')).toEqual({ state: 'held' });
  expect(mockRpc).toHaveBeenLastCalledWith('post_court_tip', { p_checkin_id: 'k1', p_body: 'Net sags' });

  mockRpc.mockResolvedValueOnce({ data: null, error: { message: 'You already reported a price for this session.' } });
  await expect(reportPrice('k1', 9500, true)).rejects.toThrow('You already reported a price for this session.');

  mockRpc.mockResolvedValueOnce({ data: 'r1', error: null });
  await reportTip('t1', 'spam');
  expect(mockRpc).toHaveBeenLastCalledWith('report_content', { p_kind: 'tip', p_target: 't1', p_reason: 'spam' });
  expect(mockAlert).toHaveBeenCalled();
});
