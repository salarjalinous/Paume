import AsyncStorage from '@react-native-async-storage/async-storage';

/**
 * The player's personal ranked list, best first, kept on this phone until the ranking
 * tables land (docs/specs/ranking.md section 2). Court ids only, no places or times.
 */
const KEY = 'paume.ranking.v1';

export async function loadRanking(): Promise<string[]> {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export async function saveRanking(list: readonly string[]): Promise<void> {
  await AsyncStorage.setItem(KEY, JSON.stringify([...new Set(list)])).catch(() => undefined);
}
