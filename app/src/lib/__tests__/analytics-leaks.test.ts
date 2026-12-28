import fs from 'fs';
import path from 'path';

import type PostHog from 'posthog-react-native';
import { renderHook } from '@testing-library/react-native';

import { setAnalyticsClientForTests, track, trackScreen, type AnalyticsEvents } from '@/lib/analytics';
import { courtType } from '@/lib/analytics/court-type';
import { screenName } from '@/lib/analytics/screen-name';
import { COORDINATE_PAIR_PATTERN, scrubEvent, UUID_PATTERN, type CaptureEvent } from '@/lib/analytics/scrub';
import { useScreenTracking } from '@/lib/analytics/use-screen-tracking';
import { SAMPLE_COURTS } from '@/lib/courts/sample-courts';
import type { Court } from '@/lib/courts/types';

/**
 * Privacy rule: analytics never carry coordinates, and check-in events never carry
 * the court. Every event and screen name goes through the real wrapper and the
 * `before_send` scrubber, and the output is scanned for ids and coordinates.
 */
const COURT_ID = '3f6c2b1e-8a4d-4c2e-9b7a-1d2e3f4a5b6c';
const CHECKIN_ID = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';

const mockSegments: { value: string[] } = { value: [] };
jest.mock('expo-router', () => ({
  useSegments: () => mockSegments.value,
  usePathname: () => `/court/${COURT_ID}`,
}));

const court: Court = { ...SAMPLE_COURTS[0], id: COURT_ID };

/** One representative payload per event. Typed, so a new event must be added here. */
const SAMPLES: { [E in keyof AnalyticsEvents]: AnalyticsEvents[E] } = {
  onboarding_completed: {},
  permission_location_result: { status: 'granted', purpose: 'checkin', precise: true },
  court_opened: courtType(court),
  checkin_started: {},
  checkin_result: { status: 'verified', reason: null, points: 10, new_court: true },
  streak_extended: { weeks: 3 },
  account_deleted: {},
  hit_planned: { spots: 1, duration_min: 90 },
  hit_answered: { answer: 'in' },
  hit_shared: { from: 'planner', completed: true },
  invite_shared: { method: 'link', completed: false },
  invite_opened: { signed_in: true },
  invite_redeemed: {},
  save_toggled: { list: 'want_to_play', saved: true },
  session_logged: { dated: true },
  stamp_shared: {},
  search_no_results: { query_length: 11 },
  filter_used: { filter: 'indoor', on: true, active: 2 },
  rating_submitted: { kind: 'bubble', answered: 4 },
  rank_compared: { verdict: 'better', asked: 2 },
  guide_opened: { guide: 'bubbles' },
  court_report_sent: { kind: 'nets' },
  photo_added: { kind: 'me', source: 'camera', result: 'held_for_review' },
};

/**
 * Property names no event may carry: coordinates, places, and court, venue, check-in,
 * hit or invite identifiers. Saves, hits and ratings carry no court either (docs/analytics.md).
 */
/** Reviewed exceptions: a yes/no and a character count, never the court or the words. */
const REVIEWED_KEYS = new Set(['new_court', 'query_length']);
const FORBIDDEN_KEY = /(^|_)(lat|lng|lon|latitude|longitude|location|coords?|geo|address|borough|neighborhood|court|venue|checkin|hit_id|code|query|text|name|id)(_|$)/;

const fake = { capture: jest.fn(), screen: jest.fn() };

function leaks(value: unknown): string[] {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  const found: string[] = [];
  if (UUID_PATTERN.test(text)) found.push('uuid');
  if (COORDINATE_PAIR_PATTERN.test(text)) found.push('coordinates');
  if (text.includes(COURT_ID) || text.includes(court.id)) found.push('court id');
  if (text.includes(CHECKIN_ID)) found.push('check-in id');
  if (text.includes(String(court.location.latitude)) || text.includes(String(court.location.longitude)))
    found.push('court location');
  return found;
}

/** What PostHog would send: the captured call, passed through `before_send`. */
function sent(event: string, properties: Record<string, unknown>): CaptureEvent {
  return scrubEvent({ event, properties } as CaptureEvent);
}

beforeEach(() => {
  jest.clearAllMocks();
  setAnalyticsClientForTests(fake as unknown as PostHog);
});
afterAll(() => setAnalyticsClientForTests(undefined));

