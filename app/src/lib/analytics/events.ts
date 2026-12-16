import type { CourtAccess, SurfaceFamily } from '@/lib/courts/types';

/** What kind of court was opened: never which one. */
export type CourtType = { surface: SurfaceFamily | 'unknown'; access: CourtAccess; indoor: boolean | null };

/**
 * The only events the app sends (PRD section 8). No coordinates ever, and no
 * court or check-in ids: where someone plays is location, so it stays out of
 * analytics. Opening a court page carries the court type only.
 */
export type AnalyticsEvents = {
  onboarding_completed: Record<string, never>;
  permission_location_result: { status: 'granted' | 'denied' | 'undetermined' };
  court_opened: CourtType;
  checkin_started: Record<string, never>;
  checkin_result: { status: string; reason: string | null; points: number; new_court: boolean };
  streak_extended: { weeks: number };
  account_deleted: Record<string, never>;
  /** Plan a hit: how many players and how long, never the court, time or link (docs/specs/hits.md). */
  hit_planned: { spots: number; duration_min: number };
  hit_answered: { answer: 'in' | 'out' };
};

export type AnalyticsEventName = keyof AnalyticsEvents;
