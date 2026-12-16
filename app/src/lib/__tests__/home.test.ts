import { redirectSystemPath } from '@/app/+native-intent';
import type { NearbyCourt } from '@/lib/courts/nearby';
import { EMPTY_SUMMARY } from '@/lib/courts/summary';
import {
  areaKey,
  formatClock,
  isFreshWeather,
  seasonBrief,
  sunsetBrief,
  weatherArea,
  weatherBrief,
  windLine,
  type AreaWeather,
} from '@/lib/home/briefs';
import {
  busyNowLine,
  closerCourtsLine,
  courtConditionLine,
  courtFactsLine,
  homeRatingLine,
  newYorkDowHour,
  openness,
  playThisWeek,
  wantsBusyness,
} from '@/lib/home/courts';
import { HOME_PATH, isAppRootUrl, launchPath } from '@/lib/home/launch';

const court = (id: string, distanceM: number, extra: Partial<NearbyCourt> = {}): NearbyCourt => ({
  id,
  name: `Court ${id}`,
  location: { latitude: 40.74, longitude: -73.99 },
  courtCount: 6,
  surfaces: ['hard'],
  indoor: false,
  lit: false,
  access: 'public',
  status: 'open',
  reviewStatus: 'approved',
  inSeason: true,
  borough: 'Manhattan',
  bookingUrl: null,
  sourceName: 'nyc_parks',
  sourceUrl: null,
  sourceLicense: 'NYC Open Data',
  distanceM,
  ...extra,
});

describe('launch path', () => {
  it('sends a plain launch to Home and leaves deep links alone', () => {
    for (const root of [
      'paume://',
      'paume:///',
      '/',
      '',
      'paume:///?ref=icon',
      'exp://192.168.1.4:8081/--/',
      'https://playpaume.com/',
    ]) {
      expect(isAppRootUrl(root)).toBe(true);
      expect(launchPath(root, true)).toBe(HOME_PATH);
    }
    for (const deep of [
      'paume://checkin',
      'paume:///court/abc',
      'paume://auth/callback?code=1',
      '/ranked',
      'exp://192.168.1.4:8081/--/social',
    ]) {
      expect(isAppRootUrl(deep)).toBe(false);
      expect(launchPath(deep, true)).toBe(deep);
    }
  });

  it('only rewrites the launch, never a link that arrives while the app is open', () => {
    expect(launchPath('paume:///', false)).toBe('paume:///');
    expect(redirectSystemPath({ path: 'paume:///', initial: true })).toBe('/home');
    expect(redirectSystemPath({ path: 'paume://checkin', initial: true })).toBe('paume://checkin');
  });
});

// A winter day (Parks outdoor courts closed until Apr 7) and a summer one, both New York noon.
const JAN = new Date('2027-01-12T17:00:00Z');
const JULY = new Date('2027-07-12T16:00:00Z');

