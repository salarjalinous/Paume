import type { PostHogOptions } from 'posthog-react-native';

import { analyticsAllowed } from './audience';
import { scrubEvent, type CaptureEvent } from './scrub';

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
  before_send: beforeSend,
};

/**
 * The last step before anything leaves the phone: nothing at all unless the audience is allowed
 * (no events for teens or unanswered ages, ./audience.ts), then the location scrubber.
 */
export function beforeSend(event: CaptureEvent): CaptureEvent | null {
  if (!analyticsAllowed()) return null;
  return scrubEvent(event);
}
