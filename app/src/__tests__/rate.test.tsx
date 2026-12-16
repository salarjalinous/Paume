import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import { ResultView } from '@/components/checkin/result-view';
import type { VerifyResponse } from '@/lib/checkin/types';

jest.mock('@/global.css', () => ({}));
jest.mock('@/components/checkin/stamp', () => ({ LusiHicStamp: () => null }));

const mockParams: { value: Record<string, string> } = { value: {} };
const mockBack = jest.fn();
const mockReplace = jest.fn();
jest.mock('expo-router', () => ({
  useLocalSearchParams: () => mockParams.value,
  useRouter: () => ({ back: mockBack, replace: mockReplace, push: jest.fn() }),
}));
const mockStore: Record<string, string> = {};
jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    getItem: async (k: string) => mockStore[k] ?? null,
    setItem: async (k: string, v: string) => {
      mockStore[k] = v;
    },
    removeItem: async (k: string) => {
      delete mockStore[k];
    },
  },
}));
const mockRate = jest.fn();
jest.mock('@/lib/ratings/api', () => ({ rateCourt: (...a: unknown[]) => mockRate(...a) }));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

// eslint-disable-next-line @typescript-eslint/no-require-imports
const RateScreen = require('@/app/rate/[checkinId]').default as () => React.JSX.Element;

const verified: VerifyResponse = {
  checkin_id: 'ck1',
  status: 'verified',
  score: 0.92,
  reasons: [],
  court: { id: 'sample-mccarren', name: 'McCarren Park tennis courts' },
  played_on: '2026-06-13',
  points: 35,
  new_court: true,
  scores_points: true,
  repeat: false,
};

describe('check-in result', () => {
  it('offers Rate this court after a verified check-in', async () => {
    const onRate = jest.fn();
    await render(
      <ResultView
        state={{ kind: 'done', result: verified }}
        username="salar"
        onDone={() => {}}
        onRetry={() => {}}
        onRate={onRate}
      />,
    );
    expect(screen.getByText(/salar played here/)).toBeTruthy();
    // A new player meets "lusi hic" here first, so it is glossed in plain words.
    expect(screen.getByTestId('checkin-gloss')).toHaveTextContent(/lusi hic is Latin: .salar played here./);
    await fireEvent.press(screen.getByTestId('checkin-rate'));
    expect(onRate).toHaveBeenCalledWith('ck1', 'sample-mccarren');
  });

  it('does not offer a rating while pending (Rule 3)', async () => {
    await render(
      <ResultView
        state={{ kind: 'done', result: { ...verified, status: 'pending' } }}
        username="salar"
        onDone={() => {}}
        onRetry={() => {}}
        onRate={() => {}}
      />,
    );
    expect(screen.queryByTestId('checkin-rate')).toBeNull();
    expect(screen.getByTestId('checkin-finish')).toBeTruthy();
  });

  it('shows the free-courts report only when reporting is live', async () => {
    const onReportFree = jest.fn();
    const { rerender } = await render(
      <ResultView state={{ kind: 'done', result: verified }} username={null} onDone={() => {}} onRetry={() => {}} />,
    );
    expect(screen.queryByTestId('checkin-free-report')).toBeNull();
    await rerender(
      <ResultView
        state={{ kind: 'done', result: verified }}
        username={null}
        onDone={() => {}}
        onRetry={() => {}}
        onReportFree={onReportFree}
      />,
    );
    await fireEvent.press(screen.getByTestId('checkin-free-some'));
    expect(onReportFree).toHaveBeenCalledWith('some');
  });
});

