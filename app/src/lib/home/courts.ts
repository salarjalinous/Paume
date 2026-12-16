import { MIN_SCORE_PLAYERS } from '@/components/court/score-figure';
import { courtStatusLine } from '@/lib/courts/describe';
import type { NearbyCourt } from '@/lib/courts/nearby';
import { MIN_METER_RATINGS, type CourtSummaryData } from '@/lib/courts/summary';
import { ACCESS_LABELS, isVisibleCourt, SURFACE_LABELS, type Court, type CourtAccess } from '@/lib/courts/types';
import { formatRecency } from '@/lib/time/recency';

/**
 * Courts near you on Home: the nearest open courts first, each with what a player needs
 * before going (how many courts, which surface, indoor or outdoor, who can play, today's
 * condition), players' opinions with their counts (Rule 2), and how busy it usually is
 * at this hour. Pure functions; the screen only renders them.
 */

/** How many courts Home lists. */
export const HOME_COURT_LIMIT = 4;

/**
 * open: in season and listed as open. unconfirmed: in season, opening not confirmed (most
 * open map data). closed: closed, or out of its outdoor season.
 */
export type Openness = 'open' | 'unconfirmed' | 'closed';

export function openness(c: Pick<Court, 'status' | 'inSeason'>): Openness {
  if (c.status === 'closed' || !c.inSeason) return 'closed';
  return c.status === 'open' ? 'open' : 'unconfirmed';
}

/**
 * Home's order: open courts anyone can use, then unconfirmed ones, then members clubs
 * (open, then unconfirmed), then closed courts. Members clubs come last among the courts you
 * can play: most players cannot get in, so they never push a public or pay-and-play court
 * off the list (blind testers, 2026-12-16).
 */
export function homeTier(c: Pick<Court, 'status' | 'inSeason' | 'access'>): number {
  const o = openness(c);
  if (o === 'closed') return 4;
  const members = c.access === 'members';
  return (members ? 2 : 0) + (o === 'open' ? 0 : 1);
}

export type HomeCourtList = {
  courts: NearbyCourt[];
  /**
   * Closed courts left out though they are nearer than the farthest open court listed, and
   * the distance within which they all sit.
   */
  closer: { closed: number; outOfSeason: number; withinM: number };
};

/** Open public and pay-and-play courts first, members clubs after, closed last; private, removed and rejected never. */
export function homeCourtList(courts: readonly NearbyCourt[], limit = HOME_COURT_LIMIT): HomeCourtList {
  const visible = courts.filter(isVisibleCourt);
  const sorted = [...visible].sort(
    (a, b) => homeTier(a) - homeTier(b) || a.distanceM - b.distanceM || a.id.localeCompare(b.id),
  );
  const shown = sorted.slice(0, limit);
  const open = shown.filter((c) => openness(c) !== 'closed');
  const reach = open.length ? Math.max(...open.map((c) => c.distanceM)) : -1;
  const ids = new Set(shown.map((c) => c.id));
  const skipped = visible.filter((c) => !ids.has(c.id) && openness(c) === 'closed' && c.distanceM < reach);
  return {
    courts: shown,
    closer: {
      closed: skipped.filter((c) => c.status === 'closed').length,
      outOfSeason: skipped.filter((c) => c.status !== 'closed').length,
      withinM: skipped.length ? Math.max(...skipped.map((c) => c.distanceM)) : 0,
    },
  };
}

/**
 * Why nearer courts are missing, with a real distance: "2 courts within 0.4 mi are closed
 * for the season, so they are not listed". `distance` formats meters (miles or km); without
 * one (location off) the line says "near here". Null when none were left out.
 */
export function closerCourtsLine(
  { closed, outOfSeason, withinM }: HomeCourtList['closer'],
  distance?: (m: number) => string,
): string | null {
  const n = closed + outOfSeason;
  if (!n) return null;
  const where = distance ? `within ${distance(withinM)}` : 'near here';
  const courts = n === 1 ? `1 court ${where} is` : `${n} courts ${where} are`;
  const why = !closed ? 'closed for the season' : !outOfSeason ? 'closed' : 'closed or out of season';
  return `${courts} ${why}, so ${n === 1 ? 'it is' : 'they are'} not listed`;
}

const SKIP_SURFACES = new Set(['unknown', 'other']);

/** The facts players ask first: "6 hard courts, indoor", "26 green clay and hard courts, outdoor". */
export function courtFactsLine(c: Pick<Court, 'courtCount' | 'surfaces' | 'indoor'>): string {
  const kind = c.surfaces
    .filter((s) => !SKIP_SURFACES.has(s))
    .map((s) => SURFACE_LABELS[s].toLowerCase())
    .join(' and ');
  const n = c.courtCount;
  const noun = n === 1 ? 'court' : 'courts';
  const head = n
    ? [String(n), kind || null, noun].filter(Boolean).join(' ')
    : kind
      ? `${kind[0].toUpperCase()}${kind.slice(1)} ${noun}`
      : 'Number of courts not listed';
  const where = c.indoor === true ? 'indoor' : c.indoor === false ? 'outdoor' : null;
  return [head, where].filter(Boolean).join(', ');
}

