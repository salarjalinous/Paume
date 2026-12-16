import { router, type Href } from 'expo-router';

/** The check-in flow (app/src/app/checkin.tsx), a modal above the tabs. `courtId` is a hint, never proof. */
export function openCheckin(courtId?: string): void {
  router.push({ pathname: '/checkin', params: courtId ? { courtId } : {} } as unknown as Href);
}

export const courtHref = (id: string): Href => ({ pathname: '/court/[id]', params: { id } });

/** Your check-ins, newest first. */
export const checkinsHref: Href = '/checkins' as Href;

/** How points work, a sheet opened wherever points appear. */
export const pointsHref: Href = '/points' as Href;
