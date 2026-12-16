import type { NearbyCourt } from '@/lib/courts/nearby';
import { NYC_PARKS_SEASON } from '@/lib/courts/season';
import type { LatLng } from '@/lib/courts/types';
import { sunTimes } from '@/lib/time/sunset';

import { openness } from './courts';

/**
 * Home's briefs: short lines a player reads before going out, each shown only when it
 * has data. Weather comes from the `area_weather` table for the nearest court's borough;
 * sunset from the court's own location. Nothing here uses the player's location.
 */

/**
 * The columns Home reads from `area_weather` (one row per borough, refreshed hourly by the
 * server from a fixed point in each borough). Values the forecast lacks are null.
 */
export type AreaWeather = {
  area: string;
  fetched_at: string;
  temp_f: number | null;
  wind_mph: number | null;
  gust_mph: number | null;
  precip_pct: number | null;
  short_forecast: string | null;
  is_daytime: boolean | null;
};

/** Weather older than this is not shown at all. */
export const WEATHER_MAX_AGE_MS = 3 * 60 * 60 * 1000;
/** A little clock skew between phone and server is not "from the future". */
const CLOCK_SKEW_MS = 10 * 60 * 1000;

/** `area_weather.area` is the court's borough in lowercase ("manhattan", "staten island"). */
export function areaKey(borough: string | null | undefined): string | null {
  const k = borough?.trim().toLowerCase();
  return k ? k : null;
}

/** The borough of the nearest court that has one, already on the phone; never a coordinate. */
export function weatherArea(courts: readonly NearbyCourt[]): { key: string; label: string } | null {
  const nearest = [...courts].sort((a, b) => a.distanceM - b.distanceM).find((c) => areaKey(c.borough));
  return nearest ? { key: areaKey(nearest.borough)!, label: nearest.borough!.trim() } : null;
}

export function isFreshWeather(row: Pick<AreaWeather, 'fetched_at'>, now: Date): boolean {
  const t = Date.parse(row.fetched_at);
  if (!Number.isFinite(t)) return false;
  const age = now.getTime() - t;
  return age <= WEATHER_MAX_AGE_MS && age >= -CLOCK_SKEW_MS;
}

/** Wind matters most for tennis, so it gets its own plain line. */
export function windLine(windMph: number, gustMph: number | null): string {
  const gusts = gustMph != null && gustMph > windMph ? `, gusts ${gustMph}` : '';
  const head = `Wind ${windMph} mph${gusts}`;
  const peak = Math.max(windMph, gustMph ?? 0);
  if (windMph >= 20 || peak >= 30) return `${head}: hard going outdoors, indoor courts are the better bet`;
  if (windMph >= 12 || peak >= 20) return `${head}: expect a tough toss outdoors`;
  if (windMph >= 7) return `${head}: you will feel it on the toss`;
  return `${head}: calm enough for a clean toss`;
}

/** "Mostly Cloudy" (the forecast's title case) reads as "mostly cloudy" mid-sentence. */
function midSentence(text: string): string {
  const t = text.trim();
  return t ? t[0].toLowerCase() + t.slice(1).toLowerCase() : t;
}

export type WeatherBrief = { headline: string; wind: string | null; rain: string | null };

/** Null without a row, when the row is over 3 hours old, or when it holds nothing to say. */
export function weatherBrief(row: AreaWeather | null | undefined, label: string, now: Date): WeatherBrief | null {
  if (!row || !isFreshWeather(row, now)) return null;
  const forecast = midSentence(row.short_forecast ?? '');
  const temp = row.temp_f != null ? `${row.temp_f}°F` : null;
  const wind = row.wind_mph != null ? windLine(row.wind_mph, row.gust_mph) : null;
  if (!temp && !forecast && !wind) return null;
  return {
    headline: `${label}: ${[temp, forecast || null].filter(Boolean).join(', ') || 'today'}`,
    wind,
    rain: row.precip_pct != null && row.precip_pct >= 30 ? `${row.precip_pct}% chance of rain` : null,
  };
}

/** "4:31 pm" in the phone's time zone. */
export function formatClock(d: Date): string {
  return d
    .toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
    .replace(/[\s ]*([AP])M$/i, (_m, p: string) => ` ${p.toLowerCase()}m`);
}

/**
 * "Sunset 4:31 pm. 2 open courts above are indoor or lit", from the nearest court's
 * catalog location. Courts playable after dark are counted from the courts Home lists.
 */
export function sunsetBrief(at: LatLng | null, listed: readonly NearbyCourt[], now: Date): string | null {
  if (!at) return null;
  const sun = sunTimes(now, at);
  if (!sun) return null;
  // Before sunrise, "Sunset 4:29 pm" is today's but tells a player at midnight nothing.
  const beforeDawn = now.getTime() < sun.sunrise.getTime();
  const dark = beforeDawn || now.getTime() > sun.sunset.getTime();
  const head = beforeDawn
    ? `Dark until ${formatClock(sun.sunrise)}`
    : `${dark ? 'Dark since' : 'Sunset'} ${formatClock(sun.sunset)}`;
  const open = listed.filter((c) => openness(c) !== 'closed');
  const indoor = open.filter((c) => c.indoor === true).length;
  const lit = open.filter((c) => c.indoor !== true && c.lit === true).length;
  const n = indoor + lit;
  if (!n) return dark && open.length ? `${head}. No open court above lists lights` : head;
  const courts = n === 1 ? 'open court above' : 'open courts above';
  const what = !lit ? 'indoor' : !indoor ? (n === 1 ? 'has lights' : 'have lights') : 'indoor or lit';
  const verb = what.startsWith('ha') ? '' : n === 1 ? 'is ' : 'are ';
  return `${head}. ${n} ${courts} ${verb}${what}`;
}

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/**
 * Off-season only: "NYC Parks outdoor courts reopen in April. 20 indoor and bubble
 * venues within 6.2 mi are open", counted from the courts loaded, never hard-coded.
 */
export function seasonBrief(courts: readonly NearbyCourt[], within: string): string | null {
  const resting = courts.filter((c) => !c.inSeason && c.indoor !== true);
  if (!resting.length) return null;
  const head = resting.some((c) => c.sourceName === 'nyc_parks')
    ? `NYC Parks outdoor courts reopen in ${MONTHS[Math.floor(NYC_PARKS_SEASON.open / 100) - 1]}`
    : 'Some outdoor courts near you are out of season';
  const indoor = courts.filter((c) => c.indoor === true && openness(c) === 'open').length;
  const tail = indoor
    ? `${indoor} indoor and bubble ${indoor === 1 ? 'venue' : 'venues'} within ${within} ${indoor === 1 ? 'is' : 'are'} open`
    : `No indoor venue within ${within} is listed as open`;
  return `${head}. ${tail}`;
}
