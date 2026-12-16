/**
 * Weekly streaks (kept from the Fuit template). A week counts when it has at
 * least one verified check-in. Weeks start on Monday, in the user's local time.
 */

export type WeekMark = { weekStart: string; played: boolean; current: boolean };

/**
 * The play dates a streak counts: verified check-ins, except App Review accounts' review-mode
 * check-ins (reason review_mode, docs/specs/checkin.md section 4.3), which make no streak.
 */
export function streakDates(
  checkins: readonly { status: string; reasons?: readonly string[] | null; checkedInAt: Date }[],
): Date[] {
  return checkins
    .filter((c) => c.status === 'verified' && !c.reasons?.includes('review_mode'))
    .map((c) => c.checkedInAt);
}

export function weekStart(d: Date): Date {
  const s = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const day = (s.getDay() + 6) % 7; // Monday = 0
  s.setDate(s.getDate() - day);
  return s;
}

const key = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** The last `count` weeks, oldest first, ending with the current week. */
export function weekMarks(playDates: readonly Date[], now: Date, count = 8): WeekMark[] {
  const weeks = new Set(playDates.map((d) => key(weekStart(d))));
  const current = weekStart(now);
  const marks: WeekMark[] = [];
  for (let i = count - 1; i >= 0; i--) {
    const w = new Date(current);
    w.setDate(w.getDate() - 7 * i);
    marks.push({ weekStart: key(w), played: weeks.has(key(w)), current: i === 0 });
  }
  return marks;
}

/**
 * Consecutive played weeks ending this week, or ending last week if this
 * week has no check-in yet (the streak is still alive until Sunday ends).
 */
export function streakWeeks(playDates: readonly Date[], now: Date): number {
  const weeks = new Set(playDates.map((d) => key(weekStart(d))));
  const w = weekStart(now);
  if (!weeks.has(key(w))) w.setDate(w.getDate() - 7);
  let n = 0;
  while (weeks.has(key(w))) {
    n++;
    w.setDate(w.getDate() - 7);
  }
  return n;
}

export function streakLine(playDates: readonly Date[], now: Date): string {
  const n = streakWeeks(playDates, now);
  const thisWeek = playDates.some((d) => key(weekStart(d)) === key(weekStart(now)));
  if (n === 0) return 'Your first check-in starts a streak.';
  if (thisWeek) return `${n}-week streak. This week is done.`;
  return `${n}-week streak. One match this week keeps it.`;
}

/**
 * When a new verified check-in at `playedAt` is the first of its week, the streak length it
 * makes (counting the weeks before it); otherwise null. `before` holds the player's earlier
 * verified check-ins. Used for the `streak_extended` event, which carries only this number.
 */
export function extendedStreak(before: readonly Date[], playedAt: Date): number | null {
  const week = key(weekStart(playedAt));
  if (before.some((d) => key(weekStart(d)) === week)) return null;
  return streakWeeks([...before, playedAt], playedAt);
}
