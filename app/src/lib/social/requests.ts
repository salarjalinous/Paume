import { rpc } from '@/lib/social/api';

/**
 * Who is asking to follow you (follow_requests_context, docs/specs/social-safety.md): friends
 * you share, the month they joined, and how many check-ins friends could see by now. Counts
 * only: no courts, no days, no times.
 */
export type RequestContext = { mutualFriends: number; joinedMonth: string | null; checkins: number };

type Row = { username: string; mutual_friends: number; joined_month: string | null; checkins: number };

export async function loadRequestContext(): Promise<Record<string, RequestContext>> {
  const rows = (await rpc<Row[]>('follow_requests_context')) ?? [];
  return Object.fromEntries(
    rows.map((r) => [r.username, { mutualFriends: r.mutual_friends, joinedMonth: r.joined_month, checkins: r.checkins }]),
  );
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "2026-11" to "Nov 2026". */
export function monthLabel(ym: string): string | null {
  const m = /^(\d{4})-(\d{2})$/.exec(ym);
  if (!m || Number(m[2]) < 1 || Number(m[2]) > 12) return null;
  return `${MONTHS[Number(m[2]) - 1]} ${m[1]}`;
}

/** "2 friends in common · Joined Nov 2026 · 14 check-ins". */
export function requestContextLine(c: RequestContext): string {
  const mutual =
    c.mutualFriends === 0
      ? 'No friends in common'
      : `${c.mutualFriends} ${c.mutualFriends === 1 ? 'friend' : 'friends'} in common`;
  const joined = c.joinedMonth ? monthLabel(c.joinedMonth) : null;
  const checkins = `${c.checkins} ${c.checkins === 1 ? 'check-in' : 'check-ins'}`;
  return [mutual, joined ? `Joined ${joined}` : null, checkins].filter(Boolean).join(' · ');
}
