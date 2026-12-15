import { useEffect, useState } from 'react';

import { EMPTY_ACCESS, type CourtAccessInfo } from '@/lib/courts/access';

/**
 * Who can play at a court and what it costs, for the court page. `loaded` turns true once
 * the load for this court finished; until then the page shows the access line it has.
 */
export function useCourtAccess(
  courtId: string | null,
  load?: (id: string) => Promise<CourtAccessInfo | null>,
): { data: CourtAccessInfo; loaded: boolean } {
  const [state, setState] = useState<{ id: string; data: CourtAccessInfo } | null>(null);
  useEffect(() => {
    if (!courtId || !load) return;
    let live = true;
    load(courtId)
      .then((d) => live && setState({ id: courtId, data: d ?? EMPTY_ACCESS }))
      .catch(() => live && setState({ id: courtId, data: EMPTY_ACCESS }));
    return () => {
      live = false;
    };
  }, [courtId, load]);
  const done = !!courtId && state?.id === courtId;
  return { data: done ? state.data : EMPTY_ACCESS, loaded: done || !load };
}
