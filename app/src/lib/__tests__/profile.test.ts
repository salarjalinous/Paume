import AsyncStorage from '@react-native-async-storage/async-storage';

import { AccountDeletionHeld, deleteAccount, loadProfile, signOut } from '@/lib/auth/profile';

import { captureAnalytics, expectNoPlace } from '@/__tests__/support/analytics';

jest.mock('@react-native-async-storage/async-storage', () =>
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
const mockQuery: { result: { data: unknown; error: unknown } } = { result: { data: null, error: null } };
const mockSignOut = jest.fn(async () => ({ error: null }));
const mockInvoke = jest.fn(async () => ({ error: null }));
jest.mock('@/lib/supabase', () => {
  const chain = { select: () => chain, eq: () => chain, maybeSingle: async () => mockQuery.result };
  return {
    getSupabase: () => ({
      from: () => chain,
      auth: { signOut: mockSignOut, getSession: async () => ({ data: { session: null } }) },
      functions: { invoke: mockInvoke },
    }),
  };
});

beforeEach(() => AsyncStorage.clear());

it('falls back to the last loaded profile for the same user when offline', async () => {
  mockQuery.result = { data: { id: 'u1', username: 'salar', created_at: '2026-12-13T20:00:00Z' }, error: null };
  expect(await loadProfile('u1')).toEqual({ id: 'u1', username: 'salar', memberSince: '2026-12-13T20:00:00Z' });
  mockQuery.result = { data: null, error: { message: 'TypeError: Network request failed' } };
  expect((await loadProfile('u1'))?.username).toBe('salar');
  expect(await loadProfile('u2')).toBeNull();
});

it('returns null and forgets the cache when the profile is gone', async () => {
  mockQuery.result = { data: { id: 'u1', username: 'salar', created_at: '2026-12-13T20:00:00Z' }, error: null };
  await loadProfile('u1');
  mockQuery.result = { data: null, error: null };
  expect(await loadProfile('u1')).toBeNull();
  mockQuery.result = { data: null, error: { message: 'offline' } };
  expect(await loadProfile('u1')).toBeNull();
});

it('sign-out removes the cached profile from the phone', async () => {
  mockQuery.result = { data: { id: 'u1', username: 'salar', created_at: '2026-12-13T20:00:00Z' }, error: null };
  await loadProfile('u1');
  await signOut();
  expect(mockSignOut).toHaveBeenCalled();
  // The cache is gone: offline, nobody is remembered.
  mockQuery.result = { data: null, error: { message: 'offline' } };
  expect(await loadProfile('u1')).toBeNull();
});

it('sign-out removes the ranked list from the phone', async () => {
  await AsyncStorage.setItem('paume.ranking.v1', JSON.stringify(['c1', 'c2']));
  await signOut();
  expect(await AsyncStorage.getItem('paume.ranking.v1')).toBeNull();
});

it('deleting the account removes the ranked list and the cached profile from the phone', async () => {
  await AsyncStorage.setItem('paume.ranking.v1', JSON.stringify(['c1']));
  await AsyncStorage.setItem('paume.profile.v1', JSON.stringify({ id: 'u1', username: 'salar' }));
  await deleteAccount();
  expect(mockInvoke).toHaveBeenCalledWith('delete-account', { method: 'POST' });
  expect(await AsyncStorage.getItem('paume.ranking.v1')).toBeNull();
  expect(await AsyncStorage.getItem('paume.profile.v1')).toBeNull();
});

describe('account_deleted', () => {
  it('is sent once the server deleted the account, with no account id, then the phone signs out', async () => {
    const analytics = captureAnalytics();
    try {
      await deleteAccount();
      expect(analytics.events('account_deleted')).toEqual([{}]);
      expectNoPlace(analytics.events('account_deleted')[0], ['u1', 'salar']);
      expect(mockSignOut).toHaveBeenCalled();
    } finally {
      analytics.restore();
    }
  });

  it('is not sent when the deletion fails', async () => {
    const analytics = captureAnalytics();
    mockInvoke.mockImplementationOnce(async () => ({ error: { message: 'offline' } }) as never);
    try {
      await expect(deleteAccount()).rejects.toThrow('offline');
      expect(analytics.events('account_deleted')).toEqual([]);
    } finally {
      analytics.restore();
    }
  });
});

it('a legal hold stops the deletion with the server\'s message and keeps the phone signed in', async () => {
  const analytics = captureAnalytics();
  mockSignOut.mockClear();
  const message = 'This account is on hold, so it cannot be deleted yet.';
  mockInvoke.mockImplementationOnce(
    async () => ({ error: { message: 'non-2xx', context: { json: async () => ({ error: 'held', message }) } } }) as never,
  );
  try {
    const err = await deleteAccount().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AccountDeletionHeld);
    expect((err as Error).message).toBe(message);
    expect(mockSignOut).not.toHaveBeenCalled();
    expect(analytics.events('account_deleted')).toEqual([]);
  } finally {
    analytics.restore();
  }
});
