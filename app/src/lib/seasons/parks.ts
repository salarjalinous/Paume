/**
 * NYC Parks outdoor tennis season by NYC Parks' own rule (docs/specs/seasons-permits.md): a
 * permit is needed "from the first Saturday in April to the Sunday before Thanksgiving"
 * (https://www.nycgovparks.org/permits/tennis-permits, checked 2026-12-16). Season permits are
 * good until the end of that season. Pure date math in New York calendar days; no clock or
 * zone of the phone leaks in.
 *
 * The court catalog stores the narrower April 7 to November 18 window (inside the season every
 * year, seed/src/nycparks/map.ts) so points never land on a closed day; this file is for the
 * calendar and the permit wallet, which name the real dates.
 */

export type Ymd = { y: number; m: number; d: number };

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** Weekday of a calendar date, 0 is Sunday. */
export function weekday({ y, m, d }: Ymd): number {
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export function addDays({ y, m, d }: Ymd, days: number): Ymd {
  const t = new Date(Date.UTC(y, m - 1, d + days));
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() };
}

export function compareYmd(a: Ymd, b: Ymd): number {
  return a.y - b.y || a.m - b.m || a.d - b.d;
}

/** Whole days from `a` to `b` (negative when `b` is earlier). */
export function daysBetween(a: Ymd, b: Ymd): number {
  return Math.round((Date.UTC(b.y, b.m - 1, b.d) - Date.UTC(a.y, a.m - 1, a.d)) / 86_400_000);
}

export function firstSaturdayOfApril(y: number): Ymd {
  const first = { y, m: 4, d: 1 };
  return addDays(first, (6 - weekday(first) + 7) % 7);
}

/** Thanksgiving is the fourth Thursday of November; the season ends the Sunday before it. */
export function sundayBeforeThanksgiving(y: number): Ymd {
  const first = { y, m: 11, d: 1 };
  const thanksgiving = addDays(first, ((4 - weekday(first) + 7) % 7) + 21);
  return addDays(thanksgiving, -4);
}

export function parksSeason(y: number): { start: Ymd; end: Ymd } {
  return { start: firstSaturdayOfApril(y), end: sundayBeforeThanksgiving(y) };
}

/** Today's date in New York, whatever the phone's zone. */
export function newYorkToday(now: Date): Ymd {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/New_York',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
    }).formatToParts(now);
    const y = Number(parts.find((p) => p.type === 'year')?.value);
    const m = Number(parts.find((p) => p.type === 'month')?.value);
    const d = Number(parts.find((p) => p.type === 'day')?.value);
    if (y && m && d) return { y, m, d };
  } catch {
    // Fall through to the phone's own calendar.
  }
  return { y: now.getFullYear(), m: now.getMonth() + 1, d: now.getDate() };
}

/** The season under way, or the next one once this year's has ended. */
export function currentOrNextSeason(now: Date): { start: Ymd; end: Ymd; open: boolean } {
  const today = newYorkToday(now);
  let s = parksSeason(today.y);
  if (compareYmd(today, s.end) > 0) s = parksSeason(today.y + 1);
  return { ...s, open: compareYmd(today, s.start) >= 0 && compareYmd(today, s.end) <= 0 };
}

/** "Apr 3, 2027", or "Sat, Apr 3, 2027" with the weekday. */
export function ymdLabel(x: Ymd, opts: { weekday?: boolean; year?: boolean } = {}): string {
  const { weekday: wd = false, year = true } = opts;
  const base = `${MONTHS[x.m - 1]} ${x.d}${year ? `, ${x.y}` : ''}`;
  return wd ? `${DAYS[weekday(x)]}, ${base}` : base;
}

export function toIso(x: Ymd): string {
  return `${x.y}-${String(x.m).padStart(2, '0')}-${String(x.d).padStart(2, '0')}`;
}

export function fromIso(s: string | null | undefined): Ymd | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s ?? '');
  if (!m) return null;
  const x = { y: Number(m[1]), m: Number(m[2]), d: Number(m[3]) };
  const back = addDays(x, 0);
  return compareYmd(back, x) === 0 ? x : null;
}

/** One line about the outdoor season for the calendar. */
export function parksSeasonLine(now: Date): string {
  const s = currentOrNextSeason(now);
  const range = `${ymdLabel(s.start, { year: false })} to ${ymdLabel(s.end)}`;
  if (s.open) return `In season now: ${range}. Every player needs a permit.`;
  return `Closed for the winter. The ${s.start.y} season runs ${range}.`;
}
