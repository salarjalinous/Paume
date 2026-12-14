import * as AppleAuthentication from 'expo-apple-authentication';
import * as Crypto from 'expo-crypto';

import { getSupabase } from '@/lib/supabase';

export type SignInResult = 'signed_in' | 'canceled';

/**
 * Native Sign in with Apple, exchanged for a Supabase session. No name or
 * email scopes: Paume only needs a stable account id; the username is chosen
 * in the app. A hashed nonce ties the Apple token to this request.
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
