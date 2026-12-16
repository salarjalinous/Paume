import type { MyCheckin } from '@/lib/checkin/mine';

/** A court the player has a verified check-in at and has not ranked yet. */
export type RankLaterCourt = { courtId: string; courtName: string; playedOn: string };

/**
 * Stadium's "Rank later" (docs/specs/ranking.md section 2): courts with the player's verified
 * check-in that are not on their list, newest visit first, one per venue. A venue counts as
 * ranked when any of its rows is on the list (a Parks site and its bubble are one place).
 * Courts the player set aside, and courts no longer listed publicly (`isListed`), are left
 * out. Skipping the pairwise questions is allowed (the court sits unranked); this only offers
 * a way back.
 */
export function rankLaterCourts(
  checkins: readonly MyCheckin[],
  ranking: readonly string[],
  setAside: readonly string[],
  isListed: (courtId: string) => boolean = () => true,
  limit = 3,
): RankLaterCourt[] {
  const ranked = new Set(ranking);
  const skip = new Set(setAside);
  const rankedVenues = new Set(
    checkins.filter((c) => c.courtId && ranked.has(c.courtId) && c.venueId).map((c) => c.venueId as string),
  );
  const seen = new Set<string>();
  const out: RankLaterCourt[] = [];
  const newest = [...checkins].sort((a, b) => b.checkedInAt.getTime() - a.checkedInAt.getTime());
  for (const c of newest) {
    if (out.length >= limit) break;
    if (c.status !== 'verified' || !c.courtId) continue;
    const place = c.venueId ? `v:${c.venueId}` : `c:${c.courtId}`;
    if (seen.has(place)) continue;
    seen.add(place);
    if (ranked.has(c.courtId) || skip.has(c.courtId)) continue;
    if (c.venueId && rankedVenues.has(c.venueId)) continue;
    if (!isListed(c.courtId)) continue;
    out.push({ courtId: c.courtId, courtName: c.venueName ?? c.courtName, playedOn: c.playedOn });
  }
  return out;
}
