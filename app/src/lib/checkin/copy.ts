import type { CheckinStatus, VerifyResponse } from './types';

/** User-facing words for a result. Short, plain, and never blames the player for our limits. */
const REJECT_COPY: Record<string, { title: string; tip: string }> = {
  not_at_court: {
    title: "We couldn't place you at a court",
    tip: 'Check in from the court itself, once you are inside the fence.',
  },
  mock_location: {
    title: 'Location looks simulated',
    tip: 'Turn off any location simulation app and try again.',
  },
  rate_limited: { title: 'Lots of check-ins this hour', tip: 'Come back after your next match.' },
  impossible_travel: {
    title: 'That was fast',
    tip: 'Your last check-in was too far away for the time between them.',
  },
  session_expired: { title: 'That took a while', tip: 'Open check-in again and tap once you are on court.' },
  session_used: { title: 'That took a while', tip: 'Open check-in again and tap once you are on court.' },
  session_missing: { title: 'That took a while', tip: 'Open check-in again and tap once you are on court.' },
  checkin_out_of_session: { title: 'That took a while', tip: 'Open check-in again and tap once you are on court.' },
  attest_invalid: { title: "We couldn't check this device", tip: 'Update the app and try again.' },
  // Only App Review accounts can see this (docs/specs/checkin.md section 4.3).
  review_court_unavailable: {
    title: 'This court is closed right now',
    tip: 'Pick an open court, such as an indoor or bubble court in winter.',
  },
};

const FALLBACK = { title: "That didn't count", tip: 'Move onto the court and try again.' };

export function rejectCopy(reasons: string[]): { title: string; tip: string } {
  for (const r of reasons) if (REJECT_COPY[r]) return REJECT_COPY[r];
  return FALLBACK;
}

/** Why a check-in is waiting for a person, when the server says so. */
const PENDING_COPY: Record<string, string> = {
  fast_travel: "We'll confirm this one soon. Your last check-in was far away for the time between them.",
};

export function statusLine(status: CheckinStatus, repeat: boolean, reasons: string[] = []): string {
  if (status === 'pending') {
    for (const r of reasons) if (PENDING_COPY[r]) return PENDING_COPY[r];
    return "We couldn't confirm this one right away, so we'll check it. You can rate the court once it is confirmed.";
  }
  if (status === 'verified' && repeat) return 'Already on your record for today.';
  return '';
}

/**
 * The points line under the stamp. Points come from playing: the first check-in
 * at a court each day earns them, a court new to you adds a bonus, and courts
 * that are closed, out of season, or private earn none (Rule 4).
 */
/** Why a verified check-in earned no points (the server's points_reason). */
const NO_POINTS_COPY: Record<string, string> = {
  outside_hours: 'On your record. No points outside the venue\'s opening hours.',
  points_cooldown: 'On your record. A court earns points once every 12 hours.',
  daily_court_cap: 'On your record. Points come from 2 courts a day.',
  review_mode: 'On your record. App Review accounts earn no points.',
};

export function pointsLine(
  r: Pick<VerifyResponse, 'status' | 'points' | 'new_court' | 'scores_points' | 'repeat' | 'points_reason'>,
): string {
  if (r.status !== 'verified' || r.repeat) return '';
  if (!r.scores_points) return 'On your record. This court earns no points right now.';
  if (r.points === 0 && r.points_reason && NO_POINTS_COPY[r.points_reason]) return NO_POINTS_COPY[r.points_reason];
  if (r.points > 0 && r.new_court) return `+${r.points} points, a new court for you`;
  if (r.points > 0) return `+${r.points} points`;
  // The daily limit (2 courts) or another server rule; the explainer says which rules exist.
  return 'On your record. No points this time; your stamp and streak still count.';
}

/** Shown before the location prompt and when precise location is off. */
export const LOCATION_PRIMER = {
  location:
    'Paume checks that you are at the court when you check in. Your exact location is deleted after 30 days; the check-in (court, date and time) stays in your record.',
  precise:
    'Check-ins need Precise Location turned on for Paume, so we can tell which court you are on. Turn it on in Settings, under Location.',
};
