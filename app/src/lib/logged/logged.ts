import type { MyCheckin } from "@/lib/checkin/mine";
import type { CourtAccess, CourtSurface } from "@/lib/courts/types";

/**
 * Logged sessions (docs/specs/logged-sessions.md): courts a player says they played before
 * Paume, or without checking in. The player's own word, with no geofence, so a logged session
 * earns nothing: no points, no ratings, no ranking, no streak, no NYC goals, no busyness. It
 * only fills the record in Stadium, clearly marked "Logged, not checked in". Private to the
 * player (own-row RLS), never shown to friends, never in analytics with the court. Pure
 * functions.
 */

/** Access types a player can log, the same list as the database policy. Members clubs are fine: the row is private. */
export const LOGGABLE_ACCESS: readonly CourtAccess[] = [
  "public",
  "permit",
  "pay_and_play",
  "members",
];

export function canLog(access: CourtAccess | null | undefined): boolean {
  return !!access && LOGGABLE_ACCESS.includes(access);
}

/** Longest note, the same as the database check. */
export const LOGGED_NOTE_MAX = 140;
/** Earliest year a session can be logged for, the same as the database check. */
export const FIRST_YEAR = 1990;

/** What the record says about a court that was logged and not checked in. */
export const LOGGED_CAPTION = "Logged, not checked in";

export type LoggedSession = {
  id: string;
  courtId: string;
  courtName: string;
  /** The court's venue now (a Parks site and its bubble), when it has one. */
  venueId: string | null;
  venueName: string | null;
  surfaces: CourtSurface[];
  borough: string | null;
  /** First day of the month played (YYYY-MM-01), or null for "a while ago". */
  playedOn: string | null;
  note: string | null;
  createdAt: string;
};

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

export const monthName = (month: number): string =>
  MONTH_NAMES[month - 1] ?? "";

/** "March 2024", or "A while ago" when no month was given. */
export function loggedWhen(playedOn: string | null): string {
  const m = playedOn ? /^(\d{4})-(\d{2})/.exec(playedOn) : null;
  if (!m) return "A while ago";
  return `${monthName(Number(m[2]))} ${m[1]}`;
}

/** The current year and month in New York, where the database checks "not in the future". */
export function nowMonth(now: Date): { year: number; month: number } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "numeric",
  })
    .formatToParts(now)
    .reduce<Record<string, string>>(
      (acc, p) => ((acc[p.type] = p.value), acc),
      {},
    );
  return { year: Number(parts.year), month: Number(parts.month) };
}

/** The `played_on` value for a month: its first day. Null for "a while ago". */
export function monthValue(
  pick: { year: number; month: number } | null,
): string | null {
  if (!pick) return null;
  return `${pick.year}-${String(pick.month).padStart(2, "0")}-01`;
}

/** Moves a month by `delta`, kept between January 1990 and this month. */
export function stepMonth(
  pick: { year: number; month: number },
  delta: number,
  now: Date,
): { year: number; month: number } {
  const idx = pick.year * 12 + (pick.month - 1) + delta;
  const max = nowMonth(now);
  const clamped = Math.min(
    Math.max(idx, FIRST_YEAR * 12),
    max.year * 12 + (max.month - 1),
  );
  return { year: Math.floor(clamped / 12), month: (clamped % 12) + 1 };
}

/** Trimmed, at most LOGGED_NOTE_MAX characters, null when empty. */
export function cleanLoggedNote(
  note: string | null | undefined,
): string | null {
  const t = (note ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, LOGGED_NOTE_MAX)
    .trim();
  return t ? t : null;
}

/** One place per venue: a Parks site and its bubble are one place played. */
const placeKey = (courtId: string, venueId: string | null | undefined) =>
  venueId ? `venue:${venueId}` : courtId;

/** One logged place in Stadium: its newest known month and how many sessions were logged there. */
export type LoggedPlace = {
  key: string;
  courtId: string;
  courtName: string;
  surfaces: CourtSurface[];
  borough: string | null;
  playedOn: string | null;
  note: string | null;
  sessions: number;
  /** Every logged row behind this place, so removing it removes them all. */
  ids: string[];
};

/**
 * The logged places still to show: one per venue, and none where the player has a verified
 * check-in at that court or any row of its venue. A check-in, before or after, is the
 * stronger record, so the place counts once, as checked in. The logged rows stay in the
 * database until the player removes them. Newest month first, "a while ago" last.
 */
export function loggedPlaces(
  logged: readonly LoggedSession[],
  checkins: readonly MyCheckin[],
): LoggedPlace[] {
  const checkedIn = new Set<string>();
  for (const c of checkins) {
    if (c.status !== "verified" || !c.courtId) continue;
    checkedIn.add(c.courtId);
    if (c.venueId) checkedIn.add(`venue:${c.venueId}`);
  }
  const places = new Map<string, LoggedPlace>();
  for (const s of logged) {
    if (
      checkedIn.has(s.courtId) ||
      (s.venueId && checkedIn.has(`venue:${s.venueId}`))
    )
      continue;
    const key = placeKey(s.courtId, s.venueId);
    const p = places.get(key) ?? {
      key,
      courtId: s.courtId,
      courtName: s.venueId && s.venueName ? s.venueName : s.courtName,
      surfaces: [],
      borough: s.borough,
      playedOn: null,
      note: null,
      sessions: 0,
      ids: [],
    };
    p.sessions++;
    p.ids.push(s.id);
    for (const x of s.surfaces) if (!p.surfaces.includes(x)) p.surfaces.push(x);
    if (s.playedOn && (!p.playedOn || s.playedOn > p.playedOn))
      p.playedOn = s.playedOn;
    p.note = p.note ?? s.note;
    places.set(key, p);
  }
  return [...places.values()].sort((a, b) => {
    if (a.playedOn !== b.playedOn) {
      if (!a.playedOn) return 1;
      if (!b.playedOn) return -1;
      return a.playedOn < b.playedOn ? 1 : -1;
    }
    return a.courtName.localeCompare(b.courtName);
  });
}

/** Whether this court (or a row of its venue) is already logged. */
export function isLogged(
  logged: readonly LoggedSession[],
  courtId: string,
  venueId: string | null = null,
): boolean {
  return logged.some(
    (s) => s.courtId === courtId || (venueId !== null && s.venueId === venueId),
  );
}

/** "12 checked in, 5 logged". */
export function courtsPlayedLine(checkedIn: number, logged: number): string {
  return `${checkedIn} checked in, ${logged} logged`;
}
