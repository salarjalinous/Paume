import {
  answer,
  isDone,
  maxQuestions,
  nextOpponent,
  progress,
  resultList,
  skip,
  startInsertion,
  type Verdict,
} from "@/lib/ranking/insertion";

/** Places `candidate` using a hidden true order (lower index is better). */
function place(list: string[], candidate: string, truth: string[]) {
  let s = startInsertion(list, candidate);
  while (!isDone(s)) {
    const opp = nextOpponent(s)!;
    const v: Verdict =
      truth.indexOf(candidate) < truth.indexOf(opp) ? "better" : "worse";
    s = answer(s, v);
  }
  return s;
}

describe("ranking insertion", () => {
  it("places the first court without questions", () => {
    const s = startInsertion([], "a");
    expect(isDone(s)).toBe(true);
    expect(nextOpponent(s)).toBeNull();
    expect(resultList(s)).toEqual(["a"]);
  });

  it("asks at most ceil(log2(n + 1)) questions and lands in the true position", () => {
    const truth = ["c0", "c1", "c2", "c3", "c4", "c5", "c6", "c7"];
    for (let k = 0; k < truth.length; k++) {
      const candidate = truth[k];
      const list = truth.filter((id) => id !== candidate);
      const s = place(list, candidate, truth);
      expect(s.asked).toBeLessThanOrEqual(maxQuestions(list.length));
      expect(resultList(s)).toEqual(truth);
    }
  });

  it("three questions place a court among seven", () => {
    expect(maxQuestions(7)).toBe(3);
    expect(maxQuestions(0)).toBe(0);
    expect(maxQuestions(1)).toBe(1);
  });

  it("a tie goes directly below the court it tied with", () => {
    let s = startInsertion(["a", "b", "c"], "x");
    expect(nextOpponent(s)).toBe("b");
    s = answer(s, "same");
    expect(resultList(s)).toEqual(["a", "b", "x", "c"]);
  });

  it("skipping leaves the list unchanged and the court unranked", () => {
    const s = skip(startInsertion(["a", "b"], "x"));
    expect(isDone(s)).toBe(true);
    expect(s.position).toBeNull();
    expect(resultList(s)).toEqual(["a", "b"]);
  });

  it("re-placing a court already in the list moves it", () => {
    let s = startInsertion(["a", "b", "c"], "c");
    expect(s.list).toEqual(["a", "b"]);
    s = answer(s, "better");
    s = answer(s, "better");
    expect(resultList(s)).toEqual(["c", "a", "b"]);
  });

  it("answers after done change nothing", () => {
    const s = answer(startInsertion(["a"], "x"), "better");
    expect(answer(s, "worse")).toBe(s);
    expect(skip(s)).toBe(s);
  });

  it("reports progress as asked of about max", () => {
    const s = answer(
      startInsertion(["a", "b", "c", "d", "e", "f", "g"], "x"),
      "worse",
    );
    expect(progress(s)).toEqual({ asked: 1, about: 3 });
  });
});
