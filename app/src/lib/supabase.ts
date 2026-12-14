import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { AppState, Platform } from 'react-native';

/**
 * Returns a Supabase client when EXPO_PUBLIC_SUPABASE_URL and
 * EXPO_PUBLIC_SUPABASE_ANON_KEY are set, otherwise null (the app then uses the
 * bundled sample catalog).
 *
 * Sessions (Sign in with Apple and Google; decided 2026-12-13, Google on iPhone too 2026-12-14) persist on
 * device in encrypted storage (`lib/auth/secure-storage`). The publishable key
 * only grants what row-level security allows.
 */
let client: SupabaseClient | null | undefined;

function nativeStorage() {
  if (Platform.OS === 'web' || process.env.NODE_ENV === 'test') return undefined;
  // Loaded lazily so tests and web never touch Keychain modules.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { LargeSecureStore } = require('@/lib/auth/secure-storage') as typeof import('@/lib/auth/secure-storage');
  return new LargeSecureStore();
}

export function getSupabase(): SupabaseClient | null {
  if (client !== undefined) return client;
  const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;
  const storage = nativeStorage();
  client =
    url && anonKey
      ? createClient(url, anonKey, {
          auth: {
            storage,
            persistSession: storage !== undefined || Platform.OS === 'web',
            autoRefreshToken: true,
            detectSessionInUrl: false,
            // Google sign-in returns a one-time code (PKCE), never tokens in the URL.
            flowType: 'pkce',
          },
        })
      : null;
  return client;
}

// Refresh tokens only while the app is in the foreground (supabase-js guidance for React Native).
if (Platform.OS !== 'web' && process.env.NODE_ENV !== 'test') {
  AppState.addEventListener('change', (state) => {
    const auth = getSupabase()?.auth;
    if (!auth) return;
    if (state === 'active') auth.startAutoRefresh();
    else auth.stopAutoRefresh();
  });
}
