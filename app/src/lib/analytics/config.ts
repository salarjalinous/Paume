import type { PostHogOptions } from 'posthog-react-native';

import { scrubEvent } from './scrub';

export const POSTHOG_HOST = 'https://us.i.posthog.com';

/**
 * Privacy-safe PostHog options (PRD section 8, decision 2026-12-13).
 * Changing any of these needs a privacy review and a privacy-label check.
 */
export const POSTHOG_OPTIONS: PostHogOptions = {
  host: POSTHOG_HOST,
  disableGeoip: true,
  enableSessionReplay: false,
  captureAppLifecycleEvents: true,
  personProfiles: 'identified_only',
  before_send: scrubEvent,
};

/** Touches and automatic screen capture off; screens are sent by `useScreenTracking`. */
export const POSTHOG_AUTOCAPTURE = { captureTouches: false, captureScreens: false } as const;
