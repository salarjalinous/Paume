/**
 * New York wall-clock helpers for planning a hit. Courts, their hours and the slots players
 * pick are all New York time, whatever time zone the phone is set to.
 */
export const NY_TZ = 'America/New_York';

export type NyParts = { y: number; m: number; d: number; h: number; min: number; dow: number };

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

let partsFormat: Intl.DateTimeFormat | null = null;
function fmt(): Intl.DateTimeFormat {
  partsFormat ??= new Intl.DateTimeFormat('en-US', {
    timeZone: NY_TZ,
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    weekday: 'short',
    hourCycle: 'h23',
  });
  return partsFormat;
}

/** The New York calendar date, time and weekday (0 is Sunday) of an instant. */
export function nyParts(at: Date): NyParts {
  const get = (parts: Intl.DateTimeFormatPart[], type: string) => parts.find((p) => p.type === type)?.value ?? '';
  const parts = fmt().formatToParts(at);
  return {
    y: Number(get(parts, 'year')),
    m: Number(get(parts, 'month')),
    d: Number(get(parts, 'day')),
    h: Number(get(parts, 'hour')) % 24,
    min: Number(get(parts, 'minute')),
    dow: WEEKDAYS.indexOf(get(parts, 'weekday')),
  };
}

/** Minutes New York is ahead of UTC at an instant (-300 in winter, -240 in summer). */
function nyOffsetMinutes(at: Date): number {
  const p = nyParts(at);
  const asUtc = Date.UTC(p.y, p.m - 1, p.d, p.h, p.min);
  return Math.round((asUtc - Math.floor(at.getTime() / 60_000) * 60_000) / 60_000);
}

/** The instant a New York wall-clock time names. */
export function nyToDate(y: number, m: number, d: number, h: number, min: number): Date {
  const wall = Date.UTC(y, m - 1, d, h, min);
  let t = wall - nyOffsetMinutes(new Date(wall)) * 60_000;
  // Near a clock change the first guess can sit on the other side of it; one more pass settles it.
  t = wall - nyOffsetMinutes(new Date(t)) * 60_000;
  return new Date(t);
}

/** "2026-12-19" for a New York date. */
export const dayKey = (y: number, m: number, d: number) =>
  `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
