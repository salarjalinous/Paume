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
import { wantsBusyness, type CourtBusyness } from '@/lib/home/courts';
import type { ActivityItem } from '@/lib/social/activity';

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

/** Players' opinions for each listed court, and busyness where it can exist. */
export function useCourtExtras(courts: readonly Court[]): ReadonlyMap<string, CourtExtras> {
  const [extras, setExtras] = useState<ReadonlyMap<string, CourtExtras>>(new Map());
  const key = courts.map((c) => c.id).join(',');
  const [list, setList] = useState(courts);
  if (list.map((c) => c.id).join(',') !== key) setList(courts);
  useEffect(() => {
    if (!list.length) return;
    let live = true;
    Promise.all(
      list.map(async (c): Promise<[string, CourtExtras]> => {
        const [summary, busyness] = await Promise.all([
          loadCourtSummary(c.id).catch(() => null),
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