describe('events', () => {
  it.each(Object.keys(SAMPLES) as (keyof AnalyticsEvents)[])('%s carries no id or coordinate', (name) => {
    track(name, SAMPLES[name] as never);
    const [event, props] = fake.capture.mock.calls[0];
    expect(leaks(sent(event, props))).toEqual([]);
  });

  it.each(Object.keys(SAMPLES) as (keyof AnalyticsEvents)[])('%s property names name no place or id', (name) => {
    for (const key of Object.keys(SAMPLES[name])) if (!REVIEWED_KEYS.has(key)) expect(key).not.toMatch(FORBIDDEN_KEY);
    expect(typeof (SAMPLES.checkin_result.new_court as unknown)).toBe('boolean');
    expect(typeof (SAMPLES.search_no_results.query_length as unknown)).toBe('number');
  });

  it('every property value is a number, a boolean, null or a short word from a fixed list', () => {
    for (const props of Object.values(SAMPLES)) {
      for (const v of Object.values(props as Record<string, unknown>)) {
        if (typeof v === 'string') expect(v).toMatch(/^[a-z_]{1,24}$/);
        else expect(['number', 'boolean', 'object']).toContain(typeof v);
        if (typeof v === 'object') expect(v).toBeNull();
      }
    }
  });

  it('court_opened is the court type: surface family, access, indoor', () => {
    expect(courtType({ surfaces: ['green_clay', 'hard'], access: 'permit', indoor: false })).toEqual({
      surface: 'clay',
      access: 'permit',
      indoor: false,
    });
    expect(courtType({ surfaces: ['unknown'], access: 'unknown', indoor: null })).toEqual({
      surface: 'unknown',
      access: 'unknown',
      indoor: null,
    });
  });

  it('the scrubber drops ids and coordinates a careless call would add', () => {
    const out = sent('court_opened', {
      court_id: COURT_ID,
      courtId: 'sample-mccarren',
      checkin_ids: [CHECKIN_ID],
      ref: `/rate/${CHECKIN_ID}`,
      spot: '40.7208, -73.9507',
      surface: 'hard',
      distinct_id: 'user-1',
    });
    expect(out.properties).toEqual({ surface: 'hard', distinct_id: 'user-1' });
    expect(leaks(out.properties)).toEqual([]);
  });
});

describe('screen names', () => {
  /** Every route file in src/app, as Expo Router segments (file names, groups included). */
  function routeSegments(dir: string, prefix: string[] = []): string[][] {
    const out: string[][] = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) out.push(...routeSegments(path.join(dir, entry.name), [...prefix, entry.name]));
      else if (/\.tsx$/.test(entry.name) && !entry.name.startsWith('_')) {
        const name = entry.name.replace(/\.tsx$/, '');
        out.push(name === 'index' ? prefix : [...prefix, name]);
      }
    }
    return out;
  }
  const routes = routeSegments(path.join(__dirname, '..', '..', 'app'));

  it('covers the dynamic routes', () => {
    const names = routes.map(screenName);
    expect(names).toEqual(expect.arrayContaining(['court/[id]', 'rate/[checkinId]', 'rank/[courtId]', 'index']));
  });

  it.each(routes.map((r) => [r.join('/') || 'index', r]))('%s is sent as its route pattern', (_label, segments) => {
    const name = screenName(segments as string[]);
    expect(name).toBe((segments as string[]).filter((s) => !s.startsWith('(')).join('/') || 'index');
    expect(leaks(name)).toEqual([]);
  });

  it('the screen hook sends the pattern, never the path with the court id', async () => {
    mockSegments.value = ['court', '[id]'];
    await renderHook(() => useScreenTracking());
    expect(fake.screen).toHaveBeenCalledWith('court/[id]');
    expect(leaks(fake.screen.mock.calls)).toEqual([]);
  });

  it('a path passed by mistake loses its values', () => {
    trackScreen(`/court/${COURT_ID}`);
    trackScreen(`/rate/${CHECKIN_ID}?courtId=${COURT_ID}`);
    trackScreen('/checkin?courtId=sample-mccarren');
    trackScreen('/h/Xq7k2mWp9rTa');
    expect(fake.screen.mock.calls.map((c) => c[0])).toEqual(['court/[param]', 'rate/[param]', 'checkin', 'h/[param]']);
    const out = sent('$screen', { $screen_name: `rank/${COURT_ID}` });
    expect(out.properties?.$screen_name).toBe('rank/[param]');
    expect(leaks(fake.screen.mock.calls)).toEqual([]);
  });
});
