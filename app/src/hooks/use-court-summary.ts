import { useEffect, useState } from 'react';

import { EMPTY_SUMMARY, type CourtSummaryData } from '@/lib/courts/summary';

/**
 * Ratings, score, and busyness for a court page. Returns the empty summary until the
 * ratings, ranking, and busyness views exist (docs/specs/ratings.md, ranking.md,
 * busyness.md); the page renders its empty states meanwhile.
 */
export function useCourtSummary(courtId: string | null, load?: (id: string) => Promise<CourtSummaryData | null>) {
  const [data, setData] = useState<CourtSummaryData>(EMPTY_SUMMARY);
  useEffect(() => {
    if (!courtId || !load) return;
    let live = true;
    load(courtId)
      .then((d) => {
        if (live && d) setData(d);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [courtId, load]);
  return data;
}