/** Who can play, in plain words. */
export const ACCESS_WORDS: Record<CourtAccess, string> = {
  public: 'Public and free',
  permit: 'Permit needed',
  pay_and_play: 'Pay and play',
  members: 'Members club',
  school: 'School courts',
  private: 'Private',
  unknown: 'Access not confirmed',
};

/**
 * Access, lights (outdoors), then today's condition from `courtStatusLine`: "Public and free,
 * lights", "Permit needed. Out of season, nets may be down".
 */
export function courtConditionLine(c: Pick<Court, 'status' | 'inSeason' | 'access' | 'indoor' | 'lit'>): string {
  const label = ACCESS_LABELS[c.access];
  const status = courtStatusLine(c);
  const condition = status === label ? null : status.startsWith(`${label}. `) ? status.slice(label.length + 2) : status;
  // Every indoor court is lit; lights are news only outdoors.
  const lights = openness(c) !== 'closed' && c.lit === true && c.indoor !== true ? 'lights' : null;
  return [[ACCESS_WORDS[c.access], lights].filter(Boolean).join(', '), condition].filter(Boolean).join('. ');
}

/**
 * Players' opinions, each with its count (Rule 2): the score from 10 players up, the
 * surface meter from 3 ratings up, then the latest rating. Null when neither has enough.
 */
export function homeRatingLine(s: CourtSummaryData, now: Date = new Date()): string | null {
  const parts: string[] = [];
  if (s.score != null && s.scorePlayers >= MIN_SCORE_PLAYERS) {
    parts.push(`Players' score ${s.score.toFixed(1)} from ${s.scorePlayers} players`);
  }
  const surface = s.meters.find((m) => m.id === 'surface' && m.n >= MIN_METER_RATINGS);
  if (surface) {
    parts.push(`${parts.length ? 'surface' : 'Surface'} ${surface.mean.toFixed(1)} of 5 from ${surface.n} players`);
  }
  if (!parts.length) return null;
  const recency = s.lastRatedAt ? formatRecency(s.lastRatedAt, now) : '';
  return recency ? `${parts.join(', ')}. Latest rating ${recency}` : parts.join(', ');
}

/** What `court_busyness` returns (supabase/migrations/20261217100000_busyness.sql). */
export type CourtBusyness = {
  live_supported?: boolean;
  live?: {
    free: number | null;
    total: number | null;
    level: 'all_free' | 'some_free' | 'none_free' | null;
    waiting: boolean;
    reports: number;
    latest_min: number;
  } | null;
  typical?: { dow: number; hour: number; share: number }[] | null;
  typical_checkins?: number | null;
  typical_players?: number | null;
  typical_weeks?: number | null;
  in_season?: boolean;
};

/** Members clubs and schools have no busyness, and closed courts none worth asking for. */
export function wantsBusyness(c: Pick<Court, 'access' | 'status' | 'inSeason'>): boolean {
  return openness(c) === 'open' && ['public', 'permit', 'pay_and_play'].includes(c.access);
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** New York weekday (0 is Sunday) and hour, the cells typical busyness is kept in. */
export function newYorkDowHour(now: Date): { dow: number; hour: number } {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/New_York',
      weekday: 'short',
      hour: 'numeric',
      hourCycle: 'h23',
    }).formatToParts(now);
    const dow = WEEKDAYS.indexOf(parts.find((p) => p.type === 'weekday')?.value ?? '');
    const hour = Number(parts.find((p) => p.type === 'hour')?.value);
    if (dow >= 0 && Number.isFinite(hour)) return { dow, hour: hour % 24 };
  } catch {
    // Fall through to the phone's own clock.
  }
  return { dow: now.getDay(), hour: now.getHours() };
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * Live reports when there are any (signed in, walk-on courts, under 45 minutes), else how
 * busy this hour usually is. Always says how many reports or check-ins and over what time
 * (docs/specs/busyness.md rule 7). Null when there is nothing to say.
 */
export function busyNowLine(b: CourtBusyness | null | undefined, now: Date = new Date()): string | null {
  if (!b) return null;
  const live = b.live;
  if (live && live.reports > 0) {
    const ago = live.latest_min <= 0 ? 'just now' : `${live.latest_min} min ago`;
    const what =
      live.free != null && live.total != null
        ? live.free <= 0
          ? `all ${live.total} courts are taken`
          : `about ${live.free} of ${live.total} courts free`
        : live.level === 'all_free'
          ? 'all courts are free'
          : live.level === 'none_free'
            ? 'no courts are free'
            : 'some courts are free';
    const waiting = live.waiting ? ' and people are waiting' : '';
    return `Players say ${what}${waiting} (${plural(live.reports, 'report', 'reports')}, latest ${ago})`;
  }
  const { dow, hour } = newYorkDowHour(now);
  const cell = b.typical?.find((t) => t.dow === dow && t.hour === hour);
  if (!cell || !b.typical_checkins || !b.typical_players) return null;
  const level =
    cell.share >= 0.75
      ? 'Around now is usually one of its busiest hours'
      : cell.share >= 0.4
        ? 'Usually moderately busy around now'
        : 'Usually quieter than its busiest hours around now';
  const weeks = b.typical_weeks ?? 8;
  return `${level} (${plural(b.typical_checkins, 'check-in', 'check-ins')} by ${plural(
    b.typical_players,
    'player',
    'players',
  )}, last ${plural(weeks, 'week', 'weeks')})`;
}
