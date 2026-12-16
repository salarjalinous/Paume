import { router, type Href } from 'expo-router';
import { useEffect } from 'react';

import { useSession } from '@/lib/auth/session';
import { termsNeeded, termsStatus } from '@/lib/legal/terms';

// Once per launch: the first session the app sees decides it.
let checked = false;

/** For tests: forget that this launch already checked. */
export function resetTermsCheck() {
  checked = false;
}

/**
 * On launch, an account already signed in whose agreed terms version is not the server's current
 * one is asked once, on app/terms-update.tsx. A sign-in during this launch is not checked here:
 * the sign-in screen records the agreement itself (recordTermsAtSignIn). Offline, nothing is
 * asked; the next launch tries again.
 */
export function TermsCheck() {
  const session = useSession();
  useEffect(() => {
    if (session === undefined || checked) return;
    checked = true;
    if (!session) return;
    // Not cancelled on a session change: a token refresh must not drop the question.
    termsStatus(session.user.id).then(
      (s) => {
        if (s && termsNeeded(s)) router.push('/terms-update' as Href);
      },
      () => undefined,
    );
  }, [session]);
  return null;
}
