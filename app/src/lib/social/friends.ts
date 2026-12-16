import { rpc } from '@/lib/social/api';

/**
 * Friends on courts (docs/specs/social-safety.md, "Friends on courts"). The server decides
 * everything that matters for privacy: friends only, released at New York midnight two
 * days after the day played (and at least 24 hours after), court and day only, never
 * members clubs, schools, muted courts or hidden check-ins. Rankings reach the app only as
 * a count of friends, from 3 up. The app parses defensively and never adds detail.
 */

/** How many friend names the court page shows before "and N more". */
export const COURT_FRIENDS_SHOWN = 5;
/** Friends who must rank a court in their top 10 before the count shows (server enforces too). */
export const FRIENDS_RANK_MIN = 3;
/** Feed page size; the server caps the feed at the last 30 days. */
export const FEED_PAGE = 20;

export type CourtFriend = { username: string; lastPlayedOn: string; days: number };
export type CourtFriends = { played: CourtFriend[]; more: number; rankedTop10: number | null };
export const EMPTY_COURT_FRIENDS: CourtFriends = { played: [], more: 0, rankedTop10: null };

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Reads the court_friends answer; anything unexpected becomes nothing shown. */
export function parseCourtFriends(raw: unknown): CourtFriends {
  if (!raw || typeof raw !== 'object') return EMPTY_COURT_FRIENDS;
  const r = raw as { played?: unknown; more?: unknown; ranked_top10?: unknown };
  const played = (Array.isArray(r.played) ? r.played : [])
    .map((p) => p as { username?: unknown; last_played_on?: unknown; days?: unknown })
    .filter(
      (p) =>
        typeof p.username === 'string' &&
        typeof p.last_played_on === 'string' &&
        ISO_DAY.test(p.last_played_on) &&
        typeof p.days === 'number',
    )
    .slice(0, COURT_FRIENDS_SHOWN)
    .map((p) => ({ username: p.username as string, lastPlayedOn: p.last_played_on as string, days: p.days as number }));
  const more = typeof r.more === 'number' && r.more > 0 ? Math.floor(r.more) : 0;
  const ranked =
    typeof r.ranked_top10 === 'number' && r.ranked_top10 >= FRIENDS_RANK_MIN ? Math.floor(r.ranked_top10) : null;
  return { played, more, rankedTop10: ranked };
}

export async function loadCourtFriends(courtId: string): Promise<CourtFriends> {
  return parseCourtFriends(await rpc<unknown>('court_friends', { p_court_id: courtId }));
}

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "Dec 12" from "2026-12-12". A calendar day, never a time. */
export function shortDay(iso: string): string {
  const [, m, d] = iso.split('-').map(Number);
  return `${SHORT_MONTHS[m - 1]} ${d}`;
}

/** "Dec 12" or "Dec 12, 3 days here". */
export function courtFriendLine(f: CourtFriend): string {
  return f.days > 1 ? `${shortDay(f.lastPlayedOn)}, ${f.days} days here` : shortDay(f.lastPlayedOn);
}

export function moreFriendsLine(more: number): string | null {
  return more > 0 ? `and ${more} more` : null;
}

/** Aggregate only: never names, lists or positions. */
export function friendsRankLine(n: number | null): string | null {
  return n !== null && n >= FRIENDS_RANK_MIN ? `${n} friends have it in their top 10` : null;
}

// Feed --------------------------------------------------------------------------

export type FeedPlace = { courtId: string; name: string };
export type FeedDay = { username: string; playedOn: string; places: FeedPlace[]; checkinIds: string[] };
export type FeedCursor = { beforeDay: string; afterUsername: string };

type FeedRow = { username?: unknown; played_on?: unknown; places?: unknown; checkin_ids?: unknown };

export function parseFeed(rows: unknown): FeedDay[] {
  if (!Array.isArray(rows)) return [];
  return (rows as FeedRow[]).flatMap((r) => {
    if (typeof r.username !== 'string' || typeof r.played_on !== 'string' || !ISO_DAY.test(r.played_on)) return [];
    const places = (Array.isArray(r.places) ? r.places : [])
      .map((p) => p as { court_id?: unknown; name?: unknown })
      .filter((p) => typeof p.court_id === 'string' && typeof p.name === 'string')
      .map((p) => ({ courtId: p.court_id as string, name: p.name as string }));
    if (!places.length) return [];
    const ids = Array.isArray(r.checkin_ids) ? r.checkin_ids.filter((i): i is string => typeof i === 'string') : [];
    return [{ username: r.username, playedOn: r.played_on, places, checkinIds: ids }];
  });
}

export async function loadFriendsFeed(cursor: FeedCursor | null, limit = FEED_PAGE): Promise<FeedDay[]> {
  return parseFeed(
    await rpc<unknown>('friends_feed', {
      p_before_day: cursor?.beforeDay ?? null,
      p_after_username: cursor?.afterUsername ?? null,
      p_limit: limit,
    }),
  );
}

export function nextCursor(page: readonly FeedDay[]): FeedCursor | null {
  const last = page[page.length - 1];
  return last ? { beforeDay: last.playedOn, afterUsername: last.username } : null;
}

/** "A", "A and B", "A, B and C". */
export function joinNames(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/** "sam played McCarren Park and Central Park, Dec 12". */
export function feedLine(d: FeedDay): string {
  return `${d.username} played ${joinNames(d.places.map((p) => p.name))}, ${shortDay(d.playedOn)}`;
}

/** Appends a page, dropping any friend and day already shown (a reload between pages). */
export function mergeFeed(prev: readonly FeedDay[], page: readonly FeedDay[]): FeedDay[] {
  const seen = new Set(prev.map((d) => `${d.username}|${d.playedOn}`));
  return [...prev, ...page.filter((d) => !seen.has(`${d.username}|${d.playedOn}`))];
}
