// area-weather: hourly "playing weather" for the Home page (docs/decisions.md, 2026-12-15).
//
// Fetches the National Weather Service hourly forecast (api.weather.gov, public domain, no
// key) for one fixed point per NYC borough and upserts public.area_weather. The points are
// central public parks, written below as constants: no user location, id or IP address
// ever reaches NWS. Called hourly by pg_cron through pg_net with the x-cron-secret header
// (request_area_weather_refresh in 20261220120000_area_weather.sql).
//
// Each borough stands alone: a failed fetch keeps that borough's previous row, and the
// function never throws because one borough failed. Every request carries the User-Agent
// NWS asks for, times out after 8 s, and is retried once on 429 or 5xx after the
// Retry-After delay (at most 5 s, NWS says limits clear within about 5 s). Only
// https://api.weather.gov is ever contacted, including URLs NWS returns.
//
// Wind rule: NWS gives sustained wind as text ("10 mph", sometimes "10 to 15 mph"). A range
// is stored as its upper bound, because players should plan for the stronger wind. Gusts
// come from the hourly period when NWS includes them, otherwise from the raw gridpoint
// windGust series for that hour, and are kept only when stronger than the sustained wind.

export const NWS_ORIGIN = 'https://api.weather.gov';
export const USER_AGENT = 'Paume (playpaume.com, hello@playpaume.com)';
export const FETCH_TIMEOUT_MS = 8_000;
/** Longest wait before the single retry on 429 or 5xx. */
export const MAX_RETRY_WAIT_MS = 5_000;
export const DEFAULT_RETRY_WAIT_MS = 2_000;
/** NWS asks clients to re-check the /points grid mapping now and then. */
export const GRID_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
export const NEXT_HOURS = 6;
const MIN_SECRET_LENGTH = 32;

export type Area = { area: string; label: string; latitude: number; longitude: number };

/**
 * One forecast point per borough: a central public park, never a user's coordinate.
 * `area` is lower(courts.borough) and `label` is courts.borough exactly. Four decimals,
 * because NWS redirects /points requests with more.
 */
export const AREAS: readonly Area[] = [
  { area: 'bronx', label: 'Bronx', latitude: 40.839, longitude: -73.896 }, // Crotona Park
  { area: 'brooklyn', label: 'Brooklyn', latitude: 40.6602, longitude: -73.969 }, // Prospect Park, Long Meadow
  { area: 'manhattan', label: 'Manhattan', latitude: 40.7813, longitude: -73.9665 }, // Central Park, Great Lawn
  { area: 'queens', label: 'Queens', latitude: 40.7462, longitude: -73.845 }, // Flushing Meadows Corona Park
  { area: 'staten island', label: 'Staten Island', latitude: 40.5888, longitude: -74.1376 }, // Greenbelt
];

export type Grid = {
  gridId: string;
  gridX: number;
  gridY: number;
  forecastHourlyUrl: string;
  forecastGridUrl: string | null;
  checkedAt: string;
};

export type HourForecast = {
  start: string;
  end: string;
  temp_f: number | null;
  wind_mph: number | null;
  gust_mph: number | null;
  precip_pct: number | null;
  short_forecast: string | null;
  is_daytime: boolean | null;
};

export type WeatherRow = {
  area: string;
  label: string;
  latitude: number;
  longitude: number;
  fetched_at: string;
  valid_from: string;
  valid_until: string;
  forecast_updated_at: string | null;
  temp_f: number;
  wind_mph: number | null;
  gust_mph: number | null;
  wind_direction: string | null;
  precip_pct: number | null;
  short_forecast: string | null;
  is_daytime: boolean | null;
  next_hours: HourForecast[];
  source: 'nws';
};

