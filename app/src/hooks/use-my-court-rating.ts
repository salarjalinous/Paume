import { useEffect, useState } from 'react';

import { useSession } from '@/lib/auth/session';
import { useTopicVersion } from '@/lib/data/refresh';
import { EMPTY_MY_RATING, type MyCourtRating } from '@/lib/ratings/api';

/**
 * The signed-in player's own side of a court page: their rating (private to them), a check-in
 * they can rate now, and a court they can rank. Kept per account, so a sign-out or switch
 * clears it at once; reloads after a check-in or a rating (topics `checkins`, `court-summary`).
 */
export function useMyCourtRating(
  courtId: string | null,
  load: (id: string) => Promise<MyCourtRating>,
): MyCourtRating {
  const userId = useSession()?.user.id ?? null;
  const summaryVersion = useTopicVersion('court-summary');
  const checkinsVersion = useTopicVersion('checkins');
  const key = courtId && userId ? `${courtId}|${userId}` : null;
  const [state, setState] = useState<{ key: string; data: MyCourtRating } | null>(null);
  useEffect(() => {
    if (!key || !courtId) return;
    let live = true;
    load(courtId).then(
      (d) => live && setState({ key, data: d }),
      () => live && setState((prev) => (prev?.key === key ? prev : { key, data: EMPTY_MY_RATING })),
    );
    return () => {
      live = false;
    };
  }, [key, courtId, load, summaryVersion, checkinsVersion]);
  return key && state?.key === key ? state.data : EMPTY_MY_RATING;
}
