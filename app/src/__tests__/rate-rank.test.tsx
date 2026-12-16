import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Alert, Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { ScoreFigure } from '@/components/court/score-figure';
import { RankLater } from '@/components/ranking/rank-later';
import { closedNow, EditableRankRow, TopCourtRow } from '@/components/ranking/ranked-rows';
import { MeterBar } from '@/components/ratings/meter-bar';
import { groupLine, RatingsTrust, spreadLabel } from '@/components/ratings/ratings-trust';
import { SAMPLE_COURTS } from '@/lib/courts/sample-courts';
import type { Court } from '@/lib/courts/types';
import { toRatingTrust } from '@/lib/ratings/trust';

jest.mock('@/global.css', () => ({}));

const mockPush = jest.fn();
jest.mock('expo-router', () => {
  const { useEffect } = jest.requireActual('react');
  return {
    useFocusEffect: (cb: () => void) => useEffect(cb, [cb]),
    router: { push: (...a: unknown[]) => mockPush(...a), navigate: jest.fn() },
    Link: ({ children }: { children: unknown }) => children,
  };
});
const mockSession: { value: unknown } = { value: { user: { id: 'u1' } } };
jest.mock('@/lib/auth/session', () => ({ useSession: () => mockSession.value }));
const mockReport = jest.fn(async () => undefined);
jest.mock('@/lib/ratings/trust', () => ({
  ...jest.requireActual('@/lib/ratings/trust'),
  reportRatings: (...a: unknown[]) => (mockReport as (...x: unknown[]) => unknown)(...a),
}));
const mockList: { value: string[] | null } = { value: [] };
jest.mock('@/lib/ranking/use-my-ranking', () => ({ useMyRanking: () => mockList.value }));
const mockMove = jest.fn();
const mockRemove = jest.fn();
jest.mock('@/lib/ranking/store', () => ({
  moveRankedCourt: (...a: unknown[]) => mockMove(...a),
  removeRankedCourt: (...a: unknown[]) => mockRemove(...a),
}));
const mockTop: { value: unknown[] } = { value: [] };
jest.mock('@/lib/ranking/top', () => ({ loadTopCourts: async () => mockTop.value }));
jest.mock('@/lib/data/use-refresh', () => ({ useRefreshOnFocus: () => {} }));

const METRICS = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
const DEC = new Date('2026-12-16T15:00:00-05:00');
const court = (id: string, over: Partial<Court> = {}): Court => ({
  ...(SAMPLE_COURTS.find((c) => c.id === 'sample-mccarren') as Court),
  id,
  name: `Court ${id}`,
  ...over,
});
const mockCourts = new Map<string, Court>();
jest.mock('@/hooks/use-courts', () => ({
  useCourts: () => ({ get: (id: string) => mockCourts.get(id) ?? null, loading: false, failed: false, retry: () => {} }),
}));

// eslint-disable-next-line @typescript-eslint/no-require-imports
const RankedScreen = require('@/app/(tabs)/ranked').default as () => React.JSX.Element;

beforeEach(() => {
  mockPush.mockReset();
  mockReport.mockClear();
  mockMove.mockReset();
  mockRemove.mockReset();
  mockCourts.clear();
  mockSession.value = { user: { id: 'u1' } };
});

describe('score labels (Rule 2)', () => {
  it('labels the overall score as players’ preference with its scale and count', async () => {
    await render(<ScoreFigure score={7.14} n={102} lastRatedAt={null} />);
    expect(screen.getByText("Players' preference")).toBeTruthy();
    expect(screen.getByText(/7\.1 of 10 from head-to-head picks by 102 players/)).toBeTruthy();
  });

  it('the small figure says "of 10" and the count, and reads the whole line aloud', async () => {
    await render(<ScoreFigure score={8.2} n={30} lastRatedAt={null} size="small" />);
    expect(screen.getByText('of 10, 30 players')).toBeTruthy();
    expect(screen.getByLabelText("Players' preference 8.2 of 10 from head-to-head picks by 30 players")).toBeTruthy();
  });

  it('meters read "of 5" with how many players', async () => {
    await render(<MeterBar mode="read" label="Nets and lines" value={3.84} n={7} />);
    expect(screen.getByText('3.8 of 5 from 7 players')).toBeTruthy();
  });
});