export interface WeatherDeps {
  /**
   * Checks the x-cron-secret header against the Vault secret (area_weather_secret_ok):
   * true or false, or null when the secret is not set up, so the function answers 503.
   */
  checkSecret(secret: string): Promise<boolean | null>;
  fetch: typeof fetch;
  sleep(ms: number): Promise<void>;
  now(): Date;
  /** Cached grids by area (area_weather_grid). */
  loadGrids(): Promise<Record<string, Grid>>;
  saveGrid(area: string, grid: Grid): Promise<void>;
  /** Upserts one area_weather row. */
  saveWeather(row: WeatherRow): Promise<void>;
}

export class NwsError extends Error {
  constructor(readonly status: number) {
    super(`nws ${status}`);
  }
}

const isNwsUrl = (url: unknown): url is string => typeof url === 'string' && url.startsWith(`${NWS_ORIGIN}/`);

/** Retry-After in seconds (or an HTTP date), clamped to 1 to 5 s; 2 s when absent. */
export function retryWaitMs(header: string | null, now: Date): number {
  if (!header) return DEFAULT_RETRY_WAIT_MS;
  const secs = Number(header);
  const ms = Number.isFinite(secs) ? secs * 1000 : Date.parse(header) - now.getTime();
  if (!Number.isFinite(ms)) return DEFAULT_RETRY_WAIT_MS;
  return Math.min(Math.max(ms, 1000), MAX_RETRY_WAIT_MS);
}

/**
 * GET a JSON document from api.weather.gov with the User-Agent NWS requires and an 8 s
 * timeout. Retries once on 429 or 5xx. Follows at most one redirect, and only within
 * api.weather.gov. Refuses any other host before sending anything.
 */
