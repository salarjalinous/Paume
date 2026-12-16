import { useEffect, useState } from 'react';

import { useSession } from '@/lib/auth/session';
import { useTopicVersion } from '@/lib/data/refresh';
import { loadRanking } from '@/lib/ranking/store';

/**
 * The signed-in player's ranked list, best first. `null` while loading. Signed out it is
 * always empty: a list loaded for one account is never shown after sign-out or to the
 * next account (Rule 1). Reloads when the list is saved or cleared (topic `ranking`).
 */
export function useMyRanking(): string[] | null {
  const session = useSession();
  const userId = session?.user.id ?? null;
  const version = useTopicVersion('ranking');
  const [loaded, setLoaded] = useState<{ userId: string; list: string[] } | null>(null);

  useEffect(() => {
    if (!userId) return;
    let live = true;
    loadRanking().then(
      (list) => live && setLoaded({ userId, list }),
      () => live && setLoaded((prev) => (prev?.userId === userId ? prev : { userId, list: [] })),
    );
    return () => {
      live = false;
    };
  }, [userId, version]);

  if (session === undefined) return null;
  if (!userId) return [];
  return loaded?.userId === userId ? loaded.list : null;
}
