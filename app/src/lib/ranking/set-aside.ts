import AsyncStorage from '@react-native-async-storage/async-storage';

import { invalidate } from '@/lib/data/refresh';

/**
 * Courts the player chose not to rank: "Not now" on Stadium's "Rank later", or taken off the
 * list on Ranked. Court ids only, on this phone, cleared with the list on sign-out
 * (clearRanking). Nothing here reaches the server.
 */
const KEY = 'paume.rank-later.set-aside.v1';

export async function loadSetAside(): Promise<string[]> {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export async function setAsideForLater(courtId: string): Promise<void> {
  const ids = await loadSetAside();
  if (!ids.includes(courtId)) {
    await AsyncStorage.setItem(KEY, JSON.stringify([...ids, courtId].slice(-200))).catch(() => undefined);
  }
  invalidate('ranking');
}

export async function clearSetAside(): Promise<void> {
  await AsyncStorage.removeItem(KEY).catch(() => undefined);
}
