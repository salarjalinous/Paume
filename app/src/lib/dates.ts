/** "Sunday, December 13": Home's title. */
export function todayTitle(now: Date): string {
  return now.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
}

/** YYYY-MM-DD in local time (never toISOString, which is UTC). */
export const localDate = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** "December 2026" from an ISO timestamp, for "lusi hic since ...". */
export function memberSinceLabel(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
}

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * "Dec 15" from a calendar date string (YYYY-MM-DD), adding the year ("Dec 15, 2025") only
 * when it is not `now`'s year. Read as written, never through a Date, so a New York date
 * never shifts a day through UTC. Null when the string is not a real date.
 */
export function shortDay(iso: string, now: Date = new Date()): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const daysInMonth = new Date(y, mo, 0).getDate();
  if (mo < 1 || mo > 12 || d < 1 || d > daysInMonth) return null;
  const day = `${SHORT_MONTHS[mo - 1]} ${d}`;
  return y === now.getFullYear() ? day : `${day}, ${y}`;
}
