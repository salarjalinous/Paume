/**
 * The only events the app sends (PRD section 8). No coordinates ever. A check-in
 * never carries the court: where someone plays is location, so it stays out of
 * analytics. Viewing a court page may carry its id, since that is browsing.
 */
export type AnalyticsEvents = {
  onboarding_completed: Record<string, never>;
  permission_location_result: { status: 'granted' | 'denied' | 'undetermined' };
  court_opened: { court_id: string };
  checkin_started: Record<string, never>;
  checkin_result: { status: string; reason: string | null; points: number; new_court: boolean };
  streak_extended: { weeks: number };
  account_deleted: Record<string, never>;
};

export type AnalyticsEventName = keyof AnalyticsEvents;
