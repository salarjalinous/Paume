/**
 * How points work, in plain words (docs/specs/checkin.md section 5). The numbers mirror the
 * server's `award_checkin_points` (latest: supabase/migrations/20261225000000_ratings_v2.sql)
 * and `court_scores_points`; the server alone awards points, and a test reads the migration
 * so this copy cannot drift from it. A venue counts once: a park's courts and the bubble
 * over them are one court here.
 */

/** The first scoring check-in at a court on a day. */
export const POINTS_PER_COURT_DAY = 10;
/** Added the first time you check in at a court. */
export const NEW_COURT_BONUS = 25;
/** At most this many courts earn points on one day. */
export const SCORING_COURTS_PER_DAY = 2;

export type PointsRule = { id: string; title: string; body: string };

export const POINTS_RULES: readonly PointsRule[] = [
  {
    id: 'daily',
    title: `${POINTS_PER_COURT_DAY} points a day at each court`,
    body: `Your first check-in at a court each day earns ${POINTS_PER_COURT_DAY} points. Checking in there again the same day keeps your stamp but adds no points.`,
  },
  {
    id: 'new',
    title: `+${NEW_COURT_BONUS} for a court new to you`,
    body: `The first time you check in at a court, you get ${NEW_COURT_BONUS} more, so a new court earns ${
      POINTS_PER_COURT_DAY + NEW_COURT_BONUS
    } points. A park's courts and the bubble over them count as one court.`,
  },
  {
    id: 'cap',
    title: `Points from ${SCORING_COURTS_PER_DAY} courts a day`,
    body: `Only ${SCORING_COURTS_PER_DAY} courts earn points on the same day. Play more and every check-in still goes on your record and counts toward your streak.`,
  },
  {
    id: 'none',
    title: 'No points at some courts',
    body: 'Courts that are private, closed, or out of season earn no points. NYC Parks outdoor courts are out of season from late November to early April. Courts Paume has not checked yet earn none either. Your stamp still counts.',
  },
  {
    id: 'pending',
    title: 'Waiting to confirm',
    body: 'When we cannot confirm a check-in right away, its stamp is drawn in pencil. If we confirm it, its points are added then.',
  },
  {
    id: 'what',
    title: 'What points are for',
    body: 'Points add up on your Stadium page as a record of how much and how widely you play. You cannot buy them, and there is nothing to spend them on.',
  },
];
