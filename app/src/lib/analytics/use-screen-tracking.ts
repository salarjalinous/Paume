import { usePathname } from 'expo-router';
import { useEffect } from 'react';

import { trackScreen } from './index';

/** Sends the route path (never its params) as a screen view. */
export function useScreenTracking(): void {
  const pathname = usePathname();
  useEffect(() => {
    trackScreen(pathname);
  }, [pathname]);
}
