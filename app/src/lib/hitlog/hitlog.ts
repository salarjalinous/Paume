import type { MyCheckin } from '@/lib/checkin/mine';

/**
 * The hit log (docs/specs/hit-log.md): private notes on a player's own check-in. Who they
 * played with (Paume friends who follow back, or first names typed in), singles or doubles,
 * the score as text, and a note. Only the owner ever sees it: tagged friends are never told
 * and never see the tag. It earns nothing. Pure functions; the database rules live in
 * supabase/migrations/20261228300000_hit_log.sql.
 */

export type HitFormat = 'singles' | 'doubles';

export type HitLog = {
  checkinId: string;
  format: HitFormat | null;
  score: string | null;
  notes: string | null;
  /** Tagged friends, by their current username. */
  partners: string[];
  /** First names typed in for people who are not friends on Paume. */
  names: string[];
};

/** At most 3 partners in all (doubles), one for singles. */
export const MAX_PARTNERS = 3;
export const SCORE_MAX = 40;
export const NOTES_MAX = 500;
export const NAME_MAX = 30;

export type HitLogRow = {
  checkin_id: string;
  format: string | null;
  score: string | null;
  notes: string | null;
  partner_names: string[] | null;
  partners: string[] | null;
};

export function rowToHitLog(r: HitLogRow): HitLog {
  return {
    checkinId: r.checkin_id,
    format: r.format === 'singles' || r.format === 'doubles' ? r.format : null,
    score: r.score,
    notes: r.notes,
    partners: r.partners ?? [],
    names: r.partner_names ?? [],
  };
}

/** The same rule as the server: a first name of letters, spaces, apostrophes, hyphens or periods. */
export function isFirstName(s: string): boolean {
  const t = s.trim();
  return t.length >= 1 && t.length <= NAME_MAX && /^\p{L}[\p{L} .'-]*$/u.test(t);
}

/** How many partners a format allows. */
export function partnerLimit(format: HitFormat | null): number {
  return format === 'singles' ? 1 : MAX_PARTNERS;
}

export type HitLogDraft = {
  format: HitFormat | null;
  score: string;
  notes: string;
  partners: string[];
  names: string[];
};

export const EMPTY_DRAFT: HitLogDraft = { format: null, score: '', notes: '', partners: [], names: [] };

export function draftFromLog(log: HitLog | null | undefined): HitLogDraft {
  if (!log) return EMPTY_DRAFT;
  return {
    format: log.format,
    score: log.score ?? '',
    notes: log.notes ?? '',
    partners: [...log.partners],
    names: [...log.names],
  };
}

/** What is wrong with a draft, in words for the player, or null when it can be saved. */
export function draftProblem(d: HitLogDraft): string | null {
  const count = d.partners.length + d.names.length;
  if (d.format === 'singles' && count > 1) return 'Singles has one partner. Switch to doubles or remove one.';
  if (count > MAX_PARTNERS) return 'Doubles has three other players at most.';
  if (d.names.some((n) => !isFirstName(n))) return 'Names are first names only, letters and up to 30 of them.';
  if (d.score.trim().length > SCORE_MAX) return `Keep the score to ${SCORE_MAX} characters.`;
  if (d.notes.trim().length > NOTES_MAX) return `Keep the note to ${NOTES_MAX} characters.`;
  return null;
}

/** True when nothing is filled in: saving it removes the log. */
export function isEmptyDraft(d: HitLogDraft): boolean {
  return !d.format && !d.score.trim() && !d.notes.trim() && !d.partners.length && !d.names.length;
}

/** "ana_q and Sam", "ana_q, Sam and Jo". */
export function partnersWords(log: Pick<HitLog, 'partners' | 'names'>): string {
  const all = [...log.partners, ...log.names];
  if (all.length <= 1) return all.join('');
  return `${all.slice(0, -1).join(', ')} and ${all[all.length - 1]}`;
}

/** One quiet line for a check-in row: "Doubles with ana_q and Sam. 6-4, 6-3". */
export function hitLogLine(log: HitLog): string {
  const who = partnersWords(log);
  const head = log.format
    ? `${log.format === 'singles' ? 'Singles' : 'Doubles'}${who ? ` with ${who}` : ''}`
    : who
      ? `With ${who}`
      : '';
  const parts = [head, log.score ?? ''].filter(Boolean);
  if (parts.length) return parts.join('. ');
  return log.notes ? 'Note saved' : '';
}

/**
 * Stadium's "Played with" and doubles counts, from verified check-ins only (as every Stadium
 * figure). Played with counts distinct friends tagged, never typed names: a first name
 * cannot tell two Sams apart. Private, and worth no points.
 */
export function partnerStats(
  logs: readonly HitLog[],
  checkins: readonly Pick<MyCheckin, 'id' | 'status'>[],
): { playedWith: number; doubles: number; singles: number } {
  const verified = new Set(checkins.filter((c) => c.status === 'verified').map((c) => c.id));
  const friends = new Set<string>();
  let doubles = 0;
  let singles = 0;
  for (const l of logs) {
    if (!verified.has(l.checkinId)) continue;
    for (const p of l.partners) friends.add(p);
    if (l.format === 'doubles') doubles++;
    if (l.format === 'singles') singles++;
  }
  return { playedWith: friends.size, doubles, singles };
}

/** Mutual friends (each follows the other) from the connections list, sorted. */
export function mutualFriends(connections: readonly { username: string; kind: string }[]): string[] {
  const following = new Set(connections.filter((c) => c.kind === 'following').map((c) => c.username));
  const followers = new Set(connections.filter((c) => c.kind === 'follower').map((c) => c.username));
  return [...following].filter((u) => followers.has(u)).sort();
}

/** "Played with 4 friends, 6 doubles". */
export function partnerLine(playedWith: number, doubles: number): string {
  const parts: string[] = [];
  if (playedWith) parts.push(`Played with ${playedWith} ${playedWith === 1 ? 'friend' : 'friends'}`);
  if (doubles) parts.push(`${doubles} doubles`);
  return parts.join(', ');
}
