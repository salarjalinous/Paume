import { useEffect, useState } from 'react';

import { EMPTY_SUMMARY, type CourtSummaryData } from '@/lib/courts/summary';

/**
 * Ratings, score, and busyness for a court page. Returns the empty summary until the
 * ratings, ranking, and busyness views exist (docs/specs/ratings.md, ranking.md,
 * busyness.md); the page renders its empty states meanwhile.
 */
export function useCourtSummary(courtId: string | null, load?: (id: string) => Promise<CourtSummaryData | null>) {
  return useCourtSummaryState(courtId, load).data;
}

/** The summary plus `loaded`: true once the load for this court finished (or there is none). */
export function useCourtSummaryState(
  courtId: string | null,
  load?: (id: string) => Promise<CourtSummaryData | null>,
): { data: CourtSummaryData; loaded: boolean } {
  const [state, setState] = useState<{ id: string; data: CourtSummaryData } | null>(null);
  useEffect(() => {
    if (!courtId || !load) return;
    let live = true;
    load(courtId)
      .then((d) => live && setState({ id: courtId, data: d ?? EMPTY_SUMMARY }))
      .catch(() => live && setState({ id: courtId, data: EMPTY_SUMMARY }));
    return () => {
      live = false;
    };
  }, [courtId, load]);
  const done = !!courtId && state?.id === courtId;
  return { data: done ? state.data : EMPTY_SUMMARY, loaded: done || !load };
}
