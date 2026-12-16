import { useEffect, useState } from 'react';

import { useSession } from '@/lib/auth/session';
import { EMPTY_SUMMARY, type CourtSummaryData } from '@/lib/courts/summary';
import { useTopicVersion } from '@/lib/data/refresh';

/**
 * Ratings, score, and busyness for a court page. Returns the empty summary until the
 * ratings, ranking, and busyness views exist (docs/specs/ratings.md, ranking.md,
 * busyness.md); the page renders its empty states meanwhile.
 */
export function useCourtSummary(courtId: string | null, load?: (id: string) => Promise<CourtSummaryData | null>) {
  return useCourtSummaryState(courtId, load).data;
}

/**
 * The summary plus `loaded`: true once the load for this court finished (or there is none).
 * Reloads in place after a check-in, rating, or rank (topic `court-summary`). The summary
 * carries "You rank it", so it is kept per account: a sign-out or switch clears it at once.
 */
export function useCourtSummaryState(
  courtId: string | null,
  load?: (id: string) => Promise<CourtSummaryData | null>,
): { data: CourtSummaryData; loaded: boolean } {
  const userId = useSession()?.user.id ?? null;
  const version = useTopicVersion('court-summary');
  const key = courtId ? `${courtId}|${userId ?? ''}` : null;
  const [state, setState] = useState<{ key: string; data: CourtSummaryData } | null>(null);
  useEffect(() => {
    if (!key || !courtId || !load) return;
    let live = true;
    load(courtId).then(
      (d) => live && setState({ key, data: d ?? EMPTY_SUMMARY }),
      // A failed reload keeps what is on screen; a first load falls back to the empty page.
      () => live && setState((prev) => (prev?.key === key ? prev : { key, data: EMPTY_SUMMARY })),
    );
    return () => {
      live = false;
    };
  }, [key, courtId, load, version]);
  const done = !!key && state?.key === key;
  return { data: done ? state.data : EMPTY_SUMMARY, loaded: done || !load };
}
