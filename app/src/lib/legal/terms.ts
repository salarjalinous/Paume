import { getSupabase } from '@/lib/supabase';

/**
 * Terms acceptance (founder approval 2026-12-16; docs/specs/auth.md, Terms). The sign-in screen
 * says "By continuing, you agree to the Terms of use and the Privacy policy." After a successful
 * sign-in the app records that agreement on the profile (accept_terms: profiles.terms_version and
 * terms_accepted_at, never the age). When the server's version changes later, the next launch
 * asks once on a short screen (app/terms-update.tsx). The version comes from the server
 * (current_terms_version), so a new version needs no app release.
 */

export type TermsStatus = { current: string; accepted: string | null };

/** The terms version the server holds as current. */
export async function currentTermsVersion(): Promise<string> {
  const { data, error } = await getSupabase()!.rpc('current_terms_version');
  if (error || typeof data !== 'string') throw new Error(error?.message ?? 'No terms version.');
  return data;
}

/** The current version and the one this account last agreed to; null without a profile row. */
export async function termsStatus(userId: string): Promise<TermsStatus | null> {
  const [current, profile] = await Promise.all([
    currentTermsVersion(),
    getSupabase()!.from('profiles').select('terms_version').eq('id', userId).maybeSingle(),
  ]);
  if (profile.error) throw new Error(profile.error.message);
  if (!profile.data) return null;
  return { current, accepted: (profile.data as { terms_version: string | null }).terms_version ?? null };
}

export const termsNeeded = (s: TermsStatus) => s.accepted !== s.current;

/** Records agreement to the current version (accept_terms). Leaves the age band alone. */
export async function acceptCurrentTerms(version?: string): Promise<void> {
  const v = version ?? (await currentTermsVersion());
  const { error } = await getSupabase()!.rpc('accept_terms', { p_version: v });
  if (error) throw new Error(error.message);
}

/**
 * Right after a successful sign-in: the person just tapped Continue under the terms line, so the
 * current version is recorded when the account has not agreed to it yet. Never throws: when it
 * fails, the next launch asks on the terms screen instead.
 */
export async function recordTermsAtSignIn(userId: string): Promise<boolean> {
  try {
    const s = await termsStatus(userId);
    if (!s || !termsNeeded(s)) return false;
    await acceptCurrentTerms(s.current);
    return true;
  } catch {
    return false;
  }
}