describe('trust layer on a court’s ratings', () => {
  const trust = toRatingTrust({
    distribution: [{ id: 'surface', n: 8, counts: [0, 4, 1, 0, 3] }],
    regulars: { players: 3, meters: [{ id: 'surface', mean: 4.6, n: 3 }] },
    first_visits: { players: 4, meters: [{ id: 'surface', mean: 2.1, n: 4 }] },
    regular_visits: 3,
  });

  it('folds the spread and regulars away until asked, then shows them with counts', async () => {
    await render(<RatingsTrust trust={trust} courtId="c1" courtName="Sutton East" />);
    expect(screen.queryByTestId('ratings-trust-body')).toBeNull();
    await fireEvent.press(screen.getByTestId('ratings-trust-toggle'));
    expect(screen.getByLabelText('Surface, 8 players: 3 players chose 5, 1 chose 3, 4 chose 2')).toBeTruthy();
    expect(screen.getByTestId('ratings-regulars')).toHaveTextContent(
      /Regulars have 3 visits or more \(3 players\); first visits are 4 players\./,
    );
    expect(screen.getByTestId('ratings-regulars-surface')).toHaveTextContent('Surface: regulars 4.6, first visits 2.1 of 5');
  });

  it('with one group only, says which group and how many players', () => {
    expect(groupLine('First visits', null, trust.firstVisits!)).toBe('First visits (4 players) say surface 2.1 of 5 from 4');
    expect(spreadLabel(trust.spread[0])).toMatch(/^Surface, 8 players/);
  });

  it('reports the court’s ratings with a reason, and thanks the player', async () => {
    const spy = jest.spyOn(Alert, 'alert').mockImplementation((_t, _m, buttons) => buttons?.[1]?.onPress?.());
    const os = Platform.OS;
    Platform.OS = 'android';
    await render(<RatingsTrust trust={trust} courtId="c1" courtName="Sutton East" />);
    await fireEvent.press(screen.getByTestId('ratings-report'));
    await waitFor(() => expect(mockReport).toHaveBeenCalledWith('c1', 'Sutton East', 'spam'));
    expect(await screen.findByTestId('ratings-reported')).toHaveTextContent(/We aim to review reports within 24 hours, safety reports first\. If you are in danger, call 911\./);
    Platform.OS = os;
    spy.mockRestore();
  });

  it('sends a signed-out player to sign in first, and shows no toggle without figures', async () => {
    mockSession.value = null;
    await render(<RatingsTrust trust={toRatingTrust(null)} courtId="c1" courtName="Sutton East" />);
    expect(screen.queryByTestId('ratings-trust-toggle')).toBeNull();
    await fireEvent.press(screen.getByTestId('ratings-report'));
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/sign-in', params: { next: 'court' } });
    expect(mockReport).not.toHaveBeenCalled();
  });
});

describe('winter top list', () => {
  const top = { courtId: 'r', name: 'Riverside Clay', surfaces: ['clay' as const], borough: 'Manhattan', score: 8.6, players: 40 };

  it('grays out and labels a court out of season now', async () => {
    const out = court('r', { inSeason: false, seasonOpenMd: 407, seasonCloseMd: 1118 });
    expect(closedNow(out)).toBe(true);
    await render(<TopCourtRow rank={1} top={top} court={out} now={DEC} />);
    expect(screen.getByTestId('ranked-top-r-closed')).toHaveTextContent('Closed for the season, reopens Apr 7');
    expect(screen.getByLabelText(/Riverside Clay\. 8\.6 of 10 from head-to-head picks by 40 players, Manhattan\. Closed for the season/)).toBeTruthy();
  });

  it('labels a closed court, and leaves an open one plain', async () => {
    await render(<TopCourtRow rank={2} top={top} court={court('r', { status: 'closed' })} now={DEC} />);
    expect(screen.getByTestId('ranked-top-r-closed')).toHaveTextContent('Closed');
    expect(closedNow(court('o', { status: 'open', inSeason: true }))).toBe(false);
    expect(closedNow(null)).toBe(false);
  });
});

