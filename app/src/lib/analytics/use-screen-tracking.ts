import { useSegments } from 'expo-router';
import { useEffect } from 'react';

import { trackScreen } from './index';
import { screenName } from './screen-name';

/**
 * Sends the route pattern (e.g. `court/[id]`), never the path with its params, as a screen view.
 * `allowed` is the analytics audience (./audience.ts): the screen open when it becomes allowed is
 * sent then; while it is not, trackScreen sends nothing.
 */
export function useScreenTracking(allowed = true): void {
  const name = screenName(useSegments());
  useEffect(() => {
    if (allowed) trackScreen(name);
  }, [name, allowed]);
}