export async function nwsGet(url: string, deps: WeatherDeps): Promise<unknown> {
  let target = url;
  let redirected = false;
  for (let attempt = 0;; attempt++) {
    if (!isNwsUrl(target)) throw new Error('refused host');
    const res = await deps.fetch(target, {
      headers: { 'user-agent': USER_AGENT, accept: 'application/geo+json' },
      redirect: 'manual',
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (res.status >= 300 && res.status < 400 && !redirected) {
      await res.body?.cancel();
      const next = res.headers.get('location');
      target = next ? new URL(next, target).toString() : '';
      redirected = true;
      attempt--;
      continue;
    }
    if ((res.status === 429 || res.status >= 500) && attempt === 0) {
      await res.body?.cancel();
      await deps.sleep(retryWaitMs(res.headers.get('retry-after'), deps.now()));
      continue;
    }
    if (!res.ok) {
      await res.body?.cancel();
      throw new NwsError(res.status);
    }
    return await res.json();
  }
}

type Quantity = { value?: unknown; unitCode?: unknown };

/** km/h, m/s or mph quantity to mph. */
function quantityMph(q: Quantity): number | null {
  if (typeof q.value !== 'number' || !Number.isFinite(q.value)) return null;
  const unit = typeof q.unitCode === 'string' ? q.unitCode : '';
  if (unit.includes('km_h')) return q.value * 0.621371;
  if (unit.includes('m_s')) return q.value * 2.236936;
  return q.value;
}

/**
 * Wind speed in whole mph from NWS text or a quantity. "10 to 15 mph" is 15 (the upper
 * bound), "Calm" is 0, anything unreadable is null.
 */
export function parseWindMph(v: unknown): number | null {
  let mph: number | null = null;
  if (typeof v === 'string') {
    if (/calm/i.test(v)) return 0;
    const nums = (v.match(/\d+(?:\.\d+)?/g) ?? []).map(Number);
    if (nums.length === 0) return null;
    mph = Math.max(...nums);
    if (/km\/?h/i.test(v)) mph *= 0.621371;
  } else if (v && typeof v === 'object') {
    mph = quantityMph(v as Quantity);
  }
  if (mph === null || !Number.isFinite(mph)) return null;
  const n = Math.round(mph);
  return n >= 0 && n <= 250 ? n : null;
}

/** Temperature in whole degrees F, or null when missing or implausible. */
export function parseTempF(v: unknown, unit?: unknown): number | null {
  let f: number | null = null;
  if (typeof v === 'number' && Number.isFinite(v)) {
    f = unit === 'C' ? v * 9 / 5 + 32 : v;
  } else if (v && typeof v === 'object') {
    const q = v as Quantity;
    if (typeof q.value === 'number' && Number.isFinite(q.value)) {
      f = typeof q.unitCode === 'string' && q.unitCode.includes('degC') ? q.value * 9 / 5 + 32 : q.value;
    }
  }
  if (f === null) return null;
  const n = Math.round(f);
  return n >= -80 && n <= 150 ? n : null;
}

function parsePct(v: unknown): number | null {
  const value = v && typeof v === 'object' ? (v as Quantity).value : null;
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return Math.min(Math.max(Math.round(value), 0), 100);
}

function parseText(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const s = v.replace(/\s+/g, ' ').trim();
  return s ? s.slice(0, 120) : null;
}

/** Duration such as PT1H, PT30M or P1DT6H, in ms. */
function durationMs(d: string): number | null {
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(d);
  if (!m || d === 'P' || d.endsWith('T')) return null;
  const [days, hours, mins, secs] = m.slice(1).map((x) => Number(x ?? 0));
  return (((days * 24 + hours) * 60 + mins) * 60 + secs) * 1000;
}

type Series = { uom?: unknown; values?: { validTime?: unknown; value?: unknown }[] };

/** The windGust value (mph) of a raw gridpoint series whose interval covers `at`. */
export function gustFromSeries(series: unknown, at: Date): number | null {
  const s = series as Series | null;
  if (!s || !Array.isArray(s.values)) return null;
  for (const v of s.values) {
    if (typeof v?.validTime !== 'string') continue;
    const [startText, dur] = v.validTime.split('/');
    const start = Date.parse(startText);
    const len = dur ? durationMs(dur) : null;
    if (!Number.isFinite(start) || len === null) continue;
    if (at.getTime() >= start && at.getTime() < start + len) {
      return parseWindMph({ value: v.value, unitCode: s.uom });
    }
  }
  return null;
}

type Period = {
  startTime?: unknown;
  endTime?: unknown;
  isDaytime?: unknown;
  temperature?: unknown;
  temperatureUnit?: unknown;
  windSpeed?: unknown;
  windGust?: unknown;
  windDirection?: unknown;
  probabilityOfPrecipitation?: unknown;
  shortForecast?: unknown;
};

type Parsed = HourForecast & { wind_direction: string | null; gustFromPeriod: boolean };

function parsePeriod(p: Period): Parsed | null {
  const start = typeof p.startTime === 'string' ? Date.parse(p.startTime) : NaN;
  const end = typeof p.endTime === 'string' ? Date.parse(p.endTime) : NaN;
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return null;
  const gust = p.windGust === undefined || p.windGust === null ? null : parseWindMph(p.windGust);
  const dir = typeof p.windDirection === 'string' && /^[NESW]{1,3}$/.test(p.windDirection) ? p.windDirection : null;
  return {
    start: new Date(start).toISOString(),
    end: new Date(end).toISOString(),
    temp_f: parseTempF(p.temperature, p.temperatureUnit),
    wind_mph: parseWindMph(p.windSpeed),
    gust_mph: gust,
    precip_pct: parsePct(p.probabilityOfPrecipitation),
    short_forecast: parseText(p.shortForecast),
    is_daytime: typeof p.isDaytime === 'boolean' ? p.isDaytime : null,
    wind_direction: dir,
    gustFromPeriod: gust !== null,
  };
}

/** A gust no stronger than the sustained wind says nothing; keep only real gusts. */
function realGust(gust: number | null, wind: number | null): number | null {
  if (gust === null) return null;
  return wind === null || gust > wind ? gust : null;
}

/**
 * The hour that is on now, then up to NEXT_HOURS after it. Null when the forecast has no
 * period covering now (stale, or starting more than an hour ahead).
 */
export function pickHours(periodsRaw: unknown, now: Date): { current: Parsed; next: Parsed[] } | null {
  if (!Array.isArray(periodsRaw)) return null;
  const periods = periodsRaw
    .map((p) => (p && typeof p === 'object' ? parsePeriod(p as Period) : null))
    .filter((p): p is Parsed => p !== null)
    .sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
  const t = now.getTime();
  const i = periods.findIndex((p) => Date.parse(p.end) > t);
  if (i < 0 || Date.parse(periods[i].start) > t + 60 * 60 * 1000) return null;
  return { current: periods[i], next: periods.slice(i + 1, i + 1 + NEXT_HOURS) };
}

type PointsBody = {
  properties?: {
    gridId?: unknown;
    gridX?: unknown;
    gridY?: unknown;
    forecastHourly?: unknown;
    forecastGridData?: unknown;
  };
};

/** GET /points for the area's fixed coordinate: the NWS office, grid cell and forecast URLs. */
export async function lookupGrid(a: Area, deps: WeatherDeps): Promise<Grid> {
  const body = (await nwsGet(`${NWS_ORIGIN}/points/${a.latitude},${a.longitude}`, deps)) as PointsBody;
  const p = body?.properties ?? {};
  if (
    typeof p.gridId !== 'string' || !/^[A-Z]{3}$/.test(p.gridId) || !Number.isInteger(p.gridX) ||
    !Number.isInteger(p.gridY) || !isNwsUrl(p.forecastHourly)
  ) {
    throw new Error('bad points response');
  }
  return {
    gridId: p.gridId,
    gridX: p.gridX as number,
    gridY: p.gridY as number,
    forecastHourlyUrl: p.forecastHourly,
    forecastGridUrl: isNwsUrl(p.forecastGridData) ? p.forecastGridData : null,
    checkedAt: deps.now().toISOString(),
  };
}

async function freshGrid(
  a: Area,
  deps: WeatherDeps,
  cached: Grid | undefined,
): Promise<{ grid: Grid; fresh: boolean }> {
  try {
    const grid = await lookupGrid(a, deps);
    await deps.saveGrid(a.area, grid).catch((e) =>
      console.error(`area-weather ${a.area}: grid not cached`, e instanceof Error ? e.message : e)
    );
    return { grid, fresh: true };
  } catch (e) {
    // A stale grid still works almost always; use it rather than skipping the hour.
    if (cached && isNwsUrl(cached.forecastHourlyUrl)) return { grid: cached, fresh: false };
    throw e;
  }
}

type HourlyBody = { properties?: { periods?: unknown; updateTime?: unknown; generatedAt?: unknown } };
type GridBody = { properties?: { windGust?: unknown } };

/** Fetches and parses one area. Throws on any failure; the caller keeps the old row. */
export async function refreshArea(a: Area, deps: WeatherDeps, cached: Grid | undefined): Promise<WeatherRow> {
  const age = cached ? deps.now().getTime() - Date.parse(cached.checkedAt) : Infinity;
  let grid: Grid;
  let fresh = false;
  if (cached && isNwsUrl(cached.forecastHourlyUrl) && age >= 0 && age < GRID_MAX_AGE_MS) {
    grid = cached;
  } else {
    ({ grid, fresh } = await freshGrid(a, deps, cached));
  }

  let hourly: HourlyBody;
  try {
    hourly = (await nwsGet(grid.forecastHourlyUrl, deps)) as HourlyBody;
  } catch (e) {
    // NWS moved the grid: look the point up again once.
    if (!(e instanceof NwsError && e.status === 404) || fresh) throw e;
    ({ grid } = await freshGrid(a, deps, undefined));
    hourly = (await nwsGet(grid.forecastHourlyUrl, deps)) as HourlyBody;
  }

  const now = deps.now();
  const hours = pickHours(hourly?.properties?.periods, now);
  if (!hours) throw new Error('no current forecast hour');
  const { current, next } = hours;
  if (current.temp_f === null) throw new Error('no temperature');

  // Gusts: the hourly forecast usually omits them; the raw gridpoint series has them.
  const all = [current, ...next];
  if (all.some((h) => !h.gustFromPeriod) && grid.forecastGridUrl) {
    try {
      const raw = (await nwsGet(grid.forecastGridUrl, deps)) as GridBody;
      for (const h of all) {
        if (!h.gustFromPeriod) h.gust_mph = gustFromSeries(raw?.properties?.windGust, new Date(h.start));
      }
    } catch (e) {
      console.error(`area-weather ${a.area}: no gusts`, e instanceof Error ? e.message : e);
    }
  }

  const updated = hourly?.properties?.updateTime ?? hourly?.properties?.generatedAt;
  const updatedMs = typeof updated === 'string' ? Date.parse(updated) : NaN;
  const hour = (h: Parsed): HourForecast => ({
    start: h.start,
    end: h.end,
    temp_f: h.temp_f,
    wind_mph: h.wind_mph,
    gust_mph: realGust(h.gust_mph, h.wind_mph),
    precip_pct: h.precip_pct,
    short_forecast: h.short_forecast,
    is_daytime: h.is_daytime,
  });

  return {
    area: a.area,
    label: a.label,
    latitude: a.latitude,
    longitude: a.longitude,
    fetched_at: now.toISOString(),
    valid_from: current.start,
    valid_until: current.end,
    forecast_updated_at: Number.isFinite(updatedMs) ? new Date(updatedMs).toISOString() : null,
    temp_f: current.temp_f,
    wind_mph: current.wind_mph,
    gust_mph: realGust(current.gust_mph, current.wind_mph),
    wind_direction: current.wind_direction,
    precip_pct: current.precip_pct,
    short_forecast: current.short_forecast,
    is_daytime: current.is_daytime,
    next_hours: next.map(hour),
    source: 'nws',
  };
}

function reason(e: unknown): string {
  if (e instanceof NwsError) return e.message;
  if (e instanceof DOMException && (e.name === 'TimeoutError' || e.name === 'AbortError')) return 'timeout';
  if (e instanceof Error) return e.message.slice(0, 80);
  return 'error';
}

export async function handleAreaWeather(req: Request, deps: WeatherDeps): Promise<Response> {
  if (req.method !== 'POST') return new Response(null, { status: 405 });
  const given = req.headers.get('x-cron-secret') ?? '';
  if (given.length < MIN_SECRET_LENGTH) return Response.json({ error: 'unauthorized' }, { status: 401 });
  let ok: boolean | null;
  try {
    ok = await deps.checkSecret(given);
  } catch (e) {
    console.error('area-weather: secret check failed', e instanceof Error ? e.message : e);
    return Response.json({ error: 'not_configured' }, { status: 503 });
  }
  if (ok === null) return Response.json({ error: 'not_configured' }, { status: 503 });
  if (!ok) return Response.json({ error: 'unauthorized' }, { status: 401 });

  let grids: Record<string, Grid> = {};
  try {
    grids = await deps.loadGrids();
  } catch (e) {
    console.error('area-weather: grid cache unreadable', e instanceof Error ? e.message : e);
  }

  const results = await Promise.all(AREAS.map(async (a) => {
    try {
      const row = await refreshArea(a, deps, grids[a.area]);
      await deps.saveWeather(row);
      return { area: a.area, ok: true as const };
    } catch (e) {
      const why = reason(e);
      console.error(`area-weather ${a.area}: kept previous row (${why})`);
      return { area: a.area, ok: false as const, reason: why };
    }
  }));

  const updated = results.filter((r) => r.ok).map((r) => r.area);
  const failed = results.flatMap((r) => (r.ok ? [] : [{ area: r.area, reason: r.reason }]));
  return Response.json({ updated, failed }, { status: updated.length > 0 ? 200 : 502 });
}
