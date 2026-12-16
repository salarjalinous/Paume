import { useEffect, useState } from 'react';

import { rememberCourts } from '@/lib/courts/cache';
import { filterKey, type CourtFilter } from '@/lib/courts/filters';
import { findCourts, type FindResult } from '@/lib/courts/find';
import type { LatLng } from '@/lib/courts/types';
import { coarsen } from '@/lib/geo/distance';

/** Wait for the map or the filters to settle before asking the server. */
export const FIND_DELAY_MS = 250;

type Find = typeof findCourts;

/**
 * Courts within 10 km of `center` that pass `filters`, from the server, so filters see
 * the whole area and not only the courts already loaded. Asks again when the coarsened
 * center (about 110 m) or the filters change, never for smaller moves. Keeps the last
 * answer while a new one loads and drops answers to questions no longer asked. Off
 * (`enabled` false) it asks nothing and returns null.
 */
export function useFindCourts(
  center: LatLng | null,
  filters: ReadonlySet<CourtFilter>,
  enabled: boolean,
  find: Find = findCourts,
) {
  const [state, setState] = useState<{ key: string; result: FindResult } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const at = center ? coarsen(center) : null;
  const lat = at?.latitude ?? null;
  const lng = at?.longitude ?? null;
  const fkey = filterKey(filters);
  const key = `${lat},${lng}|${fkey}`;

  useEffect(() => {
    if (!enabled || lat == null || lng == null) return;
    let live = true;
    const wanted = new Set(fkey ? (fkey.split(',') as CourtFilter[]) : []);
    const t = setTimeout(() => {
      find({ latitude: lat, longitude: lng }, wanted).then(
        (result) => {
          if (!live) return;
          rememberCourts(result.courts);
          setState({ key, result });
          setFailed(null);
        },
        (e: unknown) => live && setFailed(e instanceof Error ? e.message : String(e)),
      );
    }, FIND_DELAY_MS);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [enabled, lat, lng, fkey, key, find]);

  return {
    result: enabled ? (state?.result ?? null) : null,
    /** True until the answer for the current center and filters is in. */
    loading: enabled && state?.key !== key && !failed,
    error: enabled ? failed : null,
  };
}
