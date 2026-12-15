import { assert, assertEquals } from '@std/assert';

import {
  AREAS,
  type Grid,
  gustFromSeries,
  handleAreaWeather,
  NWS_ORIGIN,
  parseTempF,
  parseWindMph,
  pickHours,
  retryWaitMs,
  USER_AGENT,
  type WeatherDeps,
  type WeatherRow,
} from './handler.ts';

const SECRET = 'test-cron-secret-0123456789abcdef0123';
const NOW = new Date('2026-12-15T15:20:00Z');

/** Ten hourly periods from 14:00Z (09:00 New York); the one on at NOW is index 1. */
function periods(over: (i: number) => Record<string, unknown> = () => ({})) {
  return Array.from({ length: 10 }, (_, i) => {
    const start = new Date(Date.UTC(2026, 11, 15, 14 + i));
    const end = new Date(start.getTime() + 3600_000);
    return {
      number: i + 1,
      name: '',
      startTime: start.toISOString().replace('.000Z', '+00:00'),
      endTime: end.toISOString().replace('.000Z', '+00:00'),
      isDaytime: i < 7,
      temperature: 40 + i,
      temperatureUnit: 'F',
      temperatureTrend: '',
      probabilityOfPrecipitation: { unitCode: 'wmoUnit:percent', value: i * 5 },
      windSpeed: i === 1 ? '10 to 15 mph' : `${8 + i} mph`,
      windDirection: 'NW',
      icon: 'https://api.weather.gov/icons/land/day/sct?size=small',
      shortForecast: 'Mostly Sunny',
      detailedForecast: '',
      ...over(i),
    };
  });
}

type Route = (url: string) => Response | Promise<Response>;

/** A fake api.weather.gov: grid cell i for AREAS[i], with hooks per URL. */
function nws(opts: { routes?: Record<string, Route>; hourly?: unknown; gusts?: unknown } = {}) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const fetch = async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    for (const [part, route] of Object.entries(opts.routes ?? {})) {
      if (url.endsWith(part)) return await route(url);
    }
    const pm = url.match(/\/points\/([-\d.]+),([-\d.]+)$/);
    if (pm) {
      const i = AREAS.findIndex((a) => `${a.latitude},${a.longitude}` === `${pm[1]},${pm[2]}`);
      return Response.json({
        properties: {
          gridId: 'OKX',
          gridX: 30 + i,
          gridY: 35,
          forecastHourly: `${NWS_ORIGIN}/gridpoints/OKX/${30 + i},35/forecast/hourly`,
          forecastGridData: `${NWS_ORIGIN}/gridpoints/OKX/${30 + i},35`,
        },
      });
    }
    if (url.endsWith('/forecast/hourly')) {
      return Response.json(
        opts.hourly ?? { properties: { updateTime: '2026-12-15T14:52:11+00:00', periods: periods() } },
      );
    }
    if (/\/gridpoints\/OKX\/\d+,35$/.test(url)) {
      return Response.json({
        properties: {
          windGust: opts.gusts ?? {
            uom: 'wmoUnit:km_h-1',
            values: [
              { validTime: '2026-12-15T14:00:00+00:00/PT1H', value: 20 },
              { validTime: '2026-12-15T15:00:00+00:00/PT2H', value: 40.2335 }, // 25 mph
              { validTime: '2026-12-15T17:00:00+00:00/P1DT6H', value: 9 },
            ],
          },
        },
      });
    }
    return new Response('not found', { status: 404 });
  };
  return { calls, fetch: fetch as typeof globalThis.fetch };
}

function grid(i: number, checkedAt = '2026-12-14T00:00:00Z'): Grid {
  return {
    gridId: 'OKX',
    gridX: 30 + i,
    gridY: 35,
    forecastHourlyUrl: `${NWS_ORIGIN}/gridpoints/OKX/${30 + i},35/forecast/hourly`,
    forecastGridUrl: `${NWS_ORIGIN}/gridpoints/OKX/${30 + i},35`,
    checkedAt,
  };
}

const allGrids = () => Object.fromEntries(AREAS.map((a, i) => [a.area, grid(i)]));

