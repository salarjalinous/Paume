import { useEffect, useState } from 'react';

import { useTopicVersion } from '@/lib/data/refresh';
import { EMPTY_TRUST, type RatingTrust } from '@/lib/ratings/trust';

/**
 * A court's trust figures (spread per meter, regulars and first visits). Public aggregates,
 * the same for every viewer; reloads with the court's summary (topic `court-summary`).
 */
export function useRatingTrust(courtId: string | null, load: (id: string) => Promise<RatingTrust>): RatingTrust {
  const version = useTopicVersion('court-summary');
  const [state, setState] = useState<{ id: string; data: RatingTrust } | null>(null);
  useEffect(() => {
    if (!courtId) return;
    let live = true;
    load(courtId).then(
      (d) => live && setState({ id: courtId, data: d }),
      () => live && setState((prev) => (prev?.id === courtId ? prev : { id: courtId, data: EMPTY_TRUST })),
    );
    return () => {
      live = false;
    };
  }, [courtId, load, version]);
  return courtId && state?.id === courtId ? state.data : EMPTY_TRUST;
}
