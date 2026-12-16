import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';

import { loadMyHits, type MyHit } from '@/lib/hits/api';
import { nextHit } from '@/lib/home/plans';

/**
 * The signed-in player's next hit (one they host or said they're in for), for Home's
 * "Upcoming" line. Reloads whenever the screen comes into view, since a hit can be planned,
 * joined or cancelled from a link at any time. Signed out, or on any failure, there is
 * none, and one account's hits never show after a switch (the answer is kept per user).
 */
export function useNextHit(userId: string | null, load: () => Promise<MyHit[]> = loadMyHits): MyHit | null {
  const [state, setState] = useState<{ hits: MyHit[]; userId: string } | null>(null);
  useFocusEffect(
    useCallback(() => {
      if (!userId) return;
      let live = true;
      load().then(
        (hits) => live && setState({ hits, userId }),
        () => live && setState({ hits: [], userId }),
      );
      return () => {
        live = false;
      };
    }, [userId, load]),
  );
  return userId && state?.userId === userId ? nextHit(state.hits, new Date()) : null;
}
