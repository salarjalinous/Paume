import * as Linking from 'expo-linking';
import * as WebBrowser from 'expo-web-browser';

import { getSupabase } from '@/lib/supabase';

import type { SignInResult } from './apple';

/** Where Google sends the user back to: paume://auth/callback (allow-listed in Supabase URL settings). */
export const GOOGLE_REDIRECT_PATH = 'auth/callback';

export const GOOGLE_FAILED = 'Google did not finish signing you in. Try again.';

/** Reads `code` or an error out of the redirect URL, without trusting anything else in it. */
export function parseOAuthRedirect(url: string): { code: string } | { error: string } {
  const query = url.includes('?') ? url.slice(url.indexOf('?') + 1).split('#')[0] : '';
  const params = new URLSearchParams(query);
  const code = params.get('code');
  if (code) return { code };
  return { error: params.get('error_description') ?? params.get('error') ?? 'Google did not finish signing you in.' };
}

/**
 * Google sign-in through Supabase OAuth with PKCE, in the system browser sheet
 * (ASWebAuthenticationSession on iOS, Custom Tabs on Android). No native Google
 * SDK: the free one cannot pass a nonce on iOS, and this flow needs none.
 * Supabase keeps the PKCE verifier in the app's secure storage and swaps the
 * one-time code for a session.
 */
export async function signInWithGoogle(): Promise<SignInResult> {
  const supabase = getSupabase();
  if (!supabase) throw new Error('Sign-in is not configured in this build.');
  const redirectTo = Linking.createURL(GOOGLE_REDIRECT_PATH);
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo, skipBrowserRedirect: true, queryParams: { prompt: 'select_account' } },
  });
  if (error || !data?.url) throw new Error(error?.message ?? 'Could not start Google sign-in.');
  const result = await WebBrowser.openAuthSessionAsync(data.url, redirectTo);
  if (result.type !== 'success') return 'canceled';
  const parsed = parseOAuthRedirect(result.url);
  // Fixed copy: on Android another app can fire the redirect with any error text.
  if ('error' in parsed) throw new Error(GOOGLE_FAILED);
  const { error: exchangeError } = await supabase.auth.exchangeCodeForSession(parsed.code);
  if (exchangeError) throw new Error(exchangeError.message);
  return 'signed_in';
}
