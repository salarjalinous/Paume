import PostHog from 'posthog-react-native';

import { POSTHOG_OPTIONS } from './config';
import type { AnalyticsEventName, AnalyticsEvents } from './events';
import { safeScreenName } from './screen-name';

export { POSTHOG_AUTOCAPTURE } from './config';
export type { AnalyticsEventName, AnalyticsEvents } from './events';

/**
 * The one place the app talks to PostHog, so swapping vendors means changing
 * this module (decision log, 2026-12-13). Returns null without
 * EXPO_PUBLIC_POSTHOG_KEY, and every helper is then a no-op.
 */
let client: PostHog | null | undefined;

export function getAnalytics(): PostHog | null {
  if (client !== undefined) return client;
  const key = process.env.EXPO_PUBLIC_POSTHOG_KEY;
  client = key ? new PostHog(key, POSTHOG_OPTIONS) : null;
  return client;
}

/** Test hook: EXPO_PUBLIC_* values are inlined at build time, so tests swap the client. */
export function setAnalyticsClientForTests(next: PostHog | null | undefined): void {
  client = next;
}

export function track<E extends AnalyticsEventName>(event: E, props: AnalyticsEvents[E]): void {
  getAnalytics()?.capture(event, props as Record<string, string | number>);
}

/** `name` is a route pattern such as `court/[id]`; anything that looks like a param value is replaced. */
export function trackScreen(name: string): void {
  getAnalytics()?.screen(safeScreenName(name));
}

// No identify call, on purpose: no account id goes to PostHog, so every event belongs to an
// anonymous install id and retention is per install (docs/decisions.md, 2026-12-16).

export async function setAnalyticsOptOut(optedOut: boolean): Promise<void> {
  const ph = getAnalytics();
  if (!ph) return;
  await (optedOut ? ph.optOut() : ph.optIn());
}

/** True when this device has opted out of analytics (or analytics is off). */
export function analyticsOptedOut(): boolean {
  return getAnalytics()?.optedOut ?? true;
}
