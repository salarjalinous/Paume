import { useSegments } from 'expo-router';
import { useEffect } from 'react';

import { trackScreen } from './index';
import { screenName } from './screen-name';

/** Sends the route pattern (e.g. `court/[id]`), never the path with its params, as a screen view. */
export function useScreenTracking(): void {
  const name = screenName(useSegments());
  useEffect(() => {
    trackScreen(name);
  }, [name]);
}
