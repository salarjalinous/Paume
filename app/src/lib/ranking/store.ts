import AsyncStorage from '@react-native-async-storage/async-storage';

import { invalidate } from '@/lib/data/refresh';
import type { Comparison } from '@/lib/ranking/insertion';
import { getSupabase } from '@/lib/supabase';

/**
 * The player's personal ranked list, best first (docs/specs/ranking.md section 2).
 *
 * The server (`court_rankings`, written only by `save_ranking`) is the source of truth
 * when signed in. A copy stays on this phone so the list works offline and before
 * sign-in; it holds court ids only, no places or times. The server keeps only courts
 * with a verified check-in (Rule 3), so its list can be shorter than the local one.
 */
const KEY = 'paume.ranking.v1';

async function loadLocal(): Promise<string[]> {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

async function saveLocal(list: readonly string[]): Promise<void> {
  await AsyncStorage.setItem(KEY, JSON.stringify([...new Set(list)])).catch(() => undefined);
}

/** The signed-in player's saved list, or null when there is no session or the call fails. */
async function loadRemote(): Promise<string[] | null> {
  const supabase = getSupabase();
  if (!supabase) return null;
  try {
    const { data: auth } = await supabase.auth.getSession();
    if (!auth.session) return null;
    const { data, error } = await supabase
      .from('court_rankings')
      .select('court_id, position')
      .order('position', { ascending: true });
    if (error || !data) return null;
    return (data as { court_id: string }[]).map((r) => r.court_id);
  } catch {
    return null;
  }
}

async function saveRemote(list: readonly string[], answers: readonly Comparison[]): Promise<void> {
  const supabase = getSupabase();
  if (!supabase) return;
  try {
    const { data: auth } = await supabase.auth.getSession();
    if (!auth.session) return;
    await supabase.rpc('save_ranking', { p_list: [...new Set(list)], p_comparisons: answers.slice(0, 20) });
  } catch {
    // Offline or not deployed yet: the local copy is kept and sent with the next save.
  }
}

export async function loadRanking(): Promise<string[]> {
  const local = await loadLocal();
  const remote = await loadRemote();
  if (remote === null) return local;
  if (remote.length === 0 && local.length > 0) {
    // First sign-in on this phone, or saved before the server had rankings: send it up.
    await saveRemote(local, []);
    return local;
  }
  await saveLocal(remote);
  return remote;
}

/**
 * Removes this phone's copy of the list. Called on sign-out and account deletion,
 * so the next person on this phone does not see (or upload) someone else's courts.
 */
export async function clearRanking(): Promise<void> {
  await AsyncStorage.removeItem(KEY).catch(() => undefined);
  invalidate('ranking');
}

/** Saves the list here and, when signed in, on the server with the answers that placed a court. */
export async function saveRanking(list: readonly string[], answers: readonly Comparison[] = []): Promise<void> {
  await saveLocal(list);
  await saveRemote(list, answers);
  // Stadium's top courts, Ranked, and the court page's "You rank it" follow the new list.
  invalidate('ranking', 'court-summary');
}
