import AsyncStorage from '@react-native-async-storage/async-storage';

import * as AppleAuthentication from 'expo-apple-authentication';

import { AccountDeletionHeld, deleteAccount, loadProfile, signOut } from '@/lib/auth/profile';

import { captureAnalytics, expectNoPlace } from '@/__tests__/support/analytics';

jest.mock('@react-native-async-storage/async-storage', () =>
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
const mockQuery: { result: { data: unknown; error: unknown } } = { result: { data: null, error: null } };
const mockSignOut = jest.fn(async () => ({ error: null }));
const mockInvoke = jest.fn(async (..._args: unknown[]) => ({ data: null as unknown, error: null as unknown }));
const mockSession: { user: unknown } = { user: null };
jest.mock('expo-apple-authentication', () => ({
  isAvailableAsync: jest.fn(async () => true),
  signInAsync: jest.fn(async () => ({ authorizationCode: 'fresh-code', identityToken: 'id' })),
}));
jest.mock('@/lib/supabase', () => {
  const chain = { select: () => chain, eq: () => chain, maybeSingle: async () => mockQuery.result };
  return {
    getSupabase: () => ({
      from: () => chain,
      auth: {
        signOut: mockSignOut,
        getSession: async () => ({ data: { session: mockSession.user ? { user: mockSession.user } : null } }),
      },
      functions: { invoke: mockInvoke },
    }),
  };
});

beforeEach(() => {
  mockSession.user = null;
  mockInvoke.mockClear();
  (AppleAuthentication.signInAsync as jest.Mock).mockClear();
  return AsyncStorage.clear();
});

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

describe('Sign in with Apple revocation', () => {
  const appleUser = { id: 'u1', identities: [{ provider: 'apple' }], app_metadata: { providers: ['apple'] } };

  it('an Apple account signs in with Apple again and sends the fresh code with the request', async () => {
    mockSession.user = appleUser;
    mockInvoke.mockImplementationOnce(async () => ({ data: { deleted: true, apple_revoked: true }, error: null }));
    expect(await deleteAccount({ revokeApple: true })).toEqual({ appleRevoked: true });
    expect(AppleAuthentication.signInAsync).toHaveBeenCalledWith({ requestedScopes: [] });
    expect(mockInvoke).toHaveBeenCalledWith('delete-account', {
      method: 'POST',
      body: { apple_authorization_code: 'fresh-code' },
    });
  });

  it('canceling the Apple sheet still deletes, and the app learns Paume is still on the Apple ID', async () => {
    mockSession.user = appleUser;
    (AppleAuthentication.signInAsync as jest.Mock).mockImplementationOnce(async () => {
      throw Object.assign(new Error('canceled'), { code: 'ERR_REQUEST_CANCELED' });
    });
    mockInvoke.mockImplementationOnce(async () => ({ data: { deleted: true, apple_revoked: false }, error: null }));
    expect(await deleteAccount({ revokeApple: true })).toEqual({ appleRevoked: false });
    expect(mockInvoke).toHaveBeenCalledWith('delete-account', { method: 'POST' });
    expect(mockSignOut).toHaveBeenCalled();
  });

  it('a Google account never sees the Apple sheet', async () => {
    mockSession.user = { id: 'u1', identities: [{ provider: 'google' }], app_metadata: { providers: ['google'] } };
    expect(await deleteAccount({ revokeApple: true })).toEqual({ appleRevoked: null });
    expect(AppleAuthentication.signInAsync).not.toHaveBeenCalled();
    expect(mockInvoke).toHaveBeenCalledWith('delete-account', { method: 'POST' });
  });

  it('without revokeApple (the under-13 path) no sheet opens', async () => {
    mockSession.user = appleUser;
    await deleteAccount();
    expect(AppleAuthentication.signInAsync).not.toHaveBeenCalled();
  });
});
