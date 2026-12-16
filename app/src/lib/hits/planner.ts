import { inSeason } from '@/lib/courts/season';

import { dayKey, NY_TZ, nyParts, nyToDate } from './time';

/**
 * Plan a hit (docs/specs/hits.md section 6): the days and start times the planner offers,
 * warnings for closed or out-of-season days, and the words that go in the share sheet.
 * Pure functions, so the planner screen stays thin and every rule here is tested.
 */

/** How far ahead a hit can be planned. The server allows 15 days, so a slot never goes stale mid-flow. */
export const PLAN_DAYS = 14;
/** Slots are on the hour and half hour. */
export const SLOT_MIN = 30;
export const DURATIONS = [60, 90, 120] as const;
export const SPOTS = [1, 2, 3] as const;
/** When a court's hours are unknown, offer daytime and evening play. */
export const DEFAULT_OPEN = 7 * 60;
export const DEFAULT_CLOSE = 22 * 60;
/** A slot starting this soon is no longer offered. */
export const LEAD_MIN = 15;

/**
 * NTRP-style bands (tennis-pro, spec section 8). Null means any level. Labels say the level
 * is the host's own guess on the NTRP scale, never a USTA rating (counsel review 2026-12-16).
 */
export const LEVELS = [
  { id: 'newer', label: 'Newer player' },
  { id: '3.0', label: '3.0 (self-rated, NTRP scale)' },
  { id: '3.5', label: '3.5 (self-rated, NTRP scale)' },
  { id: '4.0', label: '4.0 (self-rated, NTRP scale)' },
  { id: '4.5', label: '4.5 (self-rated, NTRP scale)' },
  { id: '5.0+', label: '5.0+ (self-rated, NTRP scale)' },
] as const;

/** Said once under the level picker. */
export const LEVEL_NOTE = 'Not a USTA rating.';

/**
 * Said wherever a hit link is shared or opened (counsel review 2026-12-16): the link is
 * open to anyone who has it, so send it only to people you know.
 */
export const HIT_SAFETY_LINE =
  'Anyone with this link sees when and where you will play. Send it only to people you know. Meet at the court, and report anyone who makes you feel unsafe.';
export type HitLevel = (typeof LEVELS)[number]['id'];

export function levelLabel(level: string | null | undefined): string | null {
  return LEVELS.find((l) => l.id === level)?.label ?? null;
}

export const NOTE_MAX = 140;
export const HIT_LINK_BASE = 'https://playpaume.com/h/';

/** Same alphabet and length the database uses (no 0, O, 1, l or I). */
const CODE = /^[a-km-np-zA-HJ-NP-Z2-9]{12}$/;
export const isHitCode = (s: string | null | undefined): s is string => !!s && CODE.test(s);
export const hitLink = (code: string) => `${HIT_LINK_BASE}${code}`;

/** Weekly opening hours, New York time, as `courts.hours` stores them. */
export type CourtHours = Partial<Record<'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun', [string, string][]>>;
const HOURS_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;

export type PlanDay = { key: string; y: number; m: number; d: number; dow: number; label: string };
export type Slot = { startsAt: Date; minutes: number; label: string };

const SHORT_DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Today and the next 13 days, New York dates: "Today", "Tomorrow", then "Sat Dec 19". */
export function planDays(now: Date, n: number = PLAN_DAYS): PlanDay[] {
  const today = nyParts(now);
  const out: PlanDay[] = [];
  for (let i = 0; i < n; i++) {
    // Noon UTC on a calendar date never crosses a day boundary.
    const t = new Date(Date.UTC(today.y, today.m - 1, today.d + i, 12));
    const y = t.getUTCFullYear();
    const m = t.getUTCMonth() + 1;
    const d = t.getUTCDate();
    const dow = t.getUTCDay();
    const label = i === 0 ? 'Today' : i === 1 ? 'Tomorrow' : `${SHORT_DAYS[dow]} ${SHORT_MONTHS[m - 1]} ${d}`;
    out.push({ key: dayKey(y, m, d), y, m, d, dow, label });
  }
  return out;
}

