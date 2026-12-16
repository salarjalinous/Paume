import type { MyCheckin } from '@/lib/checkin/mine';
import {
  computeGoals,
  goalCelebration,
  goalSurfaces,
  isBubble,
  isNightSession,
  newlyDone,
  normalizeBorough,
  winterOf,
  type Goal,
  type GoalId,
} from '@/lib/goals/goals';

jest.mock('@/lib/supabase', () => ({ getSupabase: () => null }));

let n = 0;
function ck(extra: Partial<MyCheckin> = {}): MyCheckin {
  n++;
  return {
    id: `k${n}`,
    courtId: `c${n}`,
    courtName: `Court ${n}`,
    surfaces: ['hard'],
    borough: 'Manhattan',
    indoor: false,
    lit: false,
    access: 'public',
    seasonOpenMd: null,
    playedOn: '2026-12-10',
    checkedInAt: new Date('2026-12-10T15:00:00-05:00'),
    status: 'verified',
    hidden: false,
    ...extra,
  };
}

const NOW = new Date('2026-12-16T17:00:00Z');
const goal = (goals: Goal[], id: GoalId) => goals.find((g) => g.id === id)!;

beforeEach(() => {
  n = 0;
});

describe('venues are counted once', () => {
  it('a park and the bubble over it are one venue, and repeat visits do not add', () => {
    const goals = computeGoals(
      [
        ck({ courtId: 'outdoor', venueId: 'v1' }),
        ck({
          courtId: 'bubble',
          venueId: 'v1',
          indoor: true,
          seasonOpenMd: 1015,
        }),
        ck({ courtId: 'lone' }),
        ck({ courtId: 'lone' }),
      ],
      NOW,
    );
    expect(goal(goals, 'venues')).toMatchObject({ n: 2, of: 10, done: false });
  });

  it('ten different venues complete the goal; pending and court-less check-ins never count', () => {
    const ten = Array.from({ length: 10 }, () => ck());
    expect(goal(computeGoals(ten, NOW), 'venues')).toMatchObject({
      n: 10,
      done: true,
    });
    const nine = [...ten.slice(0, 9), ck({ status: 'pending' }), ck({ courtId: null })];
    expect(goal(computeGoals(nine, NOW), 'venues')).toMatchObject({
      n: 9,
      done: false,
    });
  });
});

describe('boroughs', () => {
  it('reads borough names loosely and says which are left, the Bronx in a sentence', () => {
    expect(normalizeBorough('The Bronx')).toBe('Bronx');
    expect(normalizeBorough(' staten island ')).toBe('Staten Island');
    expect(normalizeBorough('Hoboken')).toBeNull();
    const goals = computeGoals([ck({ borough: 'Manhattan' }), ck({ borough: 'Brooklyn' })], NOW);
    expect(goal(goals, 'boroughs')).toMatchObject({
      n: 2,
      of: 5,
      done: false,
      detail: 'Queens, the Bronx and Staten Island to go',
    });
  });

  it('all five complete it', () => {
    const all = ['Manhattan', 'Brooklyn', 'Queens', 'Bronx', 'Staten Island'].map((borough) => ck({ borough }));
    expect(goal(computeGoals(all, NOW), 'boroughs')).toMatchObject({
      n: 5,
      done: true,
    });
  });
});

describe('surfaces', () => {
  it('groups surfaces into families; carpet or any indoor court fills the fourth', () => {
    expect(goalSurfaces({ surfaces: ['green_clay'], indoor: false })).toEqual(['clay']);
    expect(goalSurfaces({ surfaces: ['artificial_grass'], indoor: null })).toEqual(['grass']);
    expect(goalSurfaces({ surfaces: ['carpet'], indoor: false })).toEqual(['indoor']);
    expect(goalSurfaces({ surfaces: ['hard'], indoor: true })).toEqual(['hard', 'indoor']);
    const goals = computeGoals([ck({ surfaces: ['hard'] }), ck({ surfaces: ['clay'] })], NOW);
    expect(goal(goals, 'surfaces')).toMatchObject({
      n: 2,
      of: 4,
      detail: 'Still to play: grass and an indoor or carpet court',
    });
    const all = computeGoals(
      [ck({ surfaces: ['hard'] }), ck({ surfaces: ['clay'] }), ck({ surfaces: ['grass'] }), ck({ indoor: true })],
      NOW,
    );
    expect(goal(all, 'surfaces')).toMatchObject({ n: 4, done: true });
  });
});

