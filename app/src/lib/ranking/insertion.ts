/**
 * Placing a court in a player's personal list (docs/specs/ranking.md section 2).
 *
 * The list is ordered best first. A new court is compared with the middle of the
 * remaining range, then the range halves: at most ceil(log2(n + 1)) questions.
 * "About the same" places it directly below the court it tied with. Skipping
 * leaves the list unchanged and the court unranked.
 */

export type Verdict = "better" | "worse" | "same";

export type Insertion = {
  /** The list without the candidate, best first. */
  readonly list: readonly string[];
  readonly candidate: string;
  /** Search range [lo, hi) in `list`. */
  readonly lo: number;
  readonly hi: number;
  readonly asked: number;
  /** Final index in the new list, or null while placing or when skipped. */
  readonly position: number | null;
  readonly skipped: boolean;
};

export function maxQuestions(listLength: number): number {
  return listLength <= 0 ? 0 : Math.ceil(Math.log2(listLength + 1));
}

/** Starts placing `candidate`. A court already in the list is taken out and placed again. */
export function startInsertion(
  list: readonly string[],
  candidate: string,
): Insertion {
  const rest = list.filter((id) => id !== candidate);
  return {
    list: rest,
    candidate,
    lo: 0,
    hi: rest.length,
    asked: 0,
    position: rest.length === 0 ? 0 : null,
    skipped: false,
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
  if (verdict === "same") return { ...s, asked, position: mid + 1 };
  const lo = verdict === "worse" ? mid + 1 : s.lo;
  const hi = verdict === "better" ? mid : s.hi;
  return { ...s, asked, lo, hi, position: lo >= hi ? lo : null };
}

export function skip(s: Insertion): Insertion {
  return isDone(s) ? s : { ...s, skipped: true };
}

/** The list after placing, best first. Unchanged (without the candidate) when skipped or unfinished. */
export function resultList(s: Insertion): string[] {
  if (s.position === null) return [...s.list];
  return [
    ...s.list.slice(0, s.position),
    s.candidate,
    ...s.list.slice(s.position),
  ];
}

/** Progress for the header: "3 of about 5". */
export function progress(s: Insertion): { asked: number; about: number } {
  return {
    asked: s.asked,
    about: Math.max(s.asked, maxQuestions(s.list.length)),
  };
}