function hhmm(s: string): number | null {
  if (s === '24:00') return 1440;
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(s);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

/** Open intervals in minutes for a day: the court's hours when known, else the default day. */
export function openIntervals(day: Pick<PlanDay, 'dow'>, hours: CourtHours | null | undefined): [number, number][] {
  if (!hours) return [[DEFAULT_OPEN, DEFAULT_CLOSE]];
  const list = hours[HOURS_KEYS[day.dow]] ?? [];
  return list
    .map(([o, c]) => [hhmm(o), hhmm(c)] as const)
    .filter((iv): iv is readonly [number, number] => iv[0] != null && iv[1] != null && iv[0] < iv[1])
    .map(([o, c]) => [o, c]);
}

/** "9:00 am", "12:30 pm". */
export function minutesLabel(minutes: number): string {
  const h24 = Math.floor(minutes / 60) % 24;
  const mm = String(minutes % 60).padStart(2, '0');
  const ampm = h24 < 12 ? 'am' : 'pm';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${mm} ${ampm}`;
}

/**
 * Start times for a day in 30 minute steps, inside the open hours, leaving room for the
 * shortest hit (60 minutes) before closing, and not in the next 15 minutes.
 */
export function slotsForDay(day: PlanDay, hours: CourtHours | null | undefined, now: Date): Slot[] {
  const out: Slot[] = [];
  const earliest = now.getTime() + LEAD_MIN * 60_000;
  for (const [open, close] of openIntervals(day, hours)) {
    const first = Math.ceil(open / SLOT_MIN) * SLOT_MIN;
    for (let mins = first; mins + DURATIONS[0] <= close; mins += SLOT_MIN) {
      if (mins >= 1440) break;
      const startsAt = nyToDate(day.y, day.m, day.d, Math.floor(mins / 60), mins % 60);
      if (startsAt.getTime() < earliest) continue;
      out.push({ startsAt, minutes: mins, label: minutesLabel(mins) });
    }
  }
  return out;
}

export type PlanCourtFacts = {
  status: string;
  seasonOpenMd: number | null;
  seasonCloseMd: number | null;
  hours: CourtHours | null;
};

/**
 * A warning for the day picked, or null. Planning is never blocked: a closed Parks site may
 * have a bubble, and listed hours can be wrong. The server still refuses private courts.
 */
export function dayWarning(court: PlanCourtFacts, day: PlanDay): string | null {
  if (court.status === 'closed') return 'This court is listed as closed. Check before you invite anyone.';
  // Local noon on that calendar date: inSeason reads only its month and day.
  const date = new Date(day.y, day.m - 1, day.d, 12);
  if (!inSeason(court.seasonOpenMd, court.seasonCloseMd, date)) {
    const reopen = court.seasonOpenMd != null ? reopensLabel(court.seasonOpenMd) : null;
    return `Out of season that day${reopen ? ` (reopens ${reopen})` : ''}. Pick an indoor court or another day.`;
  }
  if (court.hours && openIntervals(day, court.hours).length === 0) {
    return 'The venue lists no hours that day. Check before you invite anyone.';
  }
  return null;
}

/** A warning when the hit would run past the last listed closing time, or null. */
export function durationWarning(
  court: Pick<PlanCourtFacts, 'hours'>,
  day: PlanDay,
  startMinutes: number,
  durationMin: number,
): string | null {
  if (!court.hours) return null;
  const end = startMinutes + durationMin;
  const iv = openIntervals(day, court.hours).find(([o, c]) => startMinutes >= o && startMinutes < c);
  if (iv && end > iv[1]) return `The venue closes at ${minutesLabel(iv[1])}.`;
  return null;
}

function reopensLabel(md: number): string {
  return `${SHORT_MONTHS[Math.floor(md / 100) - 1]} ${md % 100}`;
}

/** "Sat, Dec 19, 9:00 to 10:30 am" (New York time). Same am/pm once when both ends share it. */
export function timeRangeLabel(startsAt: Date, durationMin: number): string {
  const s = nyParts(startsAt);
  const e = nyParts(new Date(startsAt.getTime() + durationMin * 60_000));
  const day = `${SHORT_DAYS[s.dow]}, ${SHORT_MONTHS[s.m - 1]} ${s.d}`;
  const start = minutesLabel(s.h * 60 + s.min);
  const end = minutesLabel(e.h * 60 + e.min);
  const sameHalf = start.slice(-2) === end.slice(-2);
  return `${day}, ${sameHalf ? start.slice(0, -3) : start} to ${end}`;
}

export type ShareableHit = {
  code: string;
  courtName: string;
  venueName?: string | null;
  startsAt: Date;
  durationMin: number;
};

/** The place a hit names: the venue when there is one (players know "McCarren", not the row). */
export const hitPlace = (h: Pick<ShareableHit, 'courtName' | 'venueName'>) => h.venueName ?? h.courtName;

/** What the share sheet sends. The link is the only way in; it carries no location. */
export function shareMessage(h: ShareableHit): string {
  return `Hit at ${hitPlace(h)}, ${timeRangeLabel(h.startsAt, h.durationMin)}. Are you in? ${hitLink(h.code)}`;
}

/** "1 spot left", "2 spots left", "Full". */
export function spotsLine(left: number): string {
  if (left <= 0) return 'Full';
  return `${left} ${left === 1 ? 'spot' : 'spots'} left`;
}

/** "Played with nadia", "Played with nadia and sam", "Played with nadia, sam and lee". */
export function playedWithLine(usernames: readonly string[]): string | null {
  if (!usernames.length) return null;
  if (usernames.length === 1) return `Played with ${usernames[0]}`;
  return `Played with ${usernames.slice(0, -1).join(', ')} and ${usernames[usernames.length - 1]}`;
}

/** Formats an ISO timestamp in New York for the date line under a hit: "Sat, Dec 19". */
export function nyDayLabel(at: Date): string {
  return at.toLocaleDateString('en-US', { timeZone: NY_TZ, weekday: 'short', month: 'short', day: 'numeric' });
}
