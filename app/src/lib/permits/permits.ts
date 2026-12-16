import {
  addDays,
  compareYmd,
  currentOrNextSeason,
  daysBetween,
  fromIso,
  newYorkToday,
  parksSeason,
  toIso,
  ymdLabel,
} from '@/lib/seasons/parks';

/**
 * The permit wallet (docs/specs/seasons-permits.md): a player can note that they hold an
 * NYC Parks tennis season permit and when it runs out, and get one reminder a week before.
 * Stored on the account, readable only by the player (permit_wallet, own-row RLS). Paume
 * keeps the expiry date only: never a permit number, a photo, or a name. Pure functions.
 */

export type PermitEntry = {
  expiresOn: string;
  /** The expiry the reminder was already queued for, from the server. */
  remindedFor: string | null;
};

/** Days before expiry the reminder goes out (enqueue_permit_reminders). */
export const REMIND_DAYS = 7;

export type ExpiryChoice = { id: string; label: string };

/**
 * Season permits are good until the end of the season, so the choices are the end dates of
 * the season under way (or the next one) and the one after: "Ends with the 2027 season, Nov 21".
 */
export function expiryChoices(now: Date): ExpiryChoice[] {
  const s = currentOrNextSeason(now);
  const next = parksSeason(s.end.y + 1);
  return [s.end, next.end].map((end) => ({
    id: toIso(end),
    label: `${end.y} season, ends ${ymdLabel(end, { year: false })}`,
  }));
}

/** What the wallet says about an entry, in New York days. */
export function permitStatus(entry: PermitEntry, now: Date): { headline: string; reminder: string | null } {
  const exp = fromIso(entry.expiresOn);
  if (!exp) return { headline: 'Season permit', reminder: null };
  const today = newYorkToday(now);
  const left = daysBetween(today, exp);
  const date = ymdLabel(exp, { weekday: true });
  if (left < 0) return { headline: `Your season permit ran out ${date}.`, reminder: null };
  if (left === 0) return { headline: 'Your season permit runs out today.', reminder: null };
  const headline = `Your season permit runs out ${date}.`;
  if (entry.remindedFor === entry.expiresOn) return { headline, reminder: 'We sent your reminder.' };
  const remindOn = addDays(exp, -REMIND_DAYS);
  if (compareYmd(remindOn, today) > 0) {
    return { headline, reminder: `One reminder on ${ymdLabel(remindOn, { weekday: true, year: false })}, after 9 AM.` };
  }
  return { headline, reminder: 'One reminder the next morning after 9 AM.' };
}

/** The server accepts an expiry from 30 days ago to two years ahead (permit_wallet_check). */
export function isAcceptableExpiry(iso: string, now: Date): boolean {
  const exp = fromIso(iso);
  if (!exp) return false;
  const d = daysBetween(newYorkToday(now), exp);
  return d >= -30 && d <= 730;
}
