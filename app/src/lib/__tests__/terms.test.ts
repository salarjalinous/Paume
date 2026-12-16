import { acceptCurrentTerms, recordTermsAtSignIn, termsNeeded, termsStatus } from '@/lib/legal/terms';
import { socialGate, termsCurrent } from '@/lib/social/api';
import { streakDates } from '@/lib/streak/weekly';

const mockDb: { current: string; profile: { terms_version: string | null } | null; acceptError: unknown } = {
  current: '2027-02-01',
  profile: { terms_version: '2026-12-14' },
  acceptError: null,
};
const mockRpc = jest.fn(async (fn: string, _args?: unknown) =>
  fn === 'current_terms_version' ? { data: mockDb.current, error: null } : { data: null, error: mockDb.acceptError },
);
jest.mock('@/lib/supabase', () => {
  const chain = {
    select: () => chain,
    eq: () => chain,
    maybeSingle: async () => ({ data: mockDb.profile, error: null }),
  };
  return { getSupabase: () => ({ from: () => chain, rpc: (fn: string, args?: unknown) => mockRpc(fn, args) }) };
});

beforeEach(() => {
  mockRpc.mockClear();
  mockDb.current = '2027-02-01';
  mockDb.profile = { terms_version: '2026-12-14' };
  mockDb.acceptError = null;
});

it('reads the current version from the server and compares', async () => {
  const s = await termsStatus('u1');
  expect(s).toEqual({ current: '2027-02-01', accepted: '2026-12-14' });
  expect(termsNeeded(s!)).toBe(true);
  expect(termsNeeded({ current: 'a', accepted: 'a' })).toBe(false);
  expect(termsNeeded({ current: 'a', accepted: null })).toBe(true);
});

it('at sign-in, records the server version once and only when it is missing', async () => {
  expect(await recordTermsAtSignIn('u1')).toBe(true);
  expect(mockRpc).toHaveBeenCalledWith('accept_terms', { p_version: '2027-02-01' });
  mockRpc.mockClear();
  mockDb.profile = { terms_version: '2027-02-01' };
  expect(await recordTermsAtSignIn('u1')).toBe(false);
  expect(mockRpc.mock.calls.some(([fn]) => fn === 'accept_terms')).toBe(false);
});

it('never throws at sign-in; the launch check asks later', async () => {
  mockDb.acceptError = { message: 'offline' };
  expect(await recordTermsAtSignIn('u1')).toBe(false);
  await expect(acceptCurrentTerms()).rejects.toThrow('offline');
});

it('only accept_terms is called: never set_age_band', async () => {
  await acceptCurrentTerms();
  expect(mockRpc.mock.calls.map(([fn]) => fn)).toEqual(['current_terms_version', 'accept_terms']);
});

it('the social gate wants the current version, not just any agreement', () => {
  const p = { username: 'a', age_band: '18_plus' as const, terms_accepted_at: '2026-12-15', terms_version: '2026-12-14' };
  expect(socialGate(p, '2026-12-14')).toBe('ready');
  expect(socialGate(p, '2027-02-01')).toBe('needs_terms');
  expect(termsCurrent({ ...p, terms_accepted_at: null }, '2026-12-14')).toBe(false);
});

it('streaks leave out review-mode check-ins', () => {
  const d = (s: string) => new Date(s);
  expect(
    streakDates([
      { status: 'verified', reasons: ['inside_geofence'], checkedInAt: d('2026-12-14') },
      { status: 'verified', reasons: ['review_mode'], checkedInAt: d('2026-12-07') },
      { status: 'pending', reasons: [], checkedInAt: d('2026-11-30') },
      { status: 'verified', checkedInAt: d('2026-11-23') },
    ]),
  ).toEqual([d('2026-12-14'), d('2026-11-23')]);
});
