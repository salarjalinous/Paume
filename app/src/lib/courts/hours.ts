import { nyParts } from '@/lib/hits/time';

/**
 * Weekly opening hours, New York time, as `courts.hours` stores them (docs/specs/checkin.md
 * section 5): `{ "mon": [["06:00", "24:00"]], ... }`. A missing day or `[]` is closed that
 * day; a venue open past midnight lists the rest on the next day. Null means unknown.
 */
export type CourtHours = Partial<Record<HoursDay, [string, string][]>>;
export type HoursDay = 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun';

/** Indexed by JavaScript weekday, 0 is Sunday. */
const DAY_KEYS: readonly HoursDay[] = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

/** "HH:MM" to minutes after midnight, 00:00 to 24:00; null for anything else. */
export function hhmmMinutes(s: unknown): number | null {
  if (typeof s !== 'string') return null;
  if (s === '24:00') return 1440;
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(s);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

/** Valid [open, close] minute pairs for a day, in order; bad entries are dropped. */
function dayIntervals(hours: CourtHours, day: HoursDay): [number, number][] {
  const list = Array.isArray(hours[day]) ? hours[day]! : [];
  const out: [number, number][] = [];
  for (const iv of list) {
    if (!Array.isArray(iv)) continue;
    const o = hhmmMinutes(iv[0]);
    const c = hhmmMinutes(iv[1]);
    if (o !== null && c !== null && o < c) out.push([o, c]);
  }
  return out.sort((a, b) => a[0] - b[0]);
}

/**
 * Today's opening intervals on the New York calendar, in minutes. A late night carried
 * onto the next day ("24:00" today, "00:00" tomorrow) reads as one interval past 1440, so
 * it shows as "to 1 AM"; that tail is not repeated as its own interval on the next day.
 */
export function todayIntervals(hours: CourtHours, now: Date): [number, number][] {
  const dow = nyParts(now).dow;
  const today = DAY_KEYS[dow];
  const yesterday = DAY_KEYS[(dow + 6) % 7];
  const tomorrow = DAY_KEYS[(dow + 1) % 7];
  let list = dayIntervals(hours, today);
  const ranLate = dayIntervals(hours, yesterday).some(([, c]) => c === 1440);
  if (ranLate && list[0]?.[0] === 0 && list.length > 1) list = list.slice(1);
  const next = dayIntervals(hours, tomorrow)[0];
  const last = list[list.length - 1];
  if (last && last[1] === 1440 && next && next[0] === 0 && next[1] < 1440) {
    list = [...list.slice(0, -1), [last[0], 1440 + next[1]]];
  }
  return list;
}

/** 360 is "6 AM", 1350 "10:30 PM", 720 "noon", 0 and 1440 "midnight", 1500 "1 AM". */
export function clockLabel(minutes: number): string {
  const m = ((minutes % 1440) + 1440) % 1440;
  if (m === 0) return 'midnight';
  if (m === 720) return 'noon';
  const h = Math.floor(m / 60);
  const min = m % 60;
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}${min ? `:${String(min).padStart(2, '0')}` : ''} ${h < 12 ? 'AM' : 'PM'}`;
}

/**
 * The open line from the venue's posted hours: "Open today 6 AM to midnight", "Open today
 * 7 AM to noon and 1 PM to 11 PM", "Closed today". Null when the hours are unknown, so the
 * caller falls back to what the catalog knows (status and season).
 */
export function hoursTodayLine(hours: CourtHours | null | undefined, now: Date = new Date()): string | null {
  if (!hours || typeof hours !== 'object') return null;
  const list = todayIntervals(hours, now);
  if (list.length === 0) return 'Closed today';
  return `Open today ${list.map(([o, c]) => `${clockLabel(o)} to ${clockLabel(c)}`).join(' and ')}`;
}
