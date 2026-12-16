// Weekly opening hours (courts.hours, docs/specs/checkin.md section 5).
//
// New York local time: {"mon": [["07:00", "23:00"]], "sat": [["08:00", "12:00"], ["13:00", "24:00"]]}.
// Keys mon to sun; a missing day or [] is closed that day; at most 4 intervals a day, "HH:MM"
// from 00:00 to 24:00, open before close. A venue open past midnight lists the rest on the
// next day. null means unknown (no hours check); {} is refused.
//
// A check-in outside the hours earns no points and cannot rate, so wrong hours punish real
// players. The rule for the catalog: hours come only from the venue's own page or NYC Parks,
// with the page and the date read; when the source is not clear, hours stay null.
//
// hoursErrors mirrors public.court_hours_valid (supabase/migrations/20261224200000_score_integrity.sql)
// so a bad entry fails in the seed's tests, not at the database's check constraint.

export const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
export type Day = (typeof DAYS)[number];
export type CourtHours = Partial<Record<Day, [string, string][]>>;

export const MAX_INTERVALS_PER_DAY = 4;

/** "HH:MM" to minutes after midnight, 00:00 to 24:00; null for anything else (mirrors public.hhmm_minutes). */
export function hhmmMinutes(p: unknown): number | null {
  if (typeof p !== 'string') return null;
  if (p === '24:00') return 1440;
  const m = /^([01][0-9]|2[0-3]):([0-5][0-9])$/.exec(p);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

/** Every problem with a weekly hours value, as readable strings. Empty when valid; null is valid (unknown). */
export function hoursErrors(h: unknown): string[] {
  if (h === null) return [];
  if (typeof h !== 'object' || Array.isArray(h)) return ['hours must be an object or null'];
  const entries = Object.entries(h as Record<string, unknown>);
  if (entries.length === 0) return ['hours must not be {} (use null for unknown)'];
  const e: string[] = [];
  for (const [day, intervals] of entries) {
    if (!(DAYS as readonly string[]).includes(day)) {
      e.push(`hours: unknown day '${day}' (use ${DAYS.join(', ')})`);
      continue;
    }
    if (!Array.isArray(intervals)) {
      e.push(`hours.${day} must be a list of [open, close] pairs`);
      continue;
    }
    if (intervals.length > MAX_INTERVALS_PER_DAY) e.push(`hours.${day} has more than ${MAX_INTERVALS_PER_DAY} intervals`);
    intervals.forEach((iv: unknown, i) => {
      if (!Array.isArray(iv) || iv.length !== 2) {
        e.push(`hours.${day}[${i}] must be [open, close]`);
        return;
      }
      const o = hhmmMinutes(iv[0]);
      const c = hhmmMinutes(iv[1]);
      if (o === null || c === null) e.push(`hours.${day}[${i}] times must be HH:MM from 00:00 to 24:00`);
      else if (o >= c) e.push(`hours.${day}[${i}] must open before it closes`);
    });
  }
  return e;
}

/** The same hours every day of the week. */
export function everyDay(open: string, close: string): CourtHours {
  return Object.fromEntries(DAYS.map((d) => [d, [[open, close]]])) as CourtHours;
}

/**
 * NYC Parks outdoor courts: the posted rule (https://www.nycgovparks.org/facilities/tennis,
 * read 2026-12-16) is "Most courts are open from 8:00 a.m. to dusk", Central Park from
 * 7:00 a.m. Dusk is not a fixed time, and the two Parks pages for Randall's Island give
 * different opening times (6:30 and 7:00 a.m.), so Parks rows load with hours null. Lit
 * courts get no separate rule on those pages.
 */
export const NYC_PARKS_HOURS: CourtHours | null = null;
export const NYC_PARKS_HOURS_SOURCE_URL = 'https://www.nycgovparks.org/facilities/tennis';
export const NYC_PARKS_HOURS_CHECKED_ON = '2026-12-16';