describe('play this week', () => {
  it('lists the open courts, indoor first in winter, and counts the closed ones it left out', () => {
    const courts = [
      court('parks-a', 300, { inSeason: false }),
      court('parks-b', 600, { inSeason: false }),
      court('closed', 400, { status: 'closed' }),
      court('osm', 700, { status: 'unknown', reviewStatus: 'needs_review' }),
      court('bubble', 1500, { indoor: true, access: 'pay_and_play' }),
      court('indoor', 900, { indoor: true, access: 'pay_and_play', lit: true }),
      court('private', 50, { access: 'private' }),
      court('rejected', 60, { reviewStatus: 'rejected' }),
      court('far-parks', 3000, { inSeason: false }),
    ];
    const list = playThisWeek(courts, JAN, 4);
    expect(list.indoorSeason).toBe(true);
    expect(list.courts.map((c) => c.id)).toEqual(['indoor', 'bubble', 'osm']);
    // parks-a, parks-b and the closed court are nearer than the bubble; the far Parks court is not.
    expect(list.closer).toEqual({ closed: 1, outOfSeason: 2, withinM: 600 });
    // A real distance, never a vague "closer" (blind testers read it as closer than them).
    const km = (m: number) => `${(m / 1000).toFixed(1)} km`;
    expect(closerCourtsLine(list.closer, km)).toBe(
      '3 courts within 0.6 km are closed or out of season, so they are not listed',
    );
    expect(closerCourtsLine({ closed: 0, outOfSeason: 6, withinM: 1200 }, km)).toBe(
      '6 courts within 1.2 km are closed for the season, so they are not listed',
    );
    expect(closerCourtsLine({ closed: 1, outOfSeason: 0, withinM: 300 }, km)).toBe(
      '1 court within 0.3 km is closed, so it is not listed',
    );
    // Location off: no distance from the player to give.
    expect(closerCourtsLine({ closed: 0, outOfSeason: 2, withinM: 300 })).toBe(
      '2 courts near here are closed for the season, so they are not listed',
    );
    expect(closerCourtsLine({ closed: 0, outOfSeason: 0, withinM: 0 })).toBeNull();
  });

  it('with nothing open, lists nothing and says nothing about closer ones', () => {
    const list = playThisWeek([court('a', 100, { inSeason: false }), court('b', 200, { inSeason: false })], JAN);
    expect(list.courts).toEqual([]);
    expect(closerCourtsLine(list.closer)).toBeNull();
  });

  it('in summer, orders by open then distance, indoor or not', () => {
    const courts = [
      court('indoor', 900, { indoor: true, access: 'pay_and_play' }),
      court('park', 300, { access: 'permit' }),
      court('osm', 100, { status: 'unknown' }),
    ];
    const list = playThisWeek(courts, JULY);
    expect(list.indoorSeason).toBe(false);
    expect(list.courts.map((c) => c.id)).toEqual(['park', 'indoor', 'osm']);
    // The same courts in January: indoor leads.
    expect(playThisWeek(courts, JAN).courts.map((c) => c.id)).toEqual(['indoor', 'park', 'osm']);
  });

  it('says how many courts, which surface and indoor or outdoor first', () => {
    expect(courtFactsLine({ courtCount: 6, surfaces: ['hard'], indoor: true })).toBe('6 hard courts, indoor');
    expect(courtFactsLine({ courtCount: 26, surfaces: ['green_clay', 'hard'], indoor: false })).toBe(
      '26 green clay and hard courts, outdoor',
    );
    expect(courtFactsLine({ courtCount: 1, surfaces: ['clay'], indoor: null })).toBe('1 red clay court');
    expect(courtFactsLine({ courtCount: null, surfaces: ['hard'], indoor: true })).toBe('Hard courts, indoor');
    expect(courtFactsLine({ courtCount: null, surfaces: ['unknown'], indoor: null })).toBe(
      'Number of courts not listed',
    );
  });

  it("says who can play and today's condition in plain words", () => {
    expect(courtConditionLine(court('x', 0, { access: 'pay_and_play', lit: true, indoor: true }))).toBe('Pay and play');
    expect(courtConditionLine(court('x', 0, { lit: true }))).toBe('Public and free, lights');
    expect(courtConditionLine(court('x', 0, { access: 'permit', inSeason: false, lit: true }))).toBe(
      'Permit needed. Out of season, nets may be down',
    );
    expect(courtConditionLine(court('x', 0, { access: 'members' }))).toBe('Members club');
    expect(courtConditionLine(court('x', 0, { status: 'closed' }))).toBe('Public and free. Closed');
    expect(courtConditionLine(court('x', 0, { status: 'unknown', access: 'unknown' }))).toBe(
      'Access not confirmed. Opening hours not confirmed',
    );
    expect(openness(court('x', 0, { status: 'unknown' }))).toBe('unconfirmed');
  });

  it('shows ratings only above the thresholds, always with a count and the latest rating (Rule 2)', () => {
    const now = new Date('2026-12-15T15:00:00Z');
    const lastRatedAt = '2026-12-12T12:00:00';
    expect(homeRatingLine(EMPTY_SUMMARY, now)).toBeNull();
    // Score from 9 players and a surface meter from 2 ratings: both too thin to show.
    const thin = {
      ...EMPTY_SUMMARY,
      score: 9.9,
      scorePlayers: 9,
      lastRatedAt,
      meters: [{ id: 'surface', label: 'Surface', mean: 5, n: 2 }],
    };
    expect(homeRatingLine(thin, now)).toBeNull();
    const surfaceOnly = { ...thin, meters: [{ id: 'surface', label: 'Surface', mean: 4.2, n: 12 }] };
    expect(homeRatingLine(surfaceOnly, now)).toBe('Surface 4.2 of 5 from 12 players. Latest rating 3 days ago');
    const both = { ...surfaceOnly, score: 8.36, scorePlayers: 14 };
    expect(homeRatingLine(both, now)).toBe(
      "Players' preference 8.4 of 10 from head-to-head picks by 14 players, surface 4.2 of 5 from 12 players. Latest rating 3 days ago",
    );
  });

  it('busyness: live reports with counts, else this hour of the typical week, else nothing', () => {
    const now = new Date('2026-12-15T15:20:00Z'); // Tuesday 10:20 am in New York
    expect(newYorkDowHour(now)).toEqual({ dow: 2, hour: 10 });
    const typical = {
      typical: [{ dow: 2, hour: 10, share: 0.9 }],
      typical_checkins: 41,
      typical_players: 17,
      typical_weeks: 8,
    };
    expect(busyNowLine({ live: null, ...typical }, now)).toBe(
      'Around now is usually one of its busiest hours (41 check-ins by 17 players, last 8 weeks)',
    );
    expect(busyNowLine({ live: null, ...typical, typical: [{ dow: 2, hour: 11, share: 1 }] }, now)).toBeNull();
    expect(
      busyNowLine(
        { live: { free: 3, total: 6, level: null, waiting: false, reports: 2, latest_min: 5 }, ...typical },
        now,
      ),
    ).toBe('Players say about 3 of 6 courts free (2 reports, latest 5 min ago)');
    // Before launch live is null, and courts without typical cells say nothing.
    expect(busyNowLine({ live: null, typical: [] }, now)).toBeNull();
    expect(busyNowLine(null, now)).toBeNull();
  });

  it('asks for busyness only where it can exist', () => {
    expect(wantsBusyness(court('x', 0, { access: 'pay_and_play' }))).toBe(true);
    expect(wantsBusyness(court('x', 0, { access: 'members' }))).toBe(false);
    expect(wantsBusyness(court('x', 0, { access: 'school' }))).toBe(false);
    expect(wantsBusyness(court('x', 0, { inSeason: false }))).toBe(false);
  });
});