describe('rating screen', () => {
  beforeEach(() => {
    mockRate.mockReset();
    mockBack.mockReset();
    mockReplace.mockReset();
  });

  it('asks only the meters that fit the court and saves the answers', async () => {
    mockParams.value = { checkinId: 'ck1', courtId: 'sample-mccarren', at: '2026-06-13T14:00:00-04:00' };
    mockRate.mockResolvedValue({ ok: true });
    await render(<RateScreen />);
    expect(screen.getByText(/How was McCarren Park tennis courts today\?/)).toBeTruthy();
    // Outdoor, daytime: wind and shade are asked, lighting is not.
    expect(screen.getByTestId('meter-Wind-3')).toBeTruthy();
    expect(screen.queryByTestId('meter-Lighting-3')).toBeNull();
    expect(screen.getByTestId('rate-save')).toHaveProp('accessibilityState', { disabled: true });
    await fireEvent.press(screen.getByTestId('meter-Surface-4'));
    await fireEvent.press(screen.getByTestId('rate-wait-under_15'));
    await fireEvent.press(screen.getByTestId('rate-amenity-water'));
    await fireEvent.press(screen.getByTestId('rate-save'));
    await waitFor(() =>
      expect(mockReplace).toHaveBeenCalledWith({ pathname: '/rank/[courtId]', params: { courtId: 'sample-mccarren' } }),
    );
    expect(mockRate).toHaveBeenCalledWith('ck1', { wait: 'under_15', surface: 4, amenities: { water: true } });
  });

  it('says so when ratings are not open yet', async () => {
    mockParams.value = { checkinId: 'ck1', courtId: 'sample-mccarren' };
    mockRate.mockResolvedValue({ ok: false, reason: 'unavailable', message: 'Ratings open soon. Thanks for trying.' });
    await render(<RateScreen />);
    await fireEvent.press(screen.getByTestId('meter-Surface-2'));
    await fireEvent.press(screen.getByTestId('rate-save'));
    expect(await screen.findByTestId('rate-message')).toHaveTextContent('Ratings open soon. Thanks for trying.');
    expect(mockReplace).not.toHaveBeenCalled();
  });
});

describe('ranking screen', () => {
  it('places a new court with a few pairwise questions and saves the list', async () => {
    mockStore['paume.ranking.v1'] = JSON.stringify([
      'sample-riverside-96',
      'sample-central-park-tennis-center',
      'sample-fort-greene',
    ]);
    mockParams.value = { courtId: 'sample-mccarren' };
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const RankScreen = require('@/app/rank/[courtId]').default as () => React.JSX.Element;
    await render(<RankScreen />);
    expect(await screen.findByText('Which court did you like more?')).toBeTruthy();
    // Middle of three is asked first; worse, then better, lands it third.
    await fireEvent.press(screen.getByTestId('rank-pick-other'));
    expect(screen.queryByTestId('rank-done-towel', { includeHiddenElements: true })).toBeNull();
    await fireEvent.press(screen.getByTestId('rank-pick-new'));
    expect(await screen.findByText('#3 on your list')).toBeTruthy();
    // Towel over the net: the drawing waits for the end of the session.
    expect(screen.getByTestId('rank-done-towel', { includeHiddenElements: true })).toBeTruthy();
    await waitFor(() =>
      expect(JSON.parse(mockStore['paume.ranking.v1'])).toEqual([
        'sample-riverside-96',
        'sample-central-park-tennis-center',
        'sample-mccarren',
        'sample-fort-greene',
      ]),
    );
  });

  it('never asks about a court with no known name, and keeps it in the list', async () => {
    mockStore['paume.ranking.v1'] = JSON.stringify(['sample-riverside-96', 'no-longer-public', 'sample-fort-greene']);
    mockParams.value = { courtId: 'sample-mccarren' };
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const RankScreen = require('@/app/rank/[courtId]').default as () => React.JSX.Element;
    await render(<RankScreen />);
    expect(await screen.findByText('Which court did you like more?')).toBeTruthy();
    // Of the two named courts, the second is asked first.
    expect(screen.getByTestId('rank-pick-other')).toHaveTextContent(/Fort Greene/);
    await fireEvent.press(screen.getByTestId('rank-pick-new'));
    expect(screen.getByTestId('rank-pick-other')).toHaveTextContent(/Riverside/);
    await fireEvent.press(screen.getByTestId('rank-pick-other'));
    expect(await screen.findByText('#2 on your list')).toBeTruthy();
    await waitFor(() =>
      expect(JSON.parse(mockStore['paume.ranking.v1'])).toEqual([
        'sample-riverside-96',
        'sample-mccarren',
        'no-longer-public',
        'sample-fort-greene',
      ]),
    );
  });

  it('skipping leaves the court unranked', async () => {
    mockStore['paume.ranking.v1'] = JSON.stringify(['sample-riverside-96']);
    mockParams.value = { courtId: 'sample-mccarren' };
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const RankScreen = require('@/app/rank/[courtId]').default as () => React.JSX.Element;
    await render(<RankScreen />);
    await fireEvent.press(await screen.findByTestId('rank-skip'));
    expect(screen.getByText('Left unranked for now')).toBeTruthy();
    expect(screen.getByTestId('rank-done-towel', { includeHiddenElements: true })).toBeTruthy();
    expect(JSON.parse(mockStore['paume.ranking.v1'])).toEqual(['sample-riverside-96']);
  });
});
