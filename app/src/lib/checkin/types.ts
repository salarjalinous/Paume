/** Contract with the checkin-session and verify-checkin Edge Functions (docs/specs/checkin.md section 4). */

export type CheckinStatus = 'verified' | 'pending' | 'rejected';

export type CheckinSignals = {
  session_id: string | null;
  /** The court the player picked, a hint only: the server picks among courts whose geofence holds the fix. */
  court_id: string | null;
  checked_in_at: string;
  fix: { lat: number; lng: number; accuracy_m: number; at: string; mocked: boolean };
};

export type VerifyResponse = {
  checkin_id: string | null;
  status: CheckinStatus;
  score: number;
  reasons: string[];
  court: { id: string; name: string } | null;
  played_on: string;
  points: number;
  new_court: boolean;
  /** False at closed, out-of-season, or unreviewed courts: the check-in counts, points do not (Rule 4). */
  scores_points: boolean;
  /** Why a verified check-in earned no points: court_not_scoring, outside_hours, points_cooldown, daily_court_cap. */
  points_reason?: string | null;
  repeat: boolean;
  /** The court the player tapped (the hint), echoed back; null when none was tapped. */
  hint_court_id?: string | null;
  /** Its name when it was in range, else null (the app knows it from its cache). */
  hint_court_name?: string | null;
  /** False when another court was recorded: the result says so (no silent swap). */
  hint_used?: boolean;
};

export type CheckinSession = { session_id: string; nonce: string; expires_at: string };
