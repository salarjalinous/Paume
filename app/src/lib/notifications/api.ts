import AsyncStorage from '@react-native-async-storage/async-storage';

import { getSupabase } from '@/lib/supabase';

import { devicePlatform, expoPushToken, notificationPermission } from './device';
import { type NotificationPrefs, withDefaults } from './kinds';

/** The token this phone registered, so sign out can remove it. */
const TOKEN_KEY = 'paume.push.token.v1';

const PREF_COLUMNS =
  'friend_request, friend_accepted, hit_joined, hit_left, hit_cancelled, hit_reminder, weekly_open, ' +
  'court_alert, rate_nudge, streak_reminder, permit_reminder, weekly_prompted_at, quiet_hours';

/**
 * Saves this phone's push token for the signed-in player (register_push_token), when
 * notifications are allowed. Quietly does nothing otherwise. Returns whether it saved.
 */
export async function registerThisDevice(): Promise<boolean> {
  const supabase = getSupabase();
  const platform = devicePlatform();
  if (!supabase || !platform) return false;
  if ((await notificationPermission()) !== 'granted') return false;
  const token = await expoPushToken();
  if (!token) return false;
  const { error } = await supabase.rpc('register_push_token', { p_token: token, p_platform: platform });
  if (error) return false;
  await AsyncStorage.setItem(TOKEN_KEY, token).catch(() => undefined);
  return true;
}

/** Sign out: this phone stops getting the account's notifications. Never throws. */
export async function forgetThisDevice(): Promise<void> {
  try {
    const token = await AsyncStorage.getItem(TOKEN_KEY);
    if (token) await getSupabase()?.from('push_tokens').delete().eq('token', token);
    await AsyncStorage.removeItem(TOKEN_KEY);
  } catch {
    // Offline: the token moves to whoever signs in next, or Expo reports it dead.
  }
}

export async function loadPrefs(): Promise<NotificationPrefs> {
  const supabase = getSupabase();
  if (!supabase) return withDefaults(null);
  const { data, error } = await supabase.from('notification_prefs').select(PREF_COLUMNS).maybeSingle();
  if (error) throw new Error(error.message);
  return withDefaults(data as Record<string, unknown> | null);
}

/** Saves some switches: updates the player's row, or makes it with the rest at defaults. */
export async function savePrefs(userId: string, patch: Partial<NotificationPrefs>): Promise<void> {
  const supabase = getSupabase();
  if (!supabase) return;
  const updated = await supabase.from('notification_prefs').update(patch).eq('user_id', userId).select('user_id');
  if (updated.error) throw new Error(updated.error.message);
  if ((updated.data ?? []).length > 0) return;
  const inserted = await supabase.from('notification_prefs').insert({ user_id: userId, ...patch });
  if (inserted.error) throw new Error(inserted.error.message);
}
