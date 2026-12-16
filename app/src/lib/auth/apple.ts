import * as AppleAuthentication from 'expo-apple-authentication';
import * as Crypto from 'expo-crypto';

import { getSupabase } from '@/lib/supabase';

export type SignInResult = 'signed_in' | 'canceled';

/**
 * Native Sign in with Apple, exchanged for a Supabase session. No name or
 * email scopes: Paume only needs a stable account id; the username is chosen
 * in the app. A hashed nonce ties the Apple token to this request. The authorization
 * code is not used here; account deletion asks for a fresh one (appleCodeForDeletion).
 */
export async function signInWithApple(): Promise<SignInResult> {
  const supabase = getSupabase();
  if (!supabase) throw new Error('Sign-in is not configured in this build.');
  const rawNonce = Crypto.randomUUID() + Crypto.randomUUID();
  const hashedNonce = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, rawNonce);
  let credential: AppleAuthentication.AppleAuthenticationCredential;
  try {
    credential = await AppleAuthentication.signInAsync({ requestedScopes: [], nonce: hashedNonce });
  } catch (e) {
    if ((e as { code?: string }).code === 'ERR_REQUEST_CANCELED') return 'canceled';
    throw e;
  }
  if (!credential.identityToken) throw new Error('Apple did not return a sign-in token.');
  const { error } = await supabase.auth.signInWithIdToken({
    provider: 'apple',
    token: credential.identityToken,
    nonce: rawNonce,
  });
  if (error) throw new Error(error.message);
  return 'signed_in';
}

export const isAppleSignInAvailable = () => AppleAuthentication.isAvailableAsync();

/** Whether the signed-in account has a Sign in with Apple identity (Supabase user identities). */
export function hasAppleIdentity(
  user: { identities?: { provider: string }[] | null; app_metadata?: { providers?: unknown } } | null | undefined,
): boolean {
  if (!user) return false;
  if (user.identities?.some((i) => i.provider === 'apple')) return true;
  const providers = user.app_metadata?.providers;
  return Array.isArray(providers) && providers.includes('apple');
}

/**
 * Account deletion for an Apple account (Apple TN3194): Sign in with Apple once more for a fresh
 * authorization code, which delete-account exchanges and revokes so Paume leaves the person's
 * Apple ID. The code is sent once and never stored. Null when the person cancels or Apple is
 * unavailable: the account is still deleted, and the app explains how to remove Paume by hand.
 */
export async function appleCodeForDeletion(): Promise<string | null> {
  try {
    if (!(await AppleAuthentication.isAvailableAsync())) return null;
    const credential = await AppleAuthentication.signInAsync({ requestedScopes: [] });
    return credential.authorizationCode ?? null;
  } catch {
    return null;
  }
}
