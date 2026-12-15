import { useEffect, useState } from 'react';

import type { CourtBrief } from '@/lib/courts/brief';

/**
 * The newest "Word on the court" brief for the court page. `data` stays null until the load
 * for this court finished, and when there is no brief; the page then shows nothing.
 */
export function useCourtBrief(
  courtId: string | null,
  load?: (id: string) => Promise<CourtBrief | null>,
): { data: CourtBrief | null; loaded: boolean } {
  const [state, setState] = useState<{ id: string; data: CourtBrief | null } | null>(null);
  useEffect(() => {
    if (!courtId || !load) return;
    let live = true;
    load(courtId)
      .then((d) => live && setState({ id: courtId, data: d ?? null }))
      .catch(() => live && setState({ id: courtId, data: null }));
    return () => {
      live = false;
    };
  }, [courtId, load]);
  const done = !!courtId && state?.id === courtId;
  return { data: done ? state.data : null, loaded: done || !load };
}