function deps(fake: ReturnType<typeof nws>, over: Partial<WeatherDeps> = {}) {
  const saved = new Map<string, WeatherRow>();
  const grids = new Map<string, Grid>();
  const sleeps: number[] = [];
  const d: WeatherDeps = {
    checkSecret: (s) => Promise.resolve(s === SECRET),
    fetch: fake.fetch,
    sleep: (ms) => {
      sleeps.push(ms);
      return Promise.resolve();
    },
    now: () => NOW,
    loadGrids: () => Promise.resolve({}),
    saveGrid: (area, g) => {
      grids.set(area, g);
      return Promise.resolve();
    },
    saveWeather: (row) => {
      saved.set(row.area, row);
      return Promise.resolve();
    },
    ...over,
  };
  return { d, saved, grids, sleeps };
}

const post = (secret: string | null = SECRET) =>
  new Request('http://x/area-weather', {
    method: 'POST',
    headers: secret === null ? {} : { 'x-cron-secret': secret },
  });

Deno.test('wind text: a range is its upper bound, calm is 0, km/h converts', () => {
  assertEquals(parseWindMph('10 to 15 mph'), 15);
  assertEquals(parseWindMph('5 mph'), 5);
  assertEquals(parseWindMph('0 mph'), 0);
  assertEquals(parseWindMph('Calm'), 0);
  assertEquals(parseWindMph('20 km/h'), 12);
  assertEquals(parseWindMph({ value: 40.2335, unitCode: 'wmoUnit:km_h-1' }), 25);
  assertEquals(parseWindMph({ value: 10, unitCode: 'wmoUnit:m_s-1' }), 22);
  assertEquals(parseWindMph(''), null);
  assertEquals(parseWindMph(null), null);
  assertEquals(parseWindMph('999 mph'), null);
});

Deno.test('temperature: F as is, C converted, implausible dropped', () => {
  assertEquals(parseTempF(41, 'F'), 41);
  assertEquals(parseTempF(5, 'C'), 41);
  assertEquals(parseTempF({ value: 5, unitCode: 'wmoUnit:degC' }), 41);
  assertEquals(parseTempF(400, 'F'), null);
  assertEquals(parseTempF(null, 'F'), null);
});

Deno.test('gust series: the interval covering the hour, durations with days', () => {
  const s = {
    uom: 'wmoUnit:km_h-1',
    values: [
      { validTime: '2026-12-15T15:00:00+00:00/PT2H', value: 40.2335 },
      { validTime: '2026-12-15T17:00:00+00:00/P1DT6H', value: 32.2 },
    ],
  };
  assertEquals(gustFromSeries(s, new Date('2026-12-15T16:00:00Z')), 25);
  assertEquals(gustFromSeries(s, new Date('2026-12-16T20:00:00Z')), 20);
  assertEquals(gustFromSeries(s, new Date('2026-12-17T00:00:00Z')), null);
  assertEquals(gustFromSeries(null, NOW), null);
});

Deno.test('current hour: the period on now, never a stale one', () => {
  const h = pickHours(periods(), NOW)!;
  assertEquals(h.current.start, '2026-12-15T15:00:00.000Z');
  assertEquals(h.next.length, 6);
  assertEquals(pickHours(periods(), new Date('2026-12-16T03:00:00Z')), null); // all ended
  assertEquals(pickHours(periods(), new Date('2026-12-15T11:00:00Z')), null); // starts 3 h ahead
  assertEquals(pickHours('nope', NOW), null);
});

Deno.test('retry wait: Retry-After seconds, capped at 5 s, 2 s by default', () => {
  assertEquals(retryWaitMs('3', NOW), 3000);
  assertEquals(retryWaitMs('60', NOW), 5000);
  assertEquals(retryWaitMs(null, NOW), 2000);
  assertEquals(retryWaitMs('0', NOW), 1000);
});

