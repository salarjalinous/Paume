import { useEffect, useMemo, useState } from 'react';

import { useSession } from '@/lib/auth/session';
import { useTopicVersion } from '@/lib/data/refresh';
import { loadMyHitLogs } from '@/lib/hitlog/api';
import type { HitLog } from '@/lib/hitlog/hitlog';

export type HitLogs = {
  status: 'loading' | 'signed-out' | 'ready';
  logs: HitLog[];
  /** By check-in id. */
  byCheckin: Map<string, HitLog>;
  error: string | null;
};

type Loaded = { userId: string; logs: HitLog[]; error: string | null };

/**
 * The signed-in player's own hit logs (docs/specs/hit-log.md), for Stadium, the check-ins
 * list and the year in review. Reloads after a save (topic `hitlog`). Signed out there is
 * nothing, and one account's logs never show after a switch.
 */
export function useHitLogs(): HitLogs {
  const session = useSession();
  const userId = session?.user.id ?? null;
  const version = useTopicVersion('hitlog');
  const [loaded, setLoaded] = useState<Loaded | null>(null);

  useEffect(() => {
    if (!userId) return;
    let live = true;
    loadMyHitLogs().then(
      (logs) => live && setLoaded({ userId, logs, error: null }),
      (e: unknown) =>
        live &&
        setLoaded((prev) => ({
          userId,
          logs: prev?.userId === userId ? prev.logs : [],
          error: e instanceof Error ? e.message : String(e),
        })),
    );
    return () => {
      live = false;
    };
  }, [userId, version]);

  const mine = loaded && loaded.userId === userId ? loaded : null;
  const logs = useMemo(() => mine?.logs ?? [], [mine]);
  const byCheckin = useMemo(() => new Map(logs.map((l) => [l.checkinId, l])), [logs]);
  const status: HitLogs['status'] = session === undefined ? 'loading' : !userId ? 'signed-out' : mine ? 'ready' : 'loading';
  return { status, logs, byCheckin, error: mine?.error ?? null };
}
