import type { MyCheckin } from '@/lib/checkin/mine';
import { hitLogErrorMessage } from '@/lib/hitlog/api';
import {
  draftFromLog,
  draftProblem,
  EMPTY_DRAFT,
  hitLogLine,
  isEmptyDraft,
  isFirstName,
  mutualFriends,
  partnerLimit,
  partnerLine,
  partnerStats,
  rowToHitLog,
  type HitLog,
} from '@/lib/hitlog/hitlog';
import { countsForPassport, pageCountLine, passportPages, passportSummary } from '@/lib/passport/passport';
import { canShareMostPlayed, longestWeekRun, reviewFigures, reviewYears, yearReview } from '@/lib/year/review';

const checkin = (id: string, over: Partial<MyCheckin> = {}): MyCheckin => ({
  id,
  courtId: `court-${id}`,
  courtName: `Court ${id}`,
  venueId: null,
  venueName: null,
  surfaces: ['hard'],
  borough: 'Brooklyn',
  indoor: false,
  lit: false,
  access: 'public',
  seasonOpenMd: null,
  seasonCloseMd: null,
  reasons: [],
  playedOn: '2026-06-01',
  checkedInAt: new Date('2026-06-01T14:00:00Z'),
  status: 'verified',
  hidden: false,
  ...over,
});

const log = (checkinId: string, over: Partial<HitLog> = {}): HitLog => ({
  checkinId,
  format: null,
  score: null,
  notes: null,
  partners: [],
  names: [],
  ...over,
});

describe('hit log', () => {
  it('reads rows, ignoring an unknown format', () => {
    expect(
      rowToHitLog({ checkin_id: 'k', format: 'mixed', score: '6-4', notes: null, partner_names: null, partners: null }),
    ).toEqual({ checkinId: 'k', format: null, score: '6-4', notes: null, partners: [], names: [] });
    expect(rowToHitLog({ checkin_id: 'k', format: 'doubles', score: null, notes: 'n', partner_names: ['Sam'], partners: ['ana'] }))
      .toMatchObject({ format: 'doubles', partners: ['ana'], names: ['Sam'] });
  });

  it('takes first names only, like the server', () => {
    expect(isFirstName('Sam')).toBe(true);
    expect(isFirstName('Jo-Anne')).toBe(true);
    expect(isFirstName("D'Arcy")).toBe(true);
    expect(isFirstName('Zoë')).toBe(true);
    expect(isFirstName('call 555 0100')).toBe(false);
    expect(isFirstName('@ana')).toBe(false);
    expect(isFirstName('')).toBe(false);
    expect(isFirstName('a'.repeat(31))).toBe(false);
  });

  it('limits partners by format', () => {
    expect(partnerLimit('singles')).toBe(1);
    expect(partnerLimit('doubles')).toBe(3);
    expect(partnerLimit(null)).toBe(3);
    expect(draftProblem({ ...EMPTY_DRAFT, format: 'singles', partners: ['ana'], names: ['Sam'] })).toMatch(/Singles has one/);
    expect(draftProblem({ ...EMPTY_DRAFT, partners: ['a', 'b'], names: ['C', 'D'] })).toMatch(/three other players/);
    expect(draftProblem({ ...EMPTY_DRAFT, names: ['R2D2'] })).toMatch(/first names/);
    expect(draftProblem({ ...EMPTY_DRAFT, score: 'x'.repeat(41) })).toMatch(/40 characters/);
    expect(draftProblem({ ...EMPTY_DRAFT, notes: 'x'.repeat(501) })).toMatch(/500 characters/);
    expect(draftProblem({ ...EMPTY_DRAFT, format: 'doubles', partners: ['ana'], names: ['Sam', 'Jo'] })).toBeNull();
  });

  it('knows an empty draft, and drafts from a saved log', () => {
    expect(isEmptyDraft(EMPTY_DRAFT)).toBe(true);
    expect(isEmptyDraft({ ...EMPTY_DRAFT, score: '  ' })).toBe(true);
    expect(isEmptyDraft({ ...EMPTY_DRAFT, format: 'singles' })).toBe(false);
    expect(draftFromLog(null)).toEqual(EMPTY_DRAFT);
    expect(draftFromLog(log('k', { score: '6-4', partners: ['ana'] }))).toEqual({
      format: null,
      score: '6-4',
      notes: '',
      partners: ['ana'],
      names: [],
    });
  });

  it('writes one quiet line', () => {
    expect(hitLogLine(log('k', { format: 'doubles', partners: ['ana_q'], names: ['Sam', 'Jo'], score: '6-4, 6-3' }))).toBe(
      'Doubles with ana_q, Sam and Jo. 6-4, 6-3',
    );
    expect(hitLogLine(log('k', { format: 'singles' }))).toBe('Singles');
    expect(hitLogLine(log('k', { names: ['Sam'] }))).toBe('With Sam');
    expect(hitLogLine(log('k', { score: '7-5' }))).toBe('7-5');
    expect(hitLogLine(log('k', { notes: 'private thoughts' }))).toBe('Note saved');
  });

  it('counts distinct friends and doubles on verified check-ins only', () => {
    const checkins = [checkin('a'), checkin('b'), checkin('p', { status: 'pending' })];
    const logs = [
      log('a', { format: 'doubles', partners: ['ana', 'ben'], names: ['Sam'] }),
      log('b', { format: 'singles', partners: ['ana'] }),
      log('p', { format: 'doubles', partners: ['cy'] }),
    ];
    // Typed names never count: two Sams cannot be told apart.
    expect(partnerStats(logs, checkins)).toEqual({ playedWith: 2, doubles: 1, singles: 1 });
    expect(partnerLine(2, 1)).toBe('Played with 2 friends, 1 doubles');
    expect(partnerLine(1, 0)).toBe('Played with 1 friend');
    expect(partnerLine(0, 3)).toBe('3 doubles');
  });

  it('offers only friends who follow back', () => {
    expect(
      mutualFriends([
        { username: 'ana', kind: 'following' },
        { username: 'ana', kind: 'follower' },
        { username: 'ben', kind: 'following' },
        { username: 'cy', kind: 'follower' },
        { username: 'dee', kind: 'blocked' },
        { username: 'eve', kind: 'request' },
      ]),
    ).toEqual(['ana']);
  });

  it('turns server errors into words', () => {
    expect(hitLogErrorMessage('partners must be friends who follow you back')).toMatch(/follow you back/);
    expect(hitLogErrorMessage('too many hit_log attempts')).toMatch(/a lot of saves/);
    expect(hitLogErrorMessage('boom')).toMatch(/connection/);
  });
});