Deno.test('fetches every borough and upserts parsed rows', async () => {
  const fake = nws();
  const t = deps(fake);
  const res = await handleAreaWeather(post(), t.d);
  assertEquals(res.status, 200);
  assertEquals(await res.json(), { updated: AREAS.map((a) => a.area), failed: [] });
  assertEquals([...t.saved.keys()].sort(), ['bronx', 'brooklyn', 'manhattan', 'queens', 'staten island']);

  const m = t.saved.get('manhattan')!;
  assertEquals(m.label, 'Manhattan');
  assertEquals(m.fetched_at, NOW.toISOString());
  assertEquals(m.valid_from, '2026-12-15T15:00:00.000Z');
  assertEquals(m.valid_until, '2026-12-15T16:00:00.000Z');
  assertEquals(m.forecast_updated_at, '2026-12-15T14:52:11.000Z');
  assertEquals(m.temp_f, 41);
  assertEquals(m.wind_mph, 15); // '10 to 15 mph'
  assertEquals(m.gust_mph, 25); // 40.2335 km/h from the gridpoint series
  assertEquals(m.wind_direction, 'NW');
  assertEquals(m.precip_pct, 5);
  assertEquals(m.short_forecast, 'Mostly Sunny');
  assertEquals(m.is_daytime, true);
  assertEquals(m.source, 'nws');
  assertEquals(m.next_hours.length, 6);
  assertEquals(m.next_hours[0], {
    start: '2026-12-15T16:00:00.000Z',
    end: '2026-12-15T17:00:00.000Z',
    temp_f: 42,
    wind_mph: 10,
    gust_mph: 25,
    precip_pct: 10,
    short_forecast: 'Mostly Sunny',
    is_daytime: true,
  });
  // 9 km/h (6 mph) is no stronger than the 11 mph wind: not a gust.
  assertEquals(m.next_hours[1].gust_mph, null);

  // No cache yet: one /points lookup per borough, each cached for next time.
  assertEquals(t.grids.size, 5);
  assertEquals(t.grids.get('queens')?.forecastHourlyUrl, `${NWS_ORIGIN}/gridpoints/OKX/33,35/forecast/hourly`);
  assertEquals(fake.calls.filter((c) => c.url.includes('/points/')).length, 5);
});

Deno.test('every request goes to api.weather.gov with the Paume User-Agent and a timeout', async () => {
  const fake = nws();
  await handleAreaWeather(post(), deps(fake).d);
  assert(fake.calls.length >= 15);
  for (const c of fake.calls) {
    assert(c.url.startsWith(`${NWS_ORIGIN}/`), `contacted ${c.url}`);
    const h = new Headers(c.init?.headers);
    assertEquals(h.get('user-agent'), USER_AGENT);
    assertEquals(h.get('accept'), 'application/geo+json');
    assert(c.init?.signal instanceof AbortSignal, 'no timeout signal');
    assertEquals(c.init?.redirect, 'manual');
  }
  // The forecast points are the fixed park coordinates, never anything else.
  const points = fake.calls.filter((c) => c.url.includes('/points/')).map((c) => c.url).sort();
  assertEquals(points, AREAS.map((a) => `${NWS_ORIGIN}/points/${a.latitude},${a.longitude}`).sort());
});

Deno.test('a fresh cached grid skips /points', async () => {
  const fake = nws();
  const t = deps(fake, { loadGrids: () => Promise.resolve(allGrids()) });
  await handleAreaWeather(post(), t.d);
  assertEquals(fake.calls.filter((c) => c.url.includes('/points/')).length, 0);
  assertEquals(t.grids.size, 0);
  assertEquals(t.saved.size, 5);
});

Deno.test('a grid older than a week is looked up again', async () => {
  const fake = nws();
  const old = { ...allGrids(), manhattan: grid(2, '2026-12-01T00:00:00Z') };
  const t = deps(fake, { loadGrids: () => Promise.resolve(old) });
  await handleAreaWeather(post(), t.d);
  assertEquals(fake.calls.filter((c) => c.url.includes('/points/')).map((c) => c.url), [
    `${NWS_ORIGIN}/points/40.7813,-73.9665`,
  ]);
  assertEquals(t.grids.get('manhattan')?.checkedAt, NOW.toISOString());
});

