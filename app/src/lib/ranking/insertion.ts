/**
 * Placing a court in a player's personal list (docs/specs/ranking.md section 2).
 *
 * The list is ordered best first. A new court is compared with the middle of the
 * remaining range, then the range halves: at most ceil(log2(n + 1)) questions.
 * "About the same" places it directly below the court it tied with. Skipping
 * leaves the list unchanged and the court unranked.
 *
 * Courts the player cannot be asked about (no known name, for example a court that is no
 * longer public) are never shown as opponents. The search runs over the askable courts
 * only; the others keep their places, and the new court lands next to the askable court
 * it was placed against.
 */

export type Verdict = 'better' | 'worse' | 'same';

export type Insertion = {
  /** The askable courts of the list, without the candidate, best first. The search runs over these. */
  readonly list: readonly string[];
  /** The whole list without the candidate, best first, including courts that cannot be asked about. */
  readonly all: readonly string[];
  readonly candidate: string;
  /** Search range [lo, hi) in `list`. */
  readonly lo: number;
  readonly hi: number;
  readonly asked: number;
  /** Final index among the askable courts, or null while placing or when skipped. Use `placedAt` for the list position. */
  readonly position: number | null;
  readonly skipped: boolean;
  /** Every answer so far, in order: the opponent and how the candidate compared. */
  readonly answers: readonly { opponent: string; verdict: Verdict }[];
};

/** One answer as the server stores it (`save_ranking`). */
export type Comparison = { winner: string; loser: string; tie: boolean };

export function maxQuestions(listLength: number): number {
  return listLength <= 0 ? 0 : Math.ceil(Math.log2(listLength + 1));
}

/**
 * Starts placing `candidate`. A court already in the list is taken out and placed again.
 * `canAsk` says which courts may be shown as opponents (default: all).
 */
export function startInsertion(
  list: readonly string[],
  candidate: string,
  canAsk: (id: string) => boolean = () => true,
): Insertion {
  const all = list.filter((id) => id !== candidate);
  const askable = all.filter(canAsk);
  return {
    list: askable,
    all,
    candidate,
    lo: 0,
    hi: askable.length,
    asked: 0,
    position: askable.length === 0 ? 0 : null,
    skipped: false,
    answers: [],
  };
}

export function isDone(s: Insertion): boolean {
  return s.skipped || s.position !== null;
}

/** The court to compare against next, or null when done. */
export function nextOpponent(s: Insertion): string | null {
  if (isDone(s)) return null;
  return s.list[Math.floor((s.lo + s.hi) / 2)] ?? null;
}

/** Applies the player's answer: is the candidate better, worse, or about the same as the opponent? */
export function answer(s: Insertion, verdict: Verdict): Insertion {
  if (isDone(s)) return s;
  const mid = Math.floor((s.lo + s.hi) / 2);
  const asked = s.asked + 1;
  const answers = [...s.answers, { opponent: s.list[mid], verdict }];
  if (verdict === 'same') return { ...s, asked, answers, position: mid + 1 };
  const lo = verdict === 'worse' ? mid + 1 : s.lo;
  const hi = verdict === 'better' ? mid : s.hi;
  return { ...s, asked, answers, lo, hi, position: lo >= hi ? lo : null };
}

export function skip(s: Insertion): Insertion {
  return isDone(s) ? s : { ...s, skipped: true };
}

/**
 * The whole list after placing, best first. Unchanged (without the candidate) when skipped
 * or unfinished. The candidate goes directly below the askable court just above it (the
 * last one that beat or tied it), or directly above the first askable court when it beat
 * them all. Courts that could not be asked keep their order.
 */
export function resultList(s: Insertion): string[] {
  if (s.position === null) return [...s.all];
  let at: number;
  if (s.position > 0) at = s.all.indexOf(s.list[s.position - 1]) + 1;
  else if (s.list.length > 0) at = s.all.indexOf(s.list[0]);
  else at = s.all.length;
  return [...s.all.slice(0, at), s.candidate, ...s.all.slice(at)];
}

/** The candidate's index in `resultList`, or null while placing or when skipped. */
export function placedAt(s: Insertion): number | null {
  return s.position === null ? null : resultList(s).indexOf(s.candidate);
}

/** The answers as pairwise comparisons for the aggregate score. Empty when skipped. */
export function comparisons(s: Insertion): Comparison[] {
  if (s.skipped) return [];
  return s.answers.map(({ opponent, verdict }) =>
    verdict === 'worse'
      ? { winner: opponent, loser: s.candidate, tie: false }
      : { winner: s.candidate, loser: opponent, tie: verdict === 'same' },
  );
}

/** Progress for the header: "3 of about 5". */
export function progress(s: Insertion): { asked: number; about: number } {
  return {
    asked: s.asked,
    about: Math.max(s.asked, maxQuestions(s.list.length)),
  };
}
