import { MIN_SCORE_PLAYERS } from '@/components/court/score-figure';
import { MIN_METER_RATINGS } from '@/lib/courts/summary';
import { MIN_TOP_PLAYERS } from '@/lib/ranking/top';

/**
 * "How scores work", in plain words (docs/specs/ranking.md section 3, ratings.md sections 4
 * and 5). The thresholds are the same constants the screens use, and the server enforces them
 * (court_summary, top_courts, ratings_aggregate, court_rating_trust).
 */
export type ScoreRule = { id: string; title: string; body: string };

/** Verified visits on different days that make a player a regular (court_rating_trust). */
export const REGULAR_VISITS = 3;

export const SCORE_RULES: readonly ScoreRule[] = [
  {
    id: 'preference',
    title: "Players' preference, of 10",
    body: `After a check-in, Paume asks which of two courts you liked more. Everyone's head-to-head picks from the last 12 months become one score each night, where 5 is an average court. It mixes everything players weigh, from surface to price to the walk there, so it is a preference, not an inspection.`,
  },
  {
    id: 'thresholds',
    title: `Shown from ${MIN_SCORE_PLAYERS} players`,
    body: `A court gets a preference score once ${MIN_SCORE_PLAYERS} players have ranked it, marked new until ${MIN_TOP_PLAYERS}. The players' top courts list needs ${MIN_TOP_PLAYERS}. The number always sits beside how many players it comes from.`,
  },
  {
    id: 'meters',
    title: 'Condition meters, of 5',
    body: `Surface, nets and lines, cleanliness and the rest are rated after a verified check-in. A meter shows once ${MIN_METER_RATINGS} players answered, with how many and when the latest rating came in. Tap "How players answered" on a court to see the spread and what regulars (${REGULAR_VISITS} visits or more) say beside first visits.`,
  },
  {
    id: 'integrity',
    title: 'Only players who played there',
    body: 'Rating and ranking need a verified check-in. One rating per court a week, and a sudden burst of ratings is held for review. Scores are worked out on our servers, and venues cannot remove ratings.',
  },
  {
    id: 'report',
    title: 'Something looks off?',
    body: 'Report a court’s ratings from its page. A moderator looks at every report; a report alone never hides a rating.',
  },
];
