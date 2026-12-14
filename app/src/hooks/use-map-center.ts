import * as Location from 'expo-location';
import { useCallback, useEffect, useState } from 'react';

import { NYC_CENTER } from '@/lib/courts/discover';
import type { LatLng } from '@/lib/courts/types';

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
 * `ask: false` never shows the system prompt (Home and Check in ask only when
 * the user taps "Use my location"); it still reads the position if location
 * was already granted. Call `request()` from that tap.
 */
export function useMapCenter({ ask = true }: { ask?: boolean } = {}) {
  const [state, setState] = useState<MapCenterState>({
    center: NYC_DEFAULT_CENTER,
    origin: 'default',
    loading: true,
    permission: 'undetermined',
  });

  const locate = useCallback(async (prompt: boolean, isCancelled: () => boolean) => {
    try {
      const perm = prompt
        ? await Location.requestForegroundPermissionsAsync()
        : await Location.getForegroundPermissionsAsync();
      if (perm.status !== 'granted') {
        if (!isCancelled()) setState((s) => ({ ...s, loading: false, permission: perm.status as MapCenterState['permission'] }));
        return;
      }
      const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      if (!isCancelled()) {
        setState({
          center: { latitude: pos.coords.latitude, longitude: pos.coords.longitude },
          origin: 'device',
          loading: false,
          permission: 'granted',
        });
      }
    } catch {
      if (!isCancelled()) setState((s) => ({ ...s, loading: false }));
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      await locate(ask, () => cancelled);
    })();
    return () => {
      cancelled = true;
    };
  }, [ask, locate]);

  const request = useCallback(() => locate(true, () => false), [locate]);

  return { ...state, request };
}
