import { router, type Href } from 'expo-router';

/** The check-in flow (app/src/app/checkin.tsx), a modal above the tabs. `courtId` is a hint, never proof. */
export function openCheckin(courtId?: string): void {
  router.push({ pathname: '/checkin', params: courtId ? { courtId } : {} } as unknown as Href);
}

/** The rating sheet for one of the player's own check-ins (court page "Rate your session"). */
export function openRate(checkinId: string, courtId: string, checkedInAt: string): void {
  router.push({ pathname: '/rate/[checkinId]', params: { checkinId, courtId, at: checkedInAt } } as unknown as Href);
}

/** The pairwise "which did you like more?" flow for a court the player has played. */
export function openRank(courtId: string): void {
  router.push({ pathname: '/rank/[courtId]', params: { courtId } } as unknown as Href);
}

/** Params for an account step (sign-in, username) that should come back to where it started. */
export type AccountStepParams = { next?: string; courtId?: string; code?: string };

/**
 * Only what an account step needs to carry on: `next`, the court hint for a check-in, and
 * the invite code for `next=invite`, so a friend invite opened signed out survives sign-up.
 */
export function accountStepParams({ next, courtId, code }: AccountStepParams): Record<string, string> {
  const params: Record<string, string> = {};
  if (next) params.next = next;
  if (next === 'checkin' && courtId) params.courtId = courtId;
  if (next === 'invite' && code) params.code = code;
  return params;
}

/**
 * After sign-in or username setup: `next=checkin` reopens the check-in flow (with its court
 * hint) in place of the account screen, and `next=invite` returns to the friend invite, so
 * the tap that started it is not lost. Returns false for any other `next`, and the caller
 * closes the account screen as before.
 */
export function resumeAfterAccountStep({ next, courtId, code }: AccountStepParams): boolean {
  if (next === 'invite' && code) {
    // Back to the invite screen that sent the player to sign in (or onto it, if it is gone).
    router.dismissTo(inviteHref(code));
    return true;
  }
  if (next !== 'checkin') return false;
  router.replace({ pathname: '/checkin', params: courtId ? { courtId } : {} } as unknown as Href);
  return true;
}

export const courtHref = (id: string): Href => ({ pathname: '/court/[id]', params: { id } });

/** Your check-ins, newest first. */
export const checkinsHref: Href = '/checkins' as Href;

/** How points work, a sheet opened wherever points appear. */
export const pointsHref: Href = '/points' as Href;

/** How scores work, a sheet opened wherever a score or meter appears. */
export const scoresHref: Href = '/scores' as Href;

/**
 * The courts list with Open today on (Home's "See all on the map"). `k` makes each tap a
 * new navigation, so the filter turns on again even if the player switched it off.
 */
export const openTodayListHref = (k: string): Href =>
  ({ pathname: '/', params: { view: 'list', filter: 'open', k } }) as unknown as Href;

export function openOpenTodayList(): void {
  router.navigate(openTodayListHref(Date.now().toString(36)));
}
/** A friend invite (playpaume.com/u/<code>). */
export const inviteHref = (code: string): Href => ({ pathname: '/u/[code]', params: { code } }) as unknown as Href;

/** Your own invite link, share sheet and QR code. */
export const friendInviteHref: Href = '/friends/invite' as Href;

/** The stamp share card for one verified check-in: the court's public name and the day only. */
export const shareStampHref = (s: { date: string; court: string }): Href =>
  ({ pathname: '/share-stamp', params: s }) as unknown as Href;

/** "Add a court you've played" (app/log.tsx): a court that was played without a check-in. */
export const logSessionHref = (courtId?: string): Href =>
  ({ pathname: '/log', params: courtId ? { courtId } : {} }) as unknown as Href;

/** The private hit log for one of the player's own check-ins (app/hit-log/[checkinId].tsx). */
export const hitLogHref = (checkinId: string): Href =>
  ({ pathname: '/hit-log/[checkinId]', params: { checkinId } }) as unknown as Href;

/** Year in review (app/year.tsx), for one calendar year or the latest played. */
export const yearReviewHref = (year?: number): Href =>
  ({ pathname: '/year', params: year ? { year: String(year) } : {} }) as unknown as Href;

/** The NYC Court Passport (app/passport.tsx). */
export const passportHref: Href = '/passport' as Href;

/** The season calendar, the permit wallet and the permit guide (docs/specs/seasons-permits.md). */
export const seasonsHref = '/seasons' as Href;
export const permitHref = '/permit' as Href;
export const permitGuideHref = { pathname: '/guides/[id]', params: { id: 'permits' } } as unknown as Href;

/** Adds a photo to one of the player's own check-ins (app/photo/[checkinId].tsx). */
export const addPhotoHref = (checkinId: string): Href =>
  ({ pathname: '/photo/[checkinId]', params: { checkinId } }) as unknown as Href;