describe('year in review', () => {
  const checkins = [
    // 2025: one court, later played again in 2026, so it is not new in 2026.
    checkin('old', { courtId: 'c1', courtName: 'Old Park', playedOn: '2025-09-10' }),
    checkin('a', { courtId: 'c1', courtName: 'Old Park', playedOn: '2026-03-02' }),
    checkin('b', { courtId: 'c1', courtName: 'Old Park', playedOn: '2026-03-09' }),
    checkin('c', { courtId: 'c1', courtName: 'Old Park', playedOn: '2026-03-16' }),
    // A venue: the park and its bubble count once.
    checkin('d', { courtId: 'c2', venueId: 'v1', venueName: 'McCarren', playedOn: '2026-05-04', borough: 'Brooklyn', surfaces: ['clay'] }),
    checkin('e', { courtId: 'c3', venueId: 'v1', venueName: 'McCarren', playedOn: '2026-12-01', indoor: true, access: 'pay_and_play' }),
    checkin('f', { courtId: 'c4', courtName: 'Club', access: 'members', borough: 'The Bronx', playedOn: '2026-07-01' }),
    checkin('pend', { courtId: 'c5', playedOn: '2026-07-02', status: 'pending' }),
  ];

  it('lists years played, newest first', () => {
    expect(reviewYears(checkins)).toEqual([2026, 2025]);
  });

  it('counts runs of Monday weeks', () => {
    expect(longestWeekRun(['2026-03-02', '2026-03-08', '2026-03-09', '2026-03-16', '2026-04-01'])).toBe(3);
    // Sunday Mar 8 and Monday Mar 9 are different weeks.
    expect(longestWeekRun(['2026-03-08', '2026-03-09'])).toBe(2);
    expect(longestWeekRun([])).toBe(0);
  });

  it('sums a calendar year from verified check-ins', () => {
    const logs = [
      log('a', { format: 'doubles', partners: ['ana', 'ben'] }),
      log('b', { format: 'doubles', partners: ['ana'] }),
      log('old', { partners: ['zed'] }),
      log('pend', { partners: ['cy'] }),
    ];
    const r = yearReview(checkins, logs, 2026);
    expect(r).toMatchObject({
      year: 2026,
      checkins: 6,
      days: 6,
      courts: 3,
      newCourts: 2,
      surfaces: ['hard', 'clay'],
      boroughs: ['Brooklyn', 'Bronx'],
      longestStreak: 3,
      partners: 2,
      doubles: 2,
    });
    expect(r.mostPlayed).toEqual({ name: 'Old Park', days: 3, access: 'public' });
    expect(reviewFigures(r).map((f) => f.value)).toEqual([
      '3 courts',
      '2 new courts',
      '6 days',
      'Brooklyn, Bronx',
      'Hard, clay',
      '3 weeks',
      '2 friends',
      '2 doubles sessions',
    ]);
  });

  it('never offers a members club or school for the card', () => {
    expect(canShareMostPlayed({ mostPlayed: { name: 'x', days: 1, access: 'permit' } })).toBe(true);
    expect(canShareMostPlayed({ mostPlayed: { name: 'x', days: 1, access: 'members' } })).toBe(false);
    expect(canShareMostPlayed({ mostPlayed: { name: 'x', days: 1, access: 'school' } })).toBe(false);
    expect(canShareMostPlayed({ mostPlayed: null })).toBe(false);
    const club = yearReview([checkin('z', { access: 'members', playedOn: '2026-02-02' })], [], 2026);
    expect(canShareMostPlayed(club)).toBe(false);
  });
});

