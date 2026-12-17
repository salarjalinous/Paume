/**
 * Analytics off for teens (founder decision 2026-12-17; privacy counsel 2026-12-16, New York
 * Child Data Protection Act): PostHog never starts and no event leaves the phone for a 13 to 17
 * account, an under-13 account, or a signed-in account whose age is not answered yet.
 */
import { act, render } from '@testing-library/react-native';
import type PostHog from 'posthog-react-native';

import { getAnalytics, setAnalyticsClientForTests, track, trackScreen } from '@/lib/analytics';
import { analyticsAllowed, audienceFor, setAnalyticsAudience } from '@/lib/analytics/audience';
import { beforeSend } from '@/lib/analytics/config';
import { ageStatusFor, noteAgeBand, resetAgeBandForTests } from '@/lib/age/band';
import { useAnalyticsAudience } from '@/lib/analytics/use-audience';

const mockPostHog = jest.fn();
jest.mock('posthog-react-native', () => ({
  __esModule: true,
  default: function PostHog(...args: unknown[]) {
    mockPostHog(...args);
    return { capture: jest.fn(), screen: jest.fn() };
  },
}));

const mockStore = new Map<string, string>();
jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    getItem: async (k: string) => mockStore.get(k) ?? null,
    setItem: async (k: string, v: string) => void mockStore.set(k, v),
    removeItem: async (k: string) => void mockStore.delete(k),
  },
}));
const mockAuth: { session: unknown } = { session: null };
jest.mock('@/lib/auth/session', () => ({ useSession: () => mockAuth.session }));
jest.mock('@/lib/supabase', () => ({ getSupabase: () => null }));

const fake = () => ({ capture: jest.fn(), screen: jest.fn() });

afterEach(() => {
  setAnalyticsClientForTests(undefined);
  jest.clearAllMocks();
});

describe('ageStatusFor', () => {
  it.each([
    [undefined, undefined, 'loading'],
    [false, undefined, 'signed_out'],
    [true, undefined, 'loading'],
    [true, null, 'pending'],
    [true, '13_17', 'minor'],
    [true, 'under_13', 'minor'],
    [true, '18_plus', 'adult'],
  ] as const)('signed in %s, band %s: %s', (signedIn, band, status) => {
    expect(ageStatusFor(signedIn, band)).toBe(status);
  });
});

describe('audienceFor', () => {
  it('allows an adult, and a signed-out phone no teen used', () => {
    expect(audienceFor('adult', true)).toBe('allowed');
    expect(audienceFor('signed_out', false)).toBe('allowed');
  });
  it('blocks a teen, an unanswered age, and a signed-out phone a teen used', () => {
    expect(audienceFor('minor', false)).toBe('blocked');
    expect(audienceFor('pending', false)).toBe('blocked');
    expect(audienceFor('signed_out', true)).toBe('blocked');
  });
  it('sends nothing until the account and the phone are read', () => {
    expect(audienceFor('loading', false)).toBe('unknown');
    expect(audienceFor('signed_out', undefined)).toBe('unknown');
  });
});

describe('a blocked audience', () => {
  it.each(['blocked', 'unknown'] as const)('%s: no client, no events, no screens', (audience) => {
    const client = fake();
    setAnalyticsClientForTests(client as unknown as PostHog, audience);
    expect(analyticsAllowed()).toBe(false);
    expect(getAnalytics()).toBeNull();
    track('onboarding_completed', {});
    trackScreen('home');
    expect(client.capture).not.toHaveBeenCalled();
    expect(client.screen).not.toHaveBeenCalled();
  });

  it('before_send drops what PostHog sends by itself (app lifecycle) once a teen signs in', () => {
    const client = fake();
    setAnalyticsClientForTests(client as unknown as PostHog, 'allowed');
    track('onboarding_completed', {});
    expect(client.capture).toHaveBeenCalledTimes(1);
    setAnalyticsAudience('blocked');
    track('onboarding_completed', {});
    expect(client.capture).toHaveBeenCalledTimes(1);
    expect(beforeSend({ event: 'Application Opened', properties: {} })).toBeNull();
  });

  it('never starts PostHog while blocked, and starts it once allowed', () => {
    const before = process.env.EXPO_PUBLIC_POSTHOG_KEY;
    process.env.EXPO_PUBLIC_POSTHOG_KEY = 'phc_test';
    try {
      setAnalyticsClientForTests(undefined, 'blocked');
      expect(getAnalytics()).toBeNull();
      expect(mockPostHog).not.toHaveBeenCalled();
      setAnalyticsAudience('allowed');
      expect(getAnalytics()).not.toBeNull();
      expect(mockPostHog).toHaveBeenCalledTimes(1);
    } finally {
      process.env.EXPO_PUBLIC_POSTHOG_KEY = before;
    }
  });
});

describe('useAnalyticsAudience (root layout)', () => {
  function Probe() {
    useAnalyticsAudience();
    return null;
  }

  beforeEach(() => {
    resetAgeBandForTests();
    mockStore.clear();
    mockAuth.session = { user: { id: 'u1' } };
  });

  it('a teen blocks analytics and the phone remembers it after sign-out; an adult clears it', async () => {
    const view = await render(<Probe />);
    expect(analyticsAllowed()).toBe(false);
    await act(async () => noteAgeBand('u1', '13_17'));
    expect(analyticsAllowed()).toBe(false);
    expect(mockStore.get('paume.analytics.minor.v1')).toBe('1');

    mockAuth.session = null;
    await view.rerender(<Probe />);
    await act(async () => {});
    expect(analyticsAllowed()).toBe(false);

    mockAuth.session = { user: { id: 'u2' } };
    await act(async () => noteAgeBand('u2', '18_plus'));
    await view.rerender(<Probe />);
    expect(analyticsAllowed()).toBe(true);
    expect(mockStore.has('paume.analytics.minor.v1')).toBe(false);
  });

  it('signed out on a phone no teen used: allowed once the phone is read', async () => {
    mockAuth.session = null;
    await render(<Probe />);
    await act(async () => {});
    expect(analyticsAllowed()).toBe(true);
  });

  it('a signed-in account with no age answered: blocked', async () => {
    await render(<Probe />);
    await act(async () => noteAgeBand('u1', null));
    expect(analyticsAllowed()).toBe(false);
  });
});
