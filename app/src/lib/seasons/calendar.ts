import { courtListOpenLine, monthDayLabel, sourceCredit } from '@/lib/courts/describe';
import { isVisibleCourt, type Court } from '@/lib/courts/types';
import { inSeasonOn, isBubble, type GuideCourt } from '@/lib/guides/guides';
import { newYorkMonthDay, openness } from '@/lib/home/courts';

/**
 * The season calendar (docs/specs/seasons-permits.md): when NYC outdoor courts and winter
 * bubbles open and close, and which of the player's saved courts are open now. Built from
 * the live catalog on render. Public courts only (filtered again here, Rule 1). Pure.
 */

export type SavedSeasonRow = { courtId: string; name: string; line: string; open: boolean };

/**
 * The player's saved courts with their open line ("Open today 7 AM to 10 PM", "Closed for
 * the season, reopens Apr 7"), open ones first, then by name.
 */
export function savedSeasonRows(courts: readonly Court[], now: Date): SavedSeasonRow[] {
  return courts
    .filter(isVisibleCourt)
    .map((c) => ({ courtId: c.id, name: c.name, line: courtListOpenLine(c, now), open: openness(c) === 'open' }))
    .sort((a, b) => Number(b.open) - Number(a.open) || a.name.localeCompare(b.name) || a.courtId.localeCompare(b.courtId));
}

export type BubbleSeasonRow = {
  courtId: string;
  name: string;
  /** "Up Oct 1 to Apr 30". */
  dates: string;
  /** "Up now", "Goes up Oct 1", "Closed". */
  state: string;
  up: boolean;
  credit: string;
};

/**
 * Winter bubbles (seasonal indoor rows), one per venue, with their season from the catalog:
 * the ones up now first, then by name.
 */
export function bubbleSeasonRows(courts: readonly GuideCourt[], now: Date): BubbleSeasonRow[] {
  const md = newYorkMonthDay(now);
  const best = new Map<string, BubbleSeasonRow>();
  for (const c of courts) {
    if (!isVisibleCourt(c) || !isBubble(c) || c.seasonOpenMd == null || c.seasonCloseMd == null) continue;
    const inSeason = inSeasonOn(c, md);
    const up = inSeason && c.status !== 'closed';
    const row: BubbleSeasonRow = {
      courtId: c.id,
      name: c.venueName ?? c.name,
      dates: `Up ${monthDayLabel(c.seasonOpenMd)} to ${monthDayLabel(c.seasonCloseMd)}`,
      state: c.status === 'closed' ? 'Closed' : inSeason ? 'Up now' : `Goes up ${monthDayLabel(c.seasonOpenMd)}`,
      up,
      credit: sourceCredit(c),
    };
    const key = c.venueId ?? `court:${c.id}`;
    const cur = best.get(key);
    if (!cur || (row.up && !cur.up)) best.set(key, row);
  }
  return [...best.values()].sort(
    (a, b) => Number(b.up) - Number(a.up) || a.name.localeCompare(b.name) || a.courtId.localeCompare(b.courtId),
  );
}
