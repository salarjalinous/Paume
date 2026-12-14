import type { CourtSurface } from '@/lib/courts/types';

/**
 * Client mirror of the `friends_activity` rules (docs/specs/social-safety.md).
 * The server enforces these: friends only, released after the day ends plus a
 * delay, court and day only, never members clubs, schools, muted courts, or
 * hidden check-ins. The app filters again before rendering.
 */
export const ACTIVITY_DELAY_MS = 24 * 60 * 60 * 1000;

export type ActivityItem = {
  id: string;
  kind: 'checkin';
  username: string;
  /** Start of the court's calendar day. Never a time of day. */
  happenedAt: Date;
  courtId: string | null;
  courtName: string | null;
  borough: string | null;
  surfaces: CourtSurface[];
  /** True only when the viewer is an accepted follower. */
  viewerFollows: boolean;
  blocked: boolean;
};

export function isVisibleActivity(item: ActivityItem, now: Date): boolean {
  if (item.blocked || !item.viewerFollows) return false;
  if (now.getTime() - item.happenedAt.getTime() < ACTIVITY_DELAY_MS) return false;
  return !!item.courtId && !!item.courtName;
}

export function visibleActivity(items: readonly ActivityItem[], now: Date): ActivityItem[] {
  return items
    .filter((i) => isVisibleActivity(i, now))
    .sort((a, b) => b.happenedAt.getTime() - a.happenedAt.getTime());
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** Day only, never a time: "Yesterday", "Thursday", "3 December". */
export function activityDay(d: Date, now: Date): string {
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(now) - day(d)) / 86_400_000);
  if (diff <= 1) return 'Yesterday';
  if (diff < 7) return d.toLocaleDateString('en-US', { weekday: 'long' });
  return `${d.getDate()} ${MONTHS[d.getMonth()]}`;
}

export function activityLine(item: ActivityItem): string {
  return item.courtName ? `lusi hic at ${item.courtName}` : 'lusi hic';
}