describe('briefs', () => {
  const now = new Date('2026-12-15T20:00:00Z');
  const row: AreaWeather = {
    area: 'manhattan',
    fetched_at: '2026-12-15T19:30:00Z',
    temp_f: 41,
    wind_mph: 14,
    gust_mph: 25,
    precip_pct: 10,
    short_forecast: 'Mostly Cloudy',
    is_daytime: true,
  };

  it('picks the weather area from the nearest court with a borough, lowercased like courts.borough', () => {
    expect(areaKey('Staten Island')).toBe('staten island');
    expect(areaKey(null)).toBeNull();
    const area = weatherArea([
      court('osm', 50, { borough: null }),
      court('far', 900, { borough: 'Brooklyn' }),
      court('near', 200),
    ]);
    expect(area).toEqual({ key: 'manhattan', label: 'Manhattan' });
    expect(weatherArea([court('osm', 50, { borough: null })])).toBeNull();
  });

  it('shows fresh weather with a plain wind line, and hides stale or missing weather', () => {
    expect(weatherBrief(row, 'Manhattan', now)).toEqual({
      headline: 'Manhattan: 41°F, mostly cloudy',
      wind: 'Wind 14 mph, gusts 25: expect a tough toss outdoors',
      rain: null,
    });
    expect(weatherBrief({ ...row, precip_pct: 60 }, 'Manhattan', now)?.rain).toBe('60% chance of rain');
    expect(weatherBrief({ ...row, fetched_at: '2026-12-15T16:59:00Z' }, 'Manhattan', now)).toBeNull();
    expect(weatherBrief(null, 'Manhattan', now)).toBeNull();
    // A forecast hour without wind still shows; one with nothing at all does not.
    expect(weatherBrief({ ...row, wind_mph: null, gust_mph: null }, 'Manhattan', now)).toEqual({
      headline: 'Manhattan: 41°F, mostly cloudy',
      wind: null,
      rain: null,
    });
    expect(weatherBrief({ ...row, temp_f: null, wind_mph: null, short_forecast: null }, 'Manhattan', now)).toBeNull();
    expect(isFreshWeather({ fetched_at: 'not a date' }, now)).toBe(false);
    expect(isFreshWeather({ fetched_at: '2026-12-15T21:00:00Z' }, now)).toBe(false);
  });

  it('says wind plainly at each strength', () => {
    expect(windLine(4, null)).toBe('Wind 4 mph: calm enough for a clean toss');
    expect(windLine(9, 9)).toBe('Wind 9 mph: you will feel it on the toss');
    expect(windLine(22, 35)).toBe('Wind 22 mph, gusts 35: hard going outdoors, indoor courts are the better bet');
  });

  it('gives sunset from the court and counts open courts playable after dark in the list', () => {
    const listed = [
      court('lit', 100, { lit: true }),
      court('dark', 200),
      court('closed-lit', 300, { lit: true, inSeason: false }),
    ];
    const at = { latitude: 40.7359, longitude: -73.9911 };
    const noon = new Date('2026-12-15T17:00:00Z');
    expect(sunsetBrief(at, listed, noon)).toMatch(/^Sunset \d{1,2}:\d{2} pm\. 1 open court above has lights$/);
    const indoor = [court('a', 100, { indoor: true, lit: true }), court('b', 200, { indoor: true })];
    expect(sunsetBrief(at, indoor, noon)).toMatch(/\. 2 open courts above are indoor$/);
    expect(sunsetBrief(at, [...indoor, court('c', 300, { lit: true })], noon)).toMatch(
      /\. 3 open courts above are indoor or lit$/,
    );
    expect(sunsetBrief(at, [indoor[0]], noon)).toMatch(/\. 1 open court above is indoor$/);
    const night = new Date('2026-12-16T01:00:00Z');
    expect(sunsetBrief(at, [court('dark', 200)], night)).toMatch(
      /^Dark since \d{1,2}:\d{2} pm\. No open court above lists lights$/,
    );
    expect(sunsetBrief(null, listed, noon)).toBeNull();
    expect(formatClock(new Date(2026, 11, 15, 16, 31))).toBe('4:31 pm');
  });

  it('counts open indoor venues in the off-season from the courts loaded', () => {
    const courts = [
      court('parks', 100, { inSeason: false }),
      court('bubble', 200, { indoor: true }),
      court('indoor', 300, { indoor: true, access: 'pay_and_play' }),
      court('indoor-closed', 300, { indoor: true, status: 'closed' }),
    ];
    expect(seasonBrief(courts, '6.2 mi')).toBe(
      'NYC Parks outdoor courts reopen in April. 2 indoor and bubble venues within 6.2 mi are open',
    );
    expect(seasonBrief([court('osm', 100, { inSeason: false, sourceName: 'osm' })], '6.2 mi')).toBe(
      'Some outdoor courts near you are out of season. No indoor venue within 6.2 mi is listed as open',
    );
    // In season, there is nothing to say.
    expect(seasonBrief([court('parks', 100)], '6.2 mi')).toBeNull();
  });
});
