import AsyncStorage from '@react-native-async-storage/async-storage';

import { loadProfile, signOut } from '@/lib/auth/profile';

jest.mock('@react-native-async-storage/async-storage', () =>
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
const mockQuery: { result: { data: unknown; error: unknown } } = { result: { data: null, error: null } };
const mockSignOut = jest.fn(async () => ({ error: null }));
jest.mock('@/lib/supabase', () => {
  const chain = { select: () => chain, eq: () => chain, maybeSingle: async () => mockQuery.result };
  return { getSupabase: () => ({ from: () => chain, auth: { signOut: mockSignOut } }) };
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
