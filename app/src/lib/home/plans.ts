import { isVisibleCourt, type Court } from '@/lib/courts/types';
import type { MyHit } from '@/lib/hits/api';
import type { SavedCourt } from '@/lib/saved/saved';
import { venueOf, type VenueIndex } from '@/lib/venues/venues';

import { openness } from './courts';

/**
 * The player's own plans on Home: their next hit and the saved courts they can play this
 * week. Both come from the player's private lists (my_hits, saved_courts) and nothing
 * here needs another player. Pure functions; the screen renders them.
 */

/** Rows "Want to play" shows on Home; the full list is in Stadium. */
export const HOME_SAVED_LIMIT = 3;

/** The soonest hit that is still on (not cancelled, not over), or null. */
export function nextHit(hits: readonly MyHit[], now: Date): MyHit | null {
  const live = hits
    .filter((h) => h.status === 'open' && h.startsAt.getTime() + h.durationMin * 60_000 > now.getTime())
    .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime() || a.code.localeCompare(b.code));
  return live[0] ?? null;
}

export type PlayableSaved = {
  saved: SavedCourt;
  /** The row to open and describe: for a venue, its row that can be played now (the bubble in winter). */
  court: Court;
  /** The venue's name for a twin venue, else the court's. */
  name: string;
};

/**
 * "Want to play" on Home: the saved courts that are open and in season this week, newest
 * saved first. A saved Parks court whose bubble is up counts through the bubble. Private,
 * removed and rejected rows never show (they also never come back from the server).
 * Returns every match; the screen shows the first `HOME_SAVED_LIMIT`.
 */
export function playableSaved(
  list: readonly SavedCourt[],
  get: (id: string) => Court | null,
  venues: VenueIndex,
): PlayableSaved[] {
  const out: PlayableSaved[] = [];
  for (const s of list) {
    const court = get(s.courtId);
    const venue = venueOf(venues, s.courtId);
    const rows: Court[] = venue ? venue.rows : court ? [court] : [];
    const playable = rows
      .filter((r) => isVisibleCourt(r) && openness(r) !== 'closed')
      .sort((a, b) => Number(openness(a) !== 'open') - Number(openness(b) !== 'open') || a.id.localeCompare(b.id));
    const pick = playable[0];
    if (!pick) continue;
    out.push({ saved: s, court: pick, name: venue?.name ?? pick.name });
  }
  return out;
}
