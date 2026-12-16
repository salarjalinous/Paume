import { useCallback, useEffect, useState } from 'react';

import { useSession } from '@/lib/auth/session';
import type { CourtReports } from '@/lib/courts/reports';
import { useTopicVersion } from '@/lib/data/refresh';

/**
 * What players report at a court: tips, conditions and crowd prices, plus the signed-in
 * player's own side. Kept per court and account, so a sign-out clears the player's part at
 * once; reloads after a check-in (topic `checkins`), a court page refresh (`court-summary`),
 * and `reload()` after the player reports something.
 */
export function useCourtReports(
  courtId: string | null,
  load?: (id: string) => Promise<CourtReports | null>,
): { data: CourtReports | null; loaded: boolean; reload: () => void } {
  const userId = useSession()?.user.id ?? null;
  const summaryVersion = useTopicVersion('court-summary');
  const checkinsVersion = useTopicVersion('checkins');
  const [tick, setTick] = useState(0);
  const key = courtId ? `${courtId}|${userId ?? ''}` : null;
  const [state, setState] = useState<{ key: string; data: CourtReports | null } | null>(null);
  useEffect(() => {
    if (!key || !courtId || !load) return;
    let live = true;
    load(courtId).then(
      (d) => live && setState({ key, data: d ?? null }),
      () => live && setState((prev) => (prev?.key === key ? prev : { key, data: null })),
    );
    return () => {
      live = false;
    };
  }, [key, courtId, load, summaryVersion, checkinsVersion, tick]);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  const done = !!key && state?.key === key;
  return { data: done ? state.data : null, loaded: done || !load, reload };
}
