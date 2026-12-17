import type { AgeStatus } from '@/lib/age/band';

/**
 * Who analytics may run for (founder decision 2026-12-17; privacy counsel 2026-12-16: the New
 * York Child Data Protection Act). PostHog starts, and an event leaves the phone, only while the
 * audience is `allowed`:
 *
 * - an account known to be 18 or over;
 * - signed out, on a phone where no teen account has been seen (no account, no age, nothing
 *   tied to a person; the age is asked at sign-up).
 *
 * Everything else is `blocked`: a teen (13 to 17), an under-13 account, a signed-in account
 * whose age is not answered yet, a signed-out phone a teen used, and the moments at launch
 * before the account and its age are read (`unknown`).
 */
export type AnalyticsAudience = 'unknown' | 'allowed' | 'blocked';

/** Remembered on the phone after a teen account signs in, until an adult account does. */
export const MINOR_DEVICE_KEY = 'paume.analytics.minor.v1';

let audience: AnalyticsAudience = 'unknown';
const listeners = new Set<() => void>();

export function audienceFor(status: AgeStatus, minorOnDevice: boolean | undefined): AnalyticsAudience {
  switch (status) {
    case 'adult':
      return 'allowed';
    case 'signed_out':
      if (minorOnDevice === undefined) return 'unknown';
      return minorOnDevice ? 'blocked' : 'allowed';
    case 'minor':
    case 'pending':
      return 'blocked';
    default:
      return 'unknown';
  }
}

export function setAnalyticsAudience(next: AnalyticsAudience): void {
  if (audience === next) return;
  audience = next;
  for (const l of listeners) l();
}

/** For useSyncExternalStore: the feature flag reader starts again once analytics may run. */
export function subscribeAnalyticsAudience(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

export function analyticsAudience(): AnalyticsAudience {
  return audience;
}

/** True only while analytics may run. */
export function analyticsAllowed(): boolean {
  return audience === 'allowed';
}
