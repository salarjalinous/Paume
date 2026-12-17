import type PostHog from 'posthog-react-native';

import * as analytics from '@/lib/analytics';
import { setAnalyticsClientForTests, setAnalyticsOptOut, track } from '@/lib/analytics';
import { beforeSend, POSTHOG_OPTIONS } from '@/lib/analytics/config';
import { isPreciseLocation, locationPermissionProps } from '@/lib/analytics/props';
import { isLocationKey, scrubEvent } from '@/lib/analytics/scrub';

describe('isLocationKey', () => {
  it.each([
    'lat',
    'lng',
    'user_lat',
    'deviceLocation',
    'coords',
    'Latitude',
    '$geoip_city_name',
    'home-address',
    'gps',
  ])('drops %s', (key) => expect(isLocationKey(key)).toBe(true));
  it.each(['venue_id', 'borough', 'translate', 'related', 'status', 'score_bucket', 'plateau', 'longest_streak'])(
    'keeps %s',
    (key) => expect(isLocationKey(key)).toBe(false),
  );
});

describe('scrubEvent', () => {
  it('removes location keys at any depth and in person properties', () => {
    const out = scrubEvent({
      event: 'checkin_result',
      properties: {
        status: 'verified',
        venue_id: 'v1',
        lat: 40.7,
        nested: { coords: [1, 2], ok: true },
        list: [{ longitude: -73.9, keep: 1 }],
      },
      $set: { last_location: 'x', plan: 'free' },
      $set_once: { first_address: 'y' },
    });
    expect(out.properties).toEqual({
      status: 'verified',
      venue_id: 'v1',
      nested: { ok: true },
      list: [{ keep: 1 }],
    });
    expect(out.$set).toEqual({ plan: 'free' });
    expect(out.$set_once).toEqual({});
  });

  it('keeps events without properties intact', () => {
    expect(scrubEvent({ event: 'checkin_started' })).toEqual({ event: 'checkin_started' });
  });
});

describe('PostHog options (PRD section 8)', () => {
  it('uses the privacy-safe configuration', () => {
    expect(POSTHOG_OPTIONS).toMatchObject({
      host: 'https://us.i.posthog.com',
      disableGeoip: true,
      enableSessionReplay: false,
      personProfiles: 'identified_only',
    });
    expect(POSTHOG_OPTIONS.before_send).toBe(beforeSend);
  });

  it('runs the location scrubber on every event that may leave the phone', () => {
    setAnalyticsClientForTests({} as PostHog, 'allowed');
    const e = { event: 'x', properties: { lat: 40.7, status: 'ok' } };
    expect(beforeSend(e)).toEqual(scrubEvent(e));
    expect(beforeSend(e)?.properties).toEqual({ status: 'ok' });
    setAnalyticsClientForTests(undefined);
  });

  it('mounts no PostHogProvider: autocapture cannot come back by a provider default', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const layout = require('fs').readFileSync(require('path').join(__dirname, '../../app/_layout.tsx'), 'utf8') as string;
    expect(layout).not.toMatch(/<PostHogProvider|from 'posthog-react-native'/);
  });
});

describe('analytics wrapper', () => {
  const fake = { capture: jest.fn(), identify: jest.fn(), optOut: jest.fn(), optIn: jest.fn(), screen: jest.fn() };
  afterEach(() => {
    jest.clearAllMocks();
    setAnalyticsClientForTests(undefined);
  });

  it('is a no-op without a client', async () => {
    setAnalyticsClientForTests(null);
    track('checkin_started', {});
    await setAnalyticsOptOut(true);
    expect(fake.capture).not.toHaveBeenCalled();
  });

  it('forwards events and opts out, and never identifies an account', async () => {
    setAnalyticsClientForTests(fake as unknown as PostHog);
    track('court_opened', { surface: 'clay', access: 'public', indoor: false });
    await setAnalyticsOptOut(true);
    await setAnalyticsOptOut(false);
    expect(fake.capture).toHaveBeenCalledWith('court_opened', { surface: 'clay', access: 'public', indoor: false });
    expect(fake.identify).not.toHaveBeenCalled();
    // Retention stays per install: the module offers no way to send an account id.
    expect(Object.keys(analytics)).not.toContain('identifyUser');
    expect(fake.optOut).toHaveBeenCalledTimes(1);
    expect(fake.optIn).toHaveBeenCalledTimes(1);
  });
});

describe('locationPermissionProps (permission_location_result)', () => {
  it('sends the answer, the primer that asked and whether it is precise, never a position', () => {
    expect(locationPermissionProps({ status: 'granted', ios: { accuracy: 'full' } }, 'checkin')).toEqual({
      status: 'granted',
      purpose: 'checkin',
      precise: true,
    });
    expect(locationPermissionProps({ status: 'granted', ios: { accuracy: 'reduced' } }, 'nearby')).toEqual({
      status: 'granted',
      purpose: 'nearby',
      precise: false,
    });
    expect(locationPermissionProps({ status: 'denied', android: { accuracy: 'none' } }, 'nearby')).toEqual({
      status: 'denied',
      purpose: 'nearby',
      precise: null,
    });
    expect(locationPermissionProps({ status: 'something-new' }, 'nearby').status).toBe('undetermined');
  });

  it('reads precision the way the check-in screen does', () => {
    expect(isPreciseLocation({ status: 'granted', android: { accuracy: 'fine' } })).toBe(true);
    expect(isPreciseLocation({ status: 'granted', android: { accuracy: 'coarse' } })).toBe(false);
    expect(isPreciseLocation({ status: 'granted' })).toBe(true);
  });
});
