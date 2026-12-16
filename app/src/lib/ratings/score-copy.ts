/**
 * How Paume writes its numbers (Rule 2: opinions with counts and recency, never facts).
 * Blind tester review 2026-12-16: a bare "7.1" read like a grade. The overall score says what
 * it is (players' preference from head-to-head picks, out of 10) and how many players are
 * behind it; a meter says "of 5" and how many players rated it.
 */

const players = (n: number) => `${n} ${n === 1 ? 'player' : 'players'}`;

/** "7.1 of 10 from head-to-head picks by 102 players". */
export function scoreLine(score: number, n: number): string {
  return `${score.toFixed(1)} of 10 from head-to-head picks by ${players(n)}`;
}

/** "4.2 of 5 from 18 players". */
export function meterLine(mean: number, n: number): string {
  return `${mean.toFixed(1)} of 5 from ${players(n)}`;
}

/** The label above the overall score: a preference, not a measurement of the court. */
export const SCORE_LABEL = "Players' preference";

/** The one-line link to the explainer, wherever a score appears. */
export const HOW_SCORES_WORK = 'How scores work';
