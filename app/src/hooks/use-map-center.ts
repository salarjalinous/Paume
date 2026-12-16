import * as Location from 'expo-location';
import { useCallback, useEffect, useState } from 'react';

import { track } from '@/lib/analytics';
import { locationPermissionProps } from '@/lib/analytics/props';
import { NYC_CENTER } from '@/lib/courts/discover';
import type { LatLng } from '@/lib/courts/types';
import { useTopicVersion } from '@/lib/data/refresh';
import { distanceMeters } from '@/lib/geo/distance';

/** A new reading closer than this to the last one keeps the old center, so screens do not reload for GPS jitter. */
export const MOVE_THRESHOLD_M = 50;

/** Central Park: used when location is off or denied. */
export const NYC_DEFAULT_CENTER: LatLng = NYC_CENTER;

export type MapCenterState = {
  center: LatLng;
  /** 'device' when the user granted location, otherwise 'default'. */
  origin: 'device' | 'default';
  loading: boolean;
  /** 'undetermined' until the user has been asked. */
  permission: 'granted' | 'denied' | 'undetermined';
};

/**
 * Foreground ("while using the app") location only, at Balanced accuracy. The
 * position stays on the device; callers coarsen it before any network request.
 * Never requests background location.
 *
 * Never shows the system prompt on its own: it reads the position only if
 * location was already granted. Screens explain why first (an in-app primer)
 * and call `request()` from the player's tap.
 *
 * Read again when the screen comes back into view or the app returns to the foreground
 * (topic `location`), never watched: a player who walked to another court sees it.
 */
export function useMapCenter() {
  const [state, setState] = useState<MapCenterState>({
    center: NYC_DEFAULT_CENTER,
    origin: 'default',
    loading: true,
    permission: 'undetermined',
  });

  const version = useTopicVersion('location');
  const locate = useCallback(async (prompt: boolean, isCancelled: () => boolean) => {
    try {
      const perm = prompt
        ? await Location.requestForegroundPermissionsAsync()
        : await Location.getForegroundPermissionsAsync();
      // Only an answer to the prompt the player asked for, never a silent read. No position.
      if (prompt) track('permission_location_result', locationPermissionProps(perm, 'nearby'));
      if (perm.status !== 'granted') {
        if (!isCancelled())
          setState((s) => ({ ...s, loading: false, permission: perm.status as MapCenterState['permission'] }));
        return;
      }
      const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      if (!isCancelled()) {
        const next = { latitude: pos.coords.latitude, longitude: pos.coords.longitude };
        setState((s) => ({
          center: s.origin === 'device' && distanceMeters(s.center, next) < MOVE_THRESHOLD_M ? s.center : next,
          origin: 'device',
          loading: false,
          permission: 'granted',
        }));
      }
    } catch {
      if (!isCancelled()) setState((s) => ({ ...s, loading: false }));
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      await locate(false, () => cancelled);
    })();
    return () => {
      cancelled = true;
    };
  }, [locate, version]);

  const request = useCallback(() => locate(true, () => false), [locate]);

  return { ...state, request };
}