describe('editing your list', () => {
  it('rows move, place again and remove, with the first and last moves disabled', async () => {
    const onMove = jest.fn();
    const onRerank = jest.fn();
    const onRemove = jest.fn();
    await render(
      <EditableRankRow
        rank={1}
        name="Sutton East"
        surface="clay"
        first
        last={false}
        busy={false}
        onMove={onMove}
        onRerank={onRerank}
        onRemove={onRemove}
        testID="row"
      />,
    );
    expect(screen.getByLabelText('Move Sutton East up')).toHaveProp('accessibilityState', { disabled: true });
    await fireEvent.press(screen.getByLabelText('Move Sutton East down'));
    expect(onMove).toHaveBeenCalledWith(1);
    await fireEvent.press(screen.getByTestId('row-rerank'));
    expect(onRerank).toHaveBeenCalled();
    await fireEvent.press(screen.getByLabelText('Remove Sutton East from your list'));
    expect(onRemove).toHaveBeenCalled();
  });

  it('Ranked edits through the server and says so when an edit fails', async () => {
    mockList.value = ['a', 'b'];
    mockCourts.set('a', court('a'));
    mockCourts.set('b', court('b'));
    mockMove.mockResolvedValueOnce({ ok: false, message: 'Too many changes to your list. Try again later.' });
    mockRemove.mockResolvedValueOnce({ ok: true, list: ['a'] });
    await render(
      <SafeAreaProvider initialMetrics={METRICS}>
        <RankedScreen />
      </SafeAreaProvider>,
    );
    await fireEvent.press(screen.getByTestId('ranked-edit-toggle'));
    await fireEvent.press(screen.getByTestId('ranked-edit-b-up'));
    expect(mockMove).toHaveBeenCalledWith('b', -1);
    expect(await screen.findByTestId('ranked-edit-message')).toHaveTextContent('Too many changes to your list. Try again later.');

    const spy = jest.spyOn(Alert, 'alert').mockImplementation((_t, _m, buttons) => buttons?.[1]?.onPress?.());
    await fireEvent.press(screen.getByTestId('ranked-edit-b-remove'));
    expect(spy.mock.calls[0][0]).toBe('Take Court b off your list?');
    await waitFor(() => expect(mockRemove).toHaveBeenCalledWith('b'));
    spy.mockRestore();

    await fireEvent.press(screen.getByTestId('ranked-edit-a-rerank'));
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/rank/[courtId]', params: { courtId: 'a' } });
    await fireEvent.press(screen.getByTestId('ranked-edit-toggle'));
    expect(screen.queryByTestId('ranked-edit-a-up')).toBeNull();
    mockList.value = [];
  });

  it('Ranked grays out top courts closed for the season and links how scores work', async () => {
    mockList.value = [];
    mockTop.value = [
      { courtId: 'r', name: 'Riverside Clay', surfaces: ['clay'], borough: 'Manhattan', score: 8.6, players: 40 },
      { courtId: 'i', name: 'Sutton East', surfaces: ['clay'], borough: 'Manhattan', score: 8.1, players: 30 },
    ];
    mockCourts.set('r', court('r', { inSeason: false, seasonOpenMd: 407, seasonCloseMd: 1118 }));
    mockCourts.set('i', court('i', { inSeason: true, status: 'open', indoor: true }));
    await render(
      <SafeAreaProvider initialMetrics={METRICS}>
        <RankedScreen />
      </SafeAreaProvider>,
    );
    expect(await screen.findByTestId('ranked-top-r-closed')).toHaveTextContent(/Closed for the season/);
    expect(screen.queryByTestId('ranked-top-i-closed')).toBeNull();
    await fireEvent.press(screen.getByTestId('ranked-scores-help'));
    expect(mockPush).toHaveBeenCalledWith('/scores');
    mockTop.value = [];
  });
});

describe('Rank later on Stadium', () => {
  it('opens the head-to-head questions or sets a court aside', async () => {
    const onRank = jest.fn();
    const onSetAside = jest.fn();
    await render(
      <RankLater
        courts={[{ courtId: 'c1', courtName: 'Sutton East', playedOn: '2026-12-14' }]}
        onRank={onRank}
        onSetAside={onSetAside}
        now={DEC}
      />,
    );
    expect(screen.getByTestId('rank-later-c1')).toHaveTextContent(/Played 2 days ago\. Rank it against your courts/);
    await fireEvent.press(screen.getByLabelText('Rank Sutton East against your courts'));
    expect(onRank).toHaveBeenCalledWith('c1');
    await fireEvent.press(screen.getByTestId('rank-later-c1-not-now'));
    expect(onSetAside).toHaveBeenCalledWith('c1');
  });

  it('renders nothing when every played court is ranked', async () => {
    await render(<RankLater courts={[]} onRank={() => {}} onSetAside={() => {}} />);
    expect(screen.queryByTestId('profile-rank-later')).toBeNull();
  });
});
