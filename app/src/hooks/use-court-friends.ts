import { useEffect, useState } from 'react';

import { useSession } from '@/lib/auth/session';
import { useTopicVersion } from '@/lib/data/refresh';
import { EMPTY_COURT_FRIENDS, type CourtFriends } from '@/lib/social/friends';

/**
 * Friends on a court page: who played here (released check-ins only) and how many friends
 * rank it. Signed in only; the server also requires the social gate (18+, terms) and
 * answers nothing for members clubs and schools. Any failure shows nothing. Kept per
 * account, so a sign-out or switch clears it at once.
 */
export function useCourtFriends(courtId: string | null, load: (id: string) => Promise<CourtFriends>): CourtFriends {
  const userId = useSession()?.user.id ?? null;
  const summaryVersion = useTopicVersion('court-summary');
  const key = courtId && userId ? `${courtId}|${userId}` : null;
  const [state, setState] = useState<{ key: string; data: CourtFriends } | null>(null);
  useEffect(() => {
    if (!key || !courtId) return;
    let live = true;
    load(courtId).then(
      (d) => live && setState({ key, data: d }),
      () => live && setState({ key, data: EMPTY_COURT_FRIENDS }),
    );
    return () => {
      live = false;
    };
  }, [key, courtId, load, summaryVersion]);
  return key && state?.key === key ? state.data : EMPTY_COURT_FRIENDS;
}
