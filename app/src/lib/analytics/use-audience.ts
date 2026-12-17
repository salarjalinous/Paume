import { useEffect, useLayoutEffect, useState } from 'react';

import { useAgeStatus } from '@/lib/age/band';

import { audienceFor, MINOR_DEVICE_KEY, setAnalyticsAudience, type AnalyticsAudience } from './audience';

type Storage = typeof import('@react-native-async-storage/async-storage').default;

/** Loaded lazily, like the theme preference: Jest has no native AsyncStorage. */
function storage(): Storage | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('@react-native-async-storage/async-storage') as { default?: Storage } & Storage;
    return mod.default ?? mod;
  } catch {
    return null;
  }
}

/** Whether a teen account was seen on this phone since the last adult one. Unreadable reads as yes. */
export async function readMinorOnDevice(): Promise<boolean> {
  const s = storage();
  if (!s) return false;
  try {
    return (await s.getItem(MINOR_DEVICE_KEY)) === '1';
  } catch {
    return true;
  }
}

export async function writeMinorOnDevice(minor: boolean): Promise<void> {
  const s = storage();
  if (!s) return;
  try {
    await (minor ? s.setItem(MINOR_DEVICE_KEY, '1') : s.removeItem(MINOR_DEVICE_KEY));
  } catch {
    // The account's band still decides while it is signed in.
  }
}

/**
 * Works out who analytics may run for (./audience.ts) from the signed-in account's age and this
 * phone's memory of a teen account, and keeps the analytics module in step. Mounted once, in the
 * root layout. Returns the audience, so screen tracking can send the current screen once allowed.
 */
export function useAnalyticsAudience(): AnalyticsAudience {
  const status = useAgeStatus();
  // What this phone remembered at launch, and what this launch has seen since.
  const [stored, setStored] = useState<boolean | undefined>(undefined);
  const [seen, setSeen] = useState<boolean | undefined>(undefined);
  useEffect(() => {
    let live = true;
    readMinorOnDevice().then((m) => live && setStored(m));
    return () => {
      live = false;
    };
  }, []);
  // A teen or an adult account decides it for this phone (state set while rendering, so the
  // audience is right in the same pass).
  const now = status === 'minor' ? true : status === 'adult' ? false : undefined;
  if (now !== undefined && now !== seen) setSeen(now);
  useEffect(() => {
    if (seen !== undefined) writeMinorOnDevice(seen);
  }, [seen]);
  const audience = audienceFor(status, seen ?? stored);
  // A layout effect, so the screen tracking effect in the same pass already sees it.
  useLayoutEffect(() => {
    setAnalyticsAudience(audience);
  }, [audience]);
  return audience;
}
