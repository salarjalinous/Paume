const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "2027-01-14" -> "14 Jan 2027". Parsed as a calendar date, never shifted by time zone. */
export function formatStampDate(isoDate: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!m) return isoDate;
  return `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}`;
}

/**
 * The oath line, after the 1789 Tennis Court Oath: a name, one court, one date.
 * "salar lusi hic, 14 Jan 2027, Central Park Tennis Center" ("played here").
 */
/** The plain gloss beside the brand phrase, wherever a new player first meets it. */
export const LUSI_HIC_GLOSS = 'Latin for “played here”';

export function formatStamp(username: string, isoDate: string, court: string): string {
  return `${username} lusi hic, ${formatStampDate(isoDate)}, ${court}`;
}
