import { router, type Href } from 'expo-router';

/** The check-in flow (app/src/app/checkin.tsx), a modal above the tabs. `courtId` is a hint, never proof. */
export function openCheckin(courtId?: string): void {
  router.push({ pathname: '/checkin', params: courtId ? { courtId } : {} } as unknown as Href);
}

/** Params for an account step (sign-in, username) that should come back to where it started. */
export type AccountStepParams = { next?: string; courtId?: string };

/** Only what an account step needs to carry on: `next`, and the court hint for a check-in. */
export function accountStepParams({ next, courtId }: AccountStepParams): Record<string, string> {
  const params: Record<string, string> = {};
  if (next) params.next = next;
  if (next === 'checkin' && courtId) params.courtId = courtId;
  return params;
}

/**
 * After sign-in or username setup: `next=checkin` reopens the check-in flow (with its court
 * hint) in place of the account screen, so the tap that started it is not lost. Returns
 * false for any other `next`, and the caller closes the account screen as before.
 */
export function resumeAfterAccountStep({ next, courtId }: AccountStepParams): boolean {
  if (next !== 'checkin') return false;
  router.replace({ pathname: '/checkin', params: courtId ? { courtId } : {} } as unknown as Href);
  return true;
}

export const courtHref = (id: string): Href => ({ pathname: '/court/[id]', params: { id } });

/** Your check-ins, newest first. */
export const checkinsHref: Href = '/checkins' as Href;

/** How points work, a sheet opened wherever points appear. */
export const pointsHref: Href = '/points' as Href;

/**
 * The courts list with Open today on (Home's "See all on the map"). `k` makes each tap a
 * new navigation, so the filter turns on again even if the player switched it off.
 */
export const openTodayListHref = (k: string): Href =>
  ({ pathname: '/', params: { view: 'list', filter: 'open', k } }) as unknown as Href;

export function openOpenTodayList(): void {
  router.navigate(openTodayListHref(Date.now().toString(36)));
}
