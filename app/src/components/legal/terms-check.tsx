import { router, type Href } from 'expo-router';
import { useEffect } from 'react';

import { ageSkipped } from '@/lib/age/asked';
import { loadAgeBand } from '@/lib/age/band';
import { useSession } from '@/lib/auth/session';
import { termsNeeded, termsStatus } from '@/lib/legal/terms';

// Once per launch: the first session the app sees decides it.
let checked = false;

/** For tests: forget that this launch already checked. */
export function resetTermsCheck() {
  checked = false;
}

/**
 * On launch, for an account already signed in, two questions are asked once:
 * - its age, when the profile has no age band yet (app/age.tsx; founder decision 2026-12-17),
 *   unless this phone already offered it and the person chose "Not now" on Apple's prompt;
 * - the terms, when its agreed version is not the server's current one (app/terms-update.tsx).
 * Both: the age screen opens first and hands over to the terms screen. A sign-in during this
 * launch is not checked here: the sign-in screen asks the age and records the terms itself
 * (recordTermsAtSignIn). Offline, nothing is asked; the next launch tries again.
 */
export function TermsCheck() {
  const session = useSession();
  useEffect(() => {
    if (session === undefined || checked) return;
    checked = true;
    if (!session) return;
    const userId = session.user.id;
    // Not cancelled on a session change: a token refresh must not drop the question.
    Promise.all([
      termsStatus(userId).catch(() => null),
      loadAgeBand(userId),
      ageSkipped(userId),
    ]).then(
      ([terms, band, skipped]) => {
        const needTerms = !!terms && termsNeeded(terms);
        if (band === null && !skipped) {
          router.push({ pathname: '/age', params: needTerms ? { then: 'terms' } : {} } as unknown as Href);
        } else if (needTerms) {
          router.push('/terms-update' as Href);
        }
      },
      () => undefined,
    );
  }, [session]);
  return null;
}
