import AsyncStorage from '@react-native-async-storage/async-storage';

import { invalidate } from '@/lib/data/refresh';
import { clearSetAside, setAsideForLater } from '@/lib/ranking/set-aside';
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
  await clearSetAside();
  invalidate('ranking');
}

/** Saves the list here and, when signed in, on the server with the answers that placed a court. */
export async function saveRanking(list: readonly string[], answers: readonly Comparison[] = []): Promise<void> {
  await saveLocal(list);
  await saveRemote(list, answers);
  // Stadium's top courts, Ranked, and the court page's "You rank it" follow the new list.
  invalidate('ranking', 'court-summary');
}

/** The outcome of an edit to the list: the server's list, best first, or a message for the player. */
export type ListEdit = { ok: true; list: string[] } | { ok: false; message: string };

const EDIT_FAILED = 'Could not change your list. Check your connection and try again.';
/** Errors the edit functions raise with a message written for players (rate limit, sign-in, not on the list). */
const PLAYER_MESSAGES = new Set(['54000', '42501', 'P0002', '22023']);

/**
 * Runs one list edit on the server (`remove_ranked_court`, `move_ranked_court`), which keeps
 * the list contiguous and stores or withdraws the head-to-head picks (Rule 3; scores stay
 * server side). The phone's copy is replaced with the server's answer, so the next load does
 * not send an old list back up.
 */
async function editRemote(fn: string, args: Record<string, unknown>): Promise<ListEdit> {
  const supabase = getSupabase();
  if (!supabase) return { ok: false, message: 'Sign in to change your list.' };
  try {
    const { data: auth } = await supabase.auth.getSession();
    if (!auth.session) return { ok: false, message: 'Sign in to change your list.' };
    const { data, error } = await supabase.rpc(fn, args);
    if (error) return { ok: false, message: PLAYER_MESSAGES.has(error.code) && error.message ? error.message : EDIT_FAILED };
    const list = Array.isArray(data) ? data.filter((x): x is string => typeof x === 'string') : [];
    await saveLocal(list);
    invalidate('ranking', 'court-summary');
    return { ok: true, list };
  } catch {
    return { ok: false, message: EDIT_FAILED };
  }
}

/** Takes a court off the list. The server withdraws the player's picks about it too. */
export async function removeRankedCourt(courtId: string): Promise<ListEdit> {
  const r = await editRemote('remove_ranked_court', { p_court_id: courtId });
  // Taken off on purpose: Stadium's "Rank later" does not ask about it again.
  if (r.ok) await setAsideForLater(courtId);
  return r;
}

/** Moves a court up (negative steps) or down; each court it passes becomes a pick on the server. */
export function moveRankedCourt(courtId: string, steps: number): Promise<ListEdit> {
  return editRemote('move_ranked_court', { p_court_id: courtId, p_steps: steps });
}
