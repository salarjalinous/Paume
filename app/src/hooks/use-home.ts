import { useEffect, useState } from 'react';

import { rememberCourts } from '@/lib/courts/cache';
import type { CourtSummaryData } from '@/lib/courts/summary';
import { loadCourtSummary } from '@/lib/courts/summary-api';
import type { LatLng, Court } from '@/lib/courts/types';
import {
  loadAreaWeather,
  loadCourtBusyness,
  loadFriendsPreview,
  loadHomeCourts,
  type HomeCourts,
} from '@/lib/home/api';
import type { AreaWeather } from '@/lib/home/briefs';
import type { CourtPrice } from '@/lib/courts/access';
import { loadCourtPrices } from '@/lib/home/prices';
import { wantsBusyness, type CourtBusyness } from '@/lib/home/courts';
import type { ActivityItem } from '@/lib/social/activity';
import { loadVenueSummary } from '@/lib/venues/api';
import { EMPTY_VENUES, venueOf, type VenueIndex } from '@/lib/venues/venues';

/** Courts near `center` once the location check has finished (so it loads once, not twice). */
export function useHomeCourts(center: LatLng, ready: boolean): { data: HomeCourts | null; error: string | null } {
  const [state, setState] = useState<{ key: string; data: HomeCourts | null; error: string | null } | null>(null);
  const { latitude, longitude } = center;
  const key = `${latitude},${longitude}`;
  useEffect(() => {
    if (!ready) return;
    let live = true;
    loadHomeCourts({ latitude, longitude })
      .then((data) => {
        if (!live) return;
        rememberCourts(data.courts);
        setState({ key: `${latitude},${longitude}`, data, error: null });
      })
      .catch((e: unknown) => {
        if (live)
          setState({ key: `${latitude},${longitude}`, data: null, error: e instanceof Error ? e.message : String(e) });
      });
    return () => {
      live = false;
    };
  }, [latitude, longitude, ready]);
  // Keep the last list while a new position loads, so the page does not flash empty.
  return { data: state?.data ?? null, error: state?.key === key ? state.error : null };
}

export type CourtExtras = { summary: CourtSummaryData | null; busyness: CourtBusyness | null };

/**
 * Players' opinions for each listed court, and busyness where it can exist. A court that
 * stands for its venue gets the venue's opinions (venue_summary), with counts and recency.
 */
export function useCourtExtras(
  courts: readonly Court[],
  venues: VenueIndex = EMPTY_VENUES,
): ReadonlyMap<string, CourtExtras> {
  const [extras, setExtras] = useState<ReadonlyMap<string, CourtExtras>>(new Map());
  const venueKey = (c: Court) => venueOf(venues, c.id)?.id ?? '';
  const key = courts.map((c) => `${c.id}:${venueKey(c)}`).join(',');
  const [list, setList] = useState(() => courts.map((c) => ({ court: c, venueId: venueKey(c) })));
  if (list.map((x) => `${x.court.id}:${x.venueId}`).join(',') !== key) {
    setList(courts.map((c) => ({ court: c, venueId: venueKey(c) })));
  }
  useEffect(() => {
    if (!list.length) return;
    let live = true;
    Promise.all(
      list.map(async ({ court: c, venueId }): Promise<[string, CourtExtras]> => {
        const [summary, busyness] = await Promise.all([
          (venueId ? loadVenueSummary(venueId) : loadCourtSummary(c.id)).catch(() => null),
          wantsBusyness(c) ? loadCourtBusyness(c.id).catch(() => null) : Promise.resolve(null),
        ]);
        return [c.id, { summary, busyness }];
      }),
    ).then((entries) => live && setExtras(new Map(entries)));
    return () => {
      live = false;
    };
  }, [list]);
  return extras;
}

const NO_PRICES: ReadonlyMap<string, CourtPrice[]> = new Map();

/** Published prices of the listed courts (one request), for the price line on Home. */
export function useCourtPrices(courtIds: readonly string[]): ReadonlyMap<string, CourtPrice[]> {
  const key = [...courtIds].sort().join(',');
  const [state, setState] = useState<{ key: string; prices: ReadonlyMap<string, CourtPrice[]> } | null>(null);
  useEffect(() => {
    if (!key) return;
    let live = true;
    loadCourtPrices(key.split(',')).then((prices) => live && setState({ key, prices }));
    return () => {
      live = false;
    };
  }, [key]);
  return state?.key === key ? state.prices : NO_PRICES;
}

/** The borough's weather row, or null. `area` is a borough name, never a coordinate. */
export function useAreaWeather(area: string | null): AreaWeather | null {
  const [state, setState] = useState<{ area: string; row: AreaWeather | null } | null>(null);
  useEffect(() => {
    if (!area) return;
    let live = true;
    loadAreaWeather(area)
      .then((row) => live && setState({ area, row }))
      .catch(() => live && setState({ area, row: null }));
    return () => {
      live = false;
    };
  }, [area]);
  return area && state?.area === area ? state.row : null;
}

/** Friends' check-ins from `friends_activity`, only once the Friends gate is open. */
export function useFriendsPreview(enabled: boolean): ActivityItem[] | undefined {
  const [items, setItems] = useState<ActivityItem[] | undefined>(undefined);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    loadFriendsPreview()
      .then((rows) => live && setItems(rows))
      .catch(() => live && setItems([]));
    return () => {
      live = false;
    };
  }, [enabled]);
  return enabled ? items : undefined;
}