describe('bubbles in one winter', () => {
  const bubble = (venueId: string, playedOn: string) =>
    ck({
      courtId: `${venueId}-bubble`,
      venueId,
      indoor: true,
      seasonOpenMd: 1015,
      playedOn,
    });

  it('the winter runs October 1 to April 30, keyed by the year it starts', () => {
    expect(winterOf('2026-10-01')).toBe(2026);
    expect(winterOf('2027-04-30')).toBe(2026);
    expect(winterOf('2027-05-01')).toBeNull();
    expect(winterOf('2026-09-30')).toBeNull();
    expect(winterOf('nonsense')).toBeNull();
  });

  it('a bubble is an indoor row with a season; year-round indoor courts are not bubbles', () => {
    expect(isBubble({ indoor: true, seasonOpenMd: 1015 })).toBe(true);
    expect(isBubble({ indoor: true, seasonOpenMd: null })).toBe(false);
    expect(isBubble({ indoor: false, seasonOpenMd: 407 })).toBe(false);
  });

  it('three different bubbles in the same winter complete it; the same bubble twice counts once', () => {
    const two = [bubble('v1', '2026-11-02'), bubble('v1', '2026-12-01'), bubble('v2', '2027-01-10')];
    expect(goal(computeGoals(two, NOW), 'bubbles')).toMatchObject({
      n: 2,
      done: false,
    });
    const three = [...two, bubble('v3', '2027-03-20')];
    expect(goal(computeGoals(three, NOW), 'bubbles')).toMatchObject({
      n: 3,
      done: true,
      detail: 'Done in the winter of 2026 to 2027',
    });
  });

  it('bubbles across two winters do not add up', () => {
    const split = [bubble('v1', '2026-03-01'), bubble('v2', '2026-04-15'), bubble('v3', '2026-11-20')];
    const goals = computeGoals(split, NOW);
    // Two in the winter of 2025, one this winter: this winter's count shows.
    expect(goal(goals, 'bubbles')).toMatchObject({
      n: 1,
      done: false,
      detail: 'This winter, through April 30',
    });
    expect(goal(computeGoals(split, new Date('2026-07-01T16:00:00Z')), 'bubbles')).toMatchObject({
      n: 0,
      detail: 'Bubbles go up in the fall',
    });
  });
});

describe('night session', () => {
  it('needs an outdoor lit court after sunset or before sunrise in New York', () => {
    const evening = new Date('2026-06-20T21:30:00-04:00');
    const afternoon = new Date('2026-06-20T17:00:00-04:00');
    expect(isNightSession({ lit: true, indoor: false, checkedInAt: evening })).toBe(true);
    expect(
      isNightSession({
        lit: true,
        indoor: false,
        checkedInAt: new Date('2026-06-21T05:00:00-04:00'),
      }),
    ).toBe(true);
    expect(isNightSession({ lit: true, indoor: false, checkedInAt: afternoon })).toBe(false);
    expect(isNightSession({ lit: false, indoor: false, checkedInAt: evening })).toBe(false);
    expect(isNightSession({ lit: null, indoor: false, checkedInAt: evening })).toBe(false);
    // Every indoor court is lit: indoors after dark is not a night session.
    expect(isNightSession({ lit: true, indoor: true, checkedInAt: evening })).toBe(false);
    expect(goal(computeGoals([ck({ lit: true, checkedInAt: evening })], NOW), 'night')).toMatchObject({ done: true });
  });

  it('a pending night check-in does not count', () => {
    const c = ck({
      lit: true,
      checkedInAt: new Date('2026-06-20T21:30:00-04:00'),
      status: 'pending',
    });
    expect(goal(computeGoals([c], NOW), 'night').done).toBe(false);
  });
});

describe('permit court and members club', () => {
  it('a permit court and a members club each complete their goal', () => {
    const goals = computeGoals([ck({ access: 'permit' }), ck({ access: 'members' })], NOW);
    expect(goal(goals, 'permit').done).toBe(true);
    expect(goal(goals, 'club').done).toBe(true);
    const none = computeGoals([ck({ access: 'pay_and_play' })], NOW);
    expect(goal(none, 'permit').done).toBe(false);
    expect(goal(none, 'club').done).toBe(false);
  });
});

describe('a brand new player and the check-in line', () => {
  it('starts with every goal at zero, in Stadium order', () => {
    const goals = computeGoals([], NOW);
    expect(goals.map((g) => g.id)).toEqual(['boroughs', 'surfaces', 'venues', 'bubbles', 'night', 'permit', 'club']);
    expect(goals.every((g) => g.n === 0 && !g.done)).toBe(true);
  });

  it('names the goal a check-in completes in the stamp voice, once', () => {
    const four = ['Manhattan', 'Brooklyn', 'Queens', 'Bronx'].map((borough) => ck({ borough }));
    const before = computeGoals(four, NOW);
    const after = computeGoals([...four, ck({ borough: 'Staten Island' })], NOW);
    expect(newlyDone(before, after)).toEqual(['boroughs']);
    expect(goalCelebration(before, after)).toBe('All five boroughs. lusi hic, everywhere.');
    expect(goalCelebration(after, after)).toBeNull();
  });
});
