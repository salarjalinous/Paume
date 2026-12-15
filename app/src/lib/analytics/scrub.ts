import type { PostHogOptions } from 'posthog-react-native';

import { safeScreenName } from './screen-name';

type BeforeSend = Extract<NonNullable<PostHogOptions['before_send']>, (...args: never[]) => unknown>;
export type CaptureEvent = Parameters<BeforeSend>[0];

/**
 * Words that mark a property as location data. A key is dropped when any of
 * its camelCase / snake_case / kebab-case parts is one of these, so
 * `user_lat`, `deviceLocation` and `$geoip_city_name` go, but `translate`
 * and `related` stay. PRD section 8: no precise location in events, ever.
 */
const LOCATION_WORDS = new Set([
  'lat',
  'latitude',
  'lng',
  'lon',
  'long',
  'longitude',
  'location',
  'locations',
  'coord',
  'coords',
  'coordinate',
  'coordinates',
  'address',
  'geo',
  'geoip',
  'geohash',
  'gps',
  'altitude',
  'heading',
  'postcode',
  'zip',
  'zipcode',
]);

export function keyParts(key: string): string[] {
  return key
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

export function isLocationKey(key: string): boolean {
  return keyParts(key).some((part) => LOCATION_WORDS.has(part));
}

/** `court_id`, `courtId`, `checkin_ids`: which court someone played or opened is location too. */
export function isPlaceIdKey(key: string): boolean {
  const parts = keyParts(key);
  return parts.some((p) => p === 'court' || p === 'checkin') && parts.some((p) => p === 'id' || p === 'ids');
}

export const UUID_PATTERN = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
/** Two decimal numbers side by side, as in "40.72, -73.95" or "40.72/-73.95". */
export const COORDINATE_PAIR_PATTERN = /-?\d{1,3}\.\d+\s*[,;/ ]\s*-?\d{1,3}\.\d+/;

/**
 * Our own properties never hold an id or a coordinate pair as a value. PostHog's
 * `$` properties and `distinct_id` (the Supabase user id) are left alone.
 */
function isLeakyValue(key: string, value: unknown): boolean {
  if (key.startsWith('$') || key === 'distinct_id' || typeof value !== 'string') return false;
  return UUID_PATTERN.test(value) || COORDINATE_PAIR_PATTERN.test(value);
}

type Props = NonNullable<CaptureEvent['properties']>;

function scrubValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(scrubValue);
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    return scrubProps(value as Props);
  }
  return value;
}

export function scrubProps(props: Props): Props {
  const out: Props = {};
  for (const [key, value] of Object.entries(props)) {
    if (isLocationKey(key) || isPlaceIdKey(key) || isLeakyValue(key, value)) continue;
    out[key] = scrubValue(value) as Props[string];
  }
  return out;
}

/**
 * PostHog `before_send` hook: strips location-like properties and court or
 * check-in ids at any depth, and keeps screen names to route patterns.
 */
export function scrubEvent(event: CaptureEvent): CaptureEvent {
  const properties = event.properties && scrubProps(event.properties);
  if (properties && typeof properties.$screen_name === 'string') {
    properties.$screen_name = safeScreenName(properties.$screen_name);
  }
  return {
    ...event,
    properties,
    $set: event.$set && scrubProps(event.$set),
    $set_once: event.$set_once && scrubProps(event.$set_once),
  };
}