describe('court passport', () => {
  it('counts only fair visits to public, permit and pay and play courts', () => {
    expect(countsForPassport(checkin('a'))).toBe(true);
    expect(countsForPassport(checkin('a', { access: 'permit' }))).toBe(true);
    expect(countsForPassport(checkin('a', { access: 'pay_and_play' }))).toBe(true);
    expect(countsForPassport(checkin('a', { access: 'members' }))).toBe(false);
    expect(countsForPassport(checkin('a', { access: 'school' }))).toBe(false);
    expect(countsForPassport(checkin('a', { access: null }))).toBe(false);
    expect(countsForPassport(checkin('a', { status: 'pending' }))).toBe(false);
    expect(countsForPassport(checkin('a', { courtId: null }))).toBe(false);
    expect(countsForPassport(checkin('a', { borough: 'Hudson' }))).toBe(false);
    // The server marked it closed, out of season, or outside opening hours.
    expect(countsForPassport(checkin('a', { reasons: ['court_not_scoring'] }))).toBe(false);
    expect(countsForPassport(checkin('a', { reasons: ['outside_hours'] }))).toBe(false);
    // Points limits are not about the court: the visit still counts.
    expect(countsForPassport(checkin('a', { reasons: ['daily_court_cap'] }))).toBe(true);
    // Out of season on the day (a Parks court in January), and in season (a bubble across New Year).
    expect(countsForPassport(checkin('a', { seasonOpenMd: 407, seasonCloseMd: 1130, playedOn: '2027-01-14' }))).toBe(false);
    expect(countsForPassport(checkin('a', { seasonOpenMd: 1015, seasonCloseMd: 415, playedOn: '2027-01-14' }))).toBe(true);
  });

  it('makes a page per borough, one stamp per place from its first fair day', () => {
    const pages = passportPages(
      [
        checkin('b2', { courtId: 'bubble', venueId: 'v1', venueName: 'McCarren', playedOn: '2026-12-05', borough: 'Brooklyn' }),
        checkin('b1', { courtId: 'park', venueId: 'v1', venueName: 'McCarren', playedOn: '2026-06-05', borough: 'Brooklyn' }),
        checkin('b0', { courtId: 'park', venueId: 'v1', venueName: 'McCarren', playedOn: '2026-01-05', reasons: ['court_not_scoring'] }),
        checkin('q', { courtId: 'q1', courtName: 'Astoria Park', borough: 'Queens', playedOn: '2026-07-01' }),
        checkin('club', { courtId: 'club', access: 'members', borough: 'Manhattan' }),
        checkin('bx', { courtId: 'bx1', courtName: 'Crotona', borough: 'The Bronx', playedOn: '2026-08-01' }),
      ],
      { Brooklyn: 40, Queens: 30, Bronx: 20 },
    );
    expect(pages.map((p) => p.borough)).toEqual(['Manhattan', 'Brooklyn', 'Queens', 'Bronx', 'Staten Island']);
    const bk = pages[1];
    expect(bk.stamps).toEqual([{ key: 'venue:v1', courtId: 'park', name: 'McCarren', firstOn: '2026-06-05', days: 2 }]);
    expect(pageCountLine(bk)).toBe('1 of 40 places');
    expect(pages[0].stamps).toEqual([]);
    expect(pageCountLine(pages[0])).toBe('0 of 0 places');
    expect(pages[3].stamps[0].name).toBe('Crotona');
    expect(passportSummary(pages)).toBe('3 stamps in 3 boroughs');
    expect(passportSummary(passportPages([]))).toMatch(/No stamps yet/);
    expect(pageCountLine(passportPages([checkin('a')])[1])).toBe('1 place');
  });
});