Deno.test('a failing borough keeps its old row and never stops the others', async () => {
  const fake = nws({ routes: { 'OKX/31,35/forecast/hourly': () => new Response('down', { status: 503 }) } });
  const old = { area: 'brooklyn', temp_f: 38 } as WeatherRow;
  const t = deps(fake);
  t.saved.set('brooklyn', old);
  const res = await handleAreaWeather(post(), t.d);
  assertEquals(res.status, 200);
  const body = await res.json();
  assertEquals(body.failed, [{ area: 'brooklyn', reason: 'nws 503' }]);
  assertEquals(body.updated.length, 4);
  assertEquals(t.saved.get('brooklyn'), old); // untouched
  // Retried exactly once, politely.
  assertEquals(fake.calls.filter((c) => c.url.endsWith('OKX/31,35/forecast/hourly')).length, 2);
  assertEquals(t.sleeps, [2000]);
});

Deno.test('429 then success: one retry after Retry-After', async () => {
  let n = 0;
  const fake = nws({
    routes: {
      'OKX/32,35/forecast/hourly': () =>
        n++ === 0
          ? new Response('slow down', { status: 429, headers: { 'retry-after': '3' } })
          : Response.json({ properties: { periods: periods() } }),
    },
  });
  const t = deps(fake);
  const res = await handleAreaWeather(post(), t.d);
  assertEquals((await res.json()).failed, []);
  assertEquals(t.sleeps, [3000]);
  assertEquals(t.saved.get('manhattan')?.temp_f, 41);
  assertEquals(t.saved.get('manhattan')?.forecast_updated_at, null);
});

Deno.test('a 4xx other than 404 is not retried', async () => {
  const fake = nws({ routes: { 'OKX/30,35/forecast/hourly': () => new Response('bad', { status: 400 }) } });
  const t = deps(fake, { loadGrids: () => Promise.resolve(allGrids()) });
  const body = await (await handleAreaWeather(post(), t.d)).json();
  assertEquals(body.failed, [{ area: 'bronx', reason: 'nws 400' }]);
  assertEquals(fake.calls.filter((c) => c.url.endsWith('OKX/30,35/forecast/hourly')).length, 1);
  assertEquals(t.sleeps, []);
});

Deno.test('a timed-out fetch fails only that borough', async () => {
  const fake = nws({
    routes: {
      'OKX/34,35/forecast/hourly': () => Promise.reject(new DOMException('Signal timed out.', 'TimeoutError')),
    },
  });
  const t = deps(fake, { loadGrids: () => Promise.resolve(allGrids()) });
  const body = await (await handleAreaWeather(post(), t.d)).json();
  assertEquals(body.failed, [{ area: 'staten island', reason: 'timeout' }]);
  assertEquals(t.saved.size, 4);
});

Deno.test('a moved grid (404 on the cached URL) is looked up again once', async () => {
  const fake = nws({ routes: { 'OKX/99,99/forecast/hourly': () => new Response('gone', { status: 404 }) } });
  const grids = {
    ...allGrids(),
    queens: { ...grid(3), forecastHourlyUrl: `${NWS_ORIGIN}/gridpoints/OKX/99,99/forecast/hourly` },
  };
  const t = deps(fake, { loadGrids: () => Promise.resolve(grids) });
  const body = await (await handleAreaWeather(post(), t.d)).json();
  assertEquals(body.failed, []);
  assertEquals(t.grids.get('queens')?.forecastHourlyUrl, `${NWS_ORIGIN}/gridpoints/OKX/33,35/forecast/hourly`);
  assertEquals(t.saved.get('queens')?.temp_f, 41);
});

Deno.test('a forecast URL on another host is refused before any request', async () => {
  const fake = nws({
    routes: {
      '/points/40.6602,-73.969': () =>
        Response.json({
          properties: {
            gridId: 'OKX',
            gridX: 31,
            gridY: 35,
            forecastHourly: 'https://evil.example.com/forecast/hourly',
          },
        }),
    },
  });
  const t = deps(fake);
  const body = await (await handleAreaWeather(post(), t.d)).json();
  assertEquals(body.failed, [{ area: 'brooklyn', reason: 'bad points response' }]);
  assert(fake.calls.every((c) => c.url.startsWith(`${NWS_ORIGIN}/`)));
});

