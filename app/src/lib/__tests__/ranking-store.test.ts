import AsyncStorage from '@react-native-async-storage/async-storage';

import { clearRanking, loadRanking, saveRanking } from '@/lib/ranking/store';

jest.mock('@react-native-async-storage/async-storage', () =>
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
// Signed out: the list lives only on this phone.
jest.mock('@/lib/supabase', () => ({ getSupabase: () => null }));

beforeEach(() => AsyncStorage.clear());

it('keeps the ranked list on the phone under paume.ranking.v1', async () => {
  await saveRanking(['a', 'b', 'a']);
  expect(await AsyncStorage.getItem('paume.ranking.v1')).toBe(JSON.stringify(['a', 'b']));
  expect(await loadRanking()).toEqual(['a', 'b']);
});

it('clearRanking removes the local list', async () => {
  await saveRanking(['a', 'b']);
  await clearRanking();
  expect(await AsyncStorage.getItem('paume.ranking.v1')).toBeNull();
  expect(await loadRanking()).toEqual([]);
});

it('clearRanking is safe when storage fails', async () => {
  jest.mocked(AsyncStorage.removeItem).mockRejectedValueOnce(new Error('disk'));
  await expect(clearRanking()).resolves.toBeUndefined();
});
