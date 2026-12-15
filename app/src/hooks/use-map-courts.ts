import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { rememberCourts } from '@/lib/courts/cache';
import { discoverCourts, type DiscoverResult } from '@/lib/courts/discover';
import type { NearbyCourt } from '@/lib/courts/nearby';
import { getNearbyCourts, type NearbyResult } from '@/lib/courts/repository';
import type { Court, LatLng } from '@/lib/courts/types';
import {
  coveredArea,
  isCovered,
  isTooWide,
  loadRadius,
  mergeCourts,
  requestCenter,
  type LoadedArea,
  type Viewport,
} from '@/lib/courts/viewport';

/** Wait this long after the map stops moving before loading, so a fling is one request. */
export const IDLE_LOAD_DELAY_MS = 350;

type Fetch = (center: LatLng, radiusM: number) => Promise<NearbyResult>;

export type MapCourts = {
  /** Every court loaded so far, near the user and wherever the map has looked since. */
  courts: Court[];
  source: NearbyResult['source'] | null;
  /** How far the first search had to go (near the user, wider, or the launch city). */
  scope: DiscoverResult['scope'] | null;
  /** Where the map should first look. Null until the first search finishes. */
  focus: LatLng | null;
  /** True while courts for the current view are loading. */
  loading: boolean;
  /** True when the view is zoomed out past what one request can cover. */
  tooWide: boolean;
  error: string | null;
  /** Tell the hook where the map is looking; it loads that area once the map is still. */
  onViewport: (v: Viewport) => void;
  /** Load the current view now (the retry after an error). */
  reload: () => void;
  /** Add courts found elsewhere (search results) so the map can show and select them. */
  add: (courts: readonly Court[]) => void;
};

/**
 * Courts for the map as the player browses it. The first load finds courts near the
 * player (or falls back to New York); after that, whenever the map comes to rest on an
 * area not loaded yet, it loads that area and adds the courts to what is shown, so
 * panning to Manhattan shows Manhattan. Each request sends only the coarsened view
 * center, never the player's position.
 */
export function useMapCourts(start: LatLng, fetchNearby: Fetch = getNearbyCourts): MapCourts {
  const [courts, setCourts] = useState<Map<string, Court>>(new Map());
  const [first, setFirst] = useState<DiscoverResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [viewport, setViewport] = useState<Viewport | null>(null);
  const areas = useRef<LoadedArea[]>([]);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inflight = useRef(0);
  const { latitude, longitude } = start;

  const merge = useCallback((found: readonly Court[], around: LatLng) => {
    if (!found.length) return;
    rememberCourts(found);
    setCourts((prev) => mergeCourts(prev, found, around));
  }, []);

  useEffect(() => {
    let cancelled = false;
    const at = { latitude, longitude };
    discoverCourts(at, fetchNearby)
      .then((r) => {
        if (cancelled) return;
        if (r.courts.length) {
          const radius = r.scope === 'nearby' ? 3_000 : 10_000;
          areas.current.push(coveredArea(r.focus, radius, r.courts));
        }
        merge(r.courts, r.focus);
        setFirst(r);
        setError(null);
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      });
    return () => {
      cancelled = true;
    };
  }, [latitude, longitude, fetchNearby, merge]);

  const load = useCallback(
    async (v: Viewport) => {
      const center = requestCenter(v);
      const radius = loadRadius(v);
      inflight.current += 1;
      setLoading(true);
      try {
        const r = await fetchNearby(center, radius);
        areas.current.push(coveredArea(center, radius, r.courts as NearbyCourt[]));
        merge(r.courts, v.center);
        setError(null);
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        inflight.current -= 1;
        if (inflight.current === 0) setLoading(false);
      }
    },
    [fetchNearby, merge],
  );

  const lastView = useRef<Viewport | null>(null);
  // Loads `v` once the map has been still for a moment, unless it is already covered.
  const schedule = useCallback(
    (v: Viewport) => {
      if (timer.current) clearTimeout(timer.current);
      // Wait for the first search: it decides where the map starts.
      if (!first || isCovered(v, areas.current)) return;
      timer.current = setTimeout(() => {
        timer.current = null;
        if (!isCovered(v, areas.current)) void load(v);
      }, IDLE_LOAD_DELAY_MS);
    },
    [first, load],
  );

  const onViewport = useCallback(
    (v: Viewport) => {
      lastView.current = v;
      setViewport(v);
      schedule(v);
    },
    [schedule],
  );

  // The view may have moved while the first search ran: check it once that search is in.
  useEffect(() => {
    if (lastView.current) schedule(lastView.current);
  }, [schedule]);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  const reload = useCallback(() => {
    if (viewport) void load(viewport);
  }, [viewport, load]);

  const add = useCallback(
    (found: readonly Court[]) => merge(found, found[0]?.location ?? { latitude, longitude }),
    [merge, latitude, longitude],
  );
  const list = useMemo(() => [...courts.values()], [courts]);

  return {
    courts: list,
    source: first?.source ?? null,
    scope: first?.scope ?? null,
    focus: first ? first.focus : null,
    loading,
    tooWide: viewport ? isTooWide(viewport) : false,
    error,
    onViewport,
    reload,
    add,
  };
}