Deno.test('a redirect off api.weather.gov is never followed', async () => {
  const fake = nws({
    routes: {
      'OKX/30,35/forecast/hourly': () =>
        new Response(null, { status: 301, headers: { location: 'https://evil.example.com/x' } }),
    },
  });
  const t = deps(fake, { loadGrids: () => Promise.resolve(allGrids()) });
  const body = await (await handleAreaWeather(post(), t.d)).json();
  assertEquals(body.failed, [{ area: 'bronx', reason: 'refused host' }]);
  assert(fake.calls.every((c) => c.url.startsWith(`${NWS_ORIGIN}/`)));
});

Deno.test('a stale forecast keeps the old row', async () => {
  const fake = nws({ hourly: { properties: { periods: periods().slice(0, 1) } } }); // only 14:00 to 15:00
  const t = deps(fake, { loadGrids: () => Promise.resolve(allGrids()) });
  const res = await handleAreaWeather(post(), t.d);
  assertEquals(res.status, 502);
  const body = await res.json();
  assertEquals(body.updated, []);
  assertEquals(body.failed.length, 5);
  assertEquals(body.failed[0].reason, 'no current forecast hour');
  assertEquals(t.saved.size, 0);
});

Deno.test('a gust in the hourly period is used without the gridpoint call', async () => {
  const fake = nws({ hourly: { properties: { periods: periods(() => ({ windGust: '30 mph' })) } } });
  const t = deps(fake, { loadGrids: () => Promise.resolve(allGrids()) });
  await handleAreaWeather(post(), t.d);
  assertEquals(t.saved.get('bronx')?.gust_mph, 30);
  assertEquals(fake.calls.filter((c) => /\/gridpoints\/OKX\/\d+,35$/.test(c.url)).length, 0);
});

Deno.test('missing gusts or precipitation are null, not a failure', async () => {
  const fake = nws({
    hourly: { properties: { periods: periods(() => ({ probabilityOfPrecipitation: { value: null } })) } },
    routes: { 'OKX/30,35': () => new Response('down', { status: 500 }) },
  });
  const t = deps(fake, { loadGrids: () => Promise.resolve(allGrids()) });
  await handleAreaWeather(post(), t.d);
  const b = t.saved.get('bronx')!;
  assertEquals(b.gust_mph, null);
  assertEquals(b.precip_pct, null);
  assertEquals(b.temp_f, 41);
});

Deno.test('a failed save for one borough leaves the others saved', async () => {
  const fake = nws();
  const t = deps(fake);
  const save = t.d.saveWeather;
  t.d.saveWeather = (row) => row.area === 'queens' ? Promise.reject(new Error('area_weather: boom')) : save(row);
  const body = await (await handleAreaWeather(post(), t.d)).json();
  assertEquals(body.failed, [{ area: 'queens', reason: 'area_weather: boom' }]);
  assertEquals(t.saved.size, 4);
});

Deno.test('running twice is idempotent: same rows, one per borough', async () => {
  const t = deps(nws());
  await handleAreaWeather(post(), t.d);
  const first = structuredClone([...t.saved.entries()]);
  await handleAreaWeather(post(), t.d);
  assertEquals([...t.saved.entries()], first);
});

Deno.test('refuses callers without the cron secret, and other methods, before any fetch', async () => {
  const fake = nws();
  assertEquals((await handleAreaWeather(post(null), deps(fake).d)).status, 401);
  assertEquals((await handleAreaWeather(post('wrong'), deps(fake).d)).status, 401);
  assertEquals((await handleAreaWeather(post(SECRET.slice(0, -1)), deps(fake).d)).status, 401);
  assertEquals((await handleAreaWeather(new Request('http://x'), deps(fake).d)).status, 405);
  assertEquals((await handleAreaWeather(post('short'), deps(fake).d)).status, 401);
  assertEquals(
    (await handleAreaWeather(post(), deps(fake, { checkSecret: () => Promise.resolve(null) }).d)).status,
    503,
  );
  assertEquals(
    (await handleAreaWeather(post(), deps(fake, { checkSecret: () => Promise.reject(new Error('down')) }).d)).status,
    503,
  );
  assertEquals(fake.calls.length, 0);
});
