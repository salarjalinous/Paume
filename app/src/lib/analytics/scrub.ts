import type { PostHogOptions } from 'posthog-react-native';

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
    if (isLocationKey(key)) continue;
    out[key] = scrubValue(value) as Props[string];
  }
  return out;
}

/** PostHog `before_send` hook: strips location-like properties at any depth. */
export function scrubEvent(event: CaptureEvent): CaptureEvent {
  return {
    ...event,
    properties: event.properties && scrubProps(event.properties),
    $set: event.$set && scrubProps(event.$set),
    $set_once: event.$set_once && scrubProps(event.$set_once),
  };
}
