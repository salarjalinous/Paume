import type PostHog from 'posthog-react-native';

import { setAnalyticsClientForTests } from '@/lib/analytics';
import { COORDINATE_PAIR_PATTERN, scrubEvent, UUID_PATTERN, type CaptureEvent } from '@/lib/analytics/scrub';

/**
 * Test support for launch events (docs/analytics.md): swaps in a fake PostHog client and
 * checks that what would be sent carries no coordinates, no ids and no court.
 */
export function captureAnalytics() {
  const capture = jest.fn();
  setAnalyticsClientForTests({
    capture,
    screen: jest.fn(),
    identify: jest.fn(),
    getFeatureFlag: () => undefined,
    onFeatureFlags: () => () => {},
  } as unknown as PostHog);
  return {
    capture,
    /** The properties of every `name` event, in order. */
    events: (name: string) => capture.mock.calls.filter((c) => c[0] === name).map((c) => c[1] as Record<string, unknown>),
    restore: () => setAnalyticsClientForTests(undefined),
  };
}

/** Throws when an event, after the scrubber, carries a uuid, a coordinate pair or any of `ids`. */
export function expectNoPlace(props: Record<string, unknown>, ids: readonly string[] = []): void {
  const sent = scrubEvent({ event: 'x', properties: props } as CaptureEvent).properties ?? {};
  // The scrubber must have had nothing to drop: the call site itself is clean.
  expect(sent).toEqual(props);
  const text = JSON.stringify(props);
  expect(text).not.toMatch(UUID_PATTERN);
  expect(text).not.toMatch(COORDINATE_PAIR_PATTERN);
  for (const id of ids) expect(text).not.toContain(id);
  // A character count is fine; the words typed are not (docs/analytics.md).
  for (const key of Object.keys(props)) {
    if (key !== 'query_length') expect(key).not.toMatch(/court|venue|lat|lng|location|borough|code|query|name|text/i);
  }
}
