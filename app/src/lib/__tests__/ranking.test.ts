import {
  answer,
  isDone,
  maxQuestions,
  comparisons,
  nextOpponent,
  placedAt,
  progress,
  resultList,
  skip,
  startInsertion,
  type Verdict,
} from '@/lib/ranking/insertion';

/** Places `candidate` using a hidden true order (lower index is better). */
function place(list: string[], candidate: string, truth: string[]) {
  let s = startInsertion(list, candidate);
  while (!isDone(s)) {
    const opp = nextOpponent(s)!;
    const v: Verdict = truth.indexOf(candidate) < truth.indexOf(opp) ? 'better' : 'worse';
    s = answer(s, v);
  }
  return s;
}

describe('ranking insertion', () => {
  it('places the first court without questions', () => {
    const s = startInsertion([], 'a');
    expect(isDone(s)).toBe(true);
    expect(nextOpponent(s)).toBeNull();
    expect(resultList(s)).toEqual(['a']);
  });

  it('asks at most ceil(log2(n + 1)) questions and lands in the true position', () => {
    const truth = ['c0', 'c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7'];
    for (let k = 0; k < truth.length; k++) {
      const candidate = truth[k];
      const list = truth.filter((id) => id !== candidate);
      const s = place(list, candidate, truth);
      expect(s.asked).toBeLessThanOrEqual(maxQuestions(list.length));
      expect(resultList(s)).toEqual(truth);
    }
  });

  it('three questions place a court among seven', () => {
    expect(maxQuestions(7)).toBe(3);
    expect(maxQuestions(0)).toBe(0);
    expect(maxQuestions(1)).toBe(1);
  });

  it('a tie goes directly below the court it tied with', () => {
    let s = startInsertion(['a', 'b', 'c'], 'x');
    expect(nextOpponent(s)).toBe('b');
    s = answer(s, 'same');
    expect(resultList(s)).toEqual(['a', 'b', 'x', 'c']);
  });

  it('skipping leaves the list unchanged and the court unranked', () => {
    const s = skip(startInsertion(['a', 'b'], 'x'));
    expect(isDone(s)).toBe(true);
    expect(s.position).toBeNull();
    expect(resultList(s)).toEqual(['a', 'b']);
  });

  it('re-placing a court already in the list moves it', () => {
    let s = startInsertion(['a', 'b', 'c'], 'c');
    expect(s.list).toEqual(['a', 'b']);
    s = answer(s, 'better');
    s = answer(s, 'better');
    expect(resultList(s)).toEqual(['c', 'a', 'b']);
  });

  it('answers after done change nothing', () => {
    const s = answer(startInsertion(['a'], 'x'), 'better');
    expect(answer(s, 'worse')).toBe(s);
    expect(skip(s)).toBe(s);
  });

  it('reports progress as asked of about max', () => {
    const s = answer(startInsertion(['a', 'b', 'c', 'd', 'e', 'f', 'g'], 'x'), 'worse');
    expect(progress(s)).toEqual({ asked: 1, about: 3 });
  });

  describe('courts with no known name', () => {
    const known = (id: string) => !id.startsWith('u');

    it('are never offered as opponents, and keep their places', () => {
      let s = startInsertion(['a', 'u1', 'b', 'u2', 'c'], 'x', known);
      const asked: string[] = [];
      while (!isDone(s)) {
        const opp = nextOpponent(s)!;
        asked.push(opp);
        s = answer(s, opp === 'a' ? 'worse' : 'better');
      }
      expect(asked.every(known)).toBe(true);
      expect(resultList(s)).toEqual(['a', 'x', 'u1', 'b', 'u2', 'c']);
      expect(placedAt(s)).toBe(1);
      expect(comparisons(s).every((c) => known(c.winner) && known(c.loser))).toBe(true);
    });

    it('a court that beats every known court goes above the first known one', () => {
      let s = startInsertion(['u1', 'a', 'b'], 'x', known);
      while (!isDone(s)) s = answer(s, 'better');
      expect(resultList(s)).toEqual(['u1', 'x', 'a', 'b']);
    });

    it('a tie goes directly below the tied court, above unnamed courts after it', () => {
      let s = startInsertion(['a', 'u1', 'b'], 'x', known);
      expect(nextOpponent(s)).toBe('b');
      s = answer(s, 'better');
      expect(nextOpponent(s)).toBe('a');
      s = answer(s, 'same');
      expect(resultList(s)).toEqual(['a', 'x', 'u1', 'b']);
    });

    it('with only unnamed courts, nothing is asked and the court goes last', () => {
      const s = startInsertion(['u1', 'u2'], 'x', known);
      expect(isDone(s)).toBe(true);
      expect(nextOpponent(s)).toBeNull();
      expect(resultList(s)).toEqual(['u1', 'u2', 'x']);
      expect(placedAt(s)).toBe(2);
      expect(comparisons(s)).toEqual([]);
    });

    it('skipping keeps the whole list', () => {
      const s = skip(startInsertion(['a', 'u1'], 'x', known));
      expect(resultList(s)).toEqual(['a', 'u1']);
      expect(placedAt(s)).toBeNull();
    });
  });
});
