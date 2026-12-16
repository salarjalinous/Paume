import { useEffect, useState } from 'react';

import { useSession } from '@/lib/auth/session';
import { useTopicVersion } from '@/lib/data/refresh';
import { loadSetAside } from '@/lib/ranking/set-aside';

/**
 * Courts the signed-in player set aside from "Rank later", from this phone. Empty signed out
 * or while loading; reloads with the list (topic `ranking`).
 */
export function useSetAside(): string[] {
  const userId = useSession()?.user.id ?? null;
  const version = useTopicVersion('ranking');
  const [state, setState] = useState<{ userId: string; ids: string[] } | null>(null);
  useEffect(() => {
    if (!userId) return;
    let live = true;
    loadSetAside().then((ids) => live && setState({ userId, ids }));
    return () => {
      live = false;
    };
  }, [userId, version]);
  return userId && state?.userId === userId ? state.ids : [];
}
