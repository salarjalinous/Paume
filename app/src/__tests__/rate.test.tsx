import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import { ResultView } from '@/components/checkin/result-view';
import type { VerifyResponse } from '@/lib/checkin/types';

import { captureAnalytics, expectNoPlace } from './support/analytics';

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
const mockForm = jest.fn();
const mockMine = jest.fn(async (): Promise<unknown> => ({ rating: null, rate: null, rankCourtId: null }));
jest.mock('@/lib/ratings/api', () => ({
  rateCourt: (...a: unknown[]) => mockRate(...a),
  loadRatingForm: (...a: unknown[]) => mockForm(...a),
  loadMyCourtRating: (...a: unknown[]) => (mockMine as (...x: unknown[]) => unknown)(...a),
}));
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
    expect(onRate).toHaveBeenCalledWith('ck1', 'sample-mccarren', null);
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

  it('does not offer a rating after an App Review check-in, and says it earns no points', async () => {
    await render(
      <ResultView
        state={{
          kind: 'done',
          result: { ...verified, reasons: ['review_mode'], points: 0, new_court: false, points_reason: 'review_mode' },
        }}
        username="reviewer"
        onDone={() => {}}
        onRetry={() => {}}
        onRate={() => {}}
      />,
    );
    expect(screen.queryByTestId('checkin-rate')).toBeNull();
    expect(screen.getByText('On your record. App Review accounts earn no points.')).toBeTruthy();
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
    mockForm.mockReset();
    mockForm.mockResolvedValue(null);
    mockMine.mockReset();
    mockMine.mockResolvedValue({ rating: null, rate: null, rankCourtId: null });
  });

  it('starts from your last rating of the same court, never last time\'s wait or wind', async () => {
    mockParams.value = { checkinId: 'ck7', courtId: 'sample-mccarren', at: '2026-06-13T14:00:00-04:00' };
    mockMine.mockResolvedValue({
      rating: {
        courtId: 'sample-mccarren',
        meters: { surface: 2, nets_lines: 4, wind: 1, wait: 'over_45', amenities: { water: true, restrooms: false } },
        ratedOn: '2026-06-01',
      },
      rate: null,
      rankCourtId: null,
    });
    mockRate.mockResolvedValue({ ok: true });
    await render(<RateScreen />);
    expect(await screen.findByTestId('rate-prefilled')).toHaveTextContent(/Filled in from your rating .*Change what was different today\./);
    expect(mockMine).toHaveBeenCalledWith('sample-mccarren');
    expect(screen.getByTestId('meter-Surface-2')).toHaveProp('accessibilityState', { checked: true });
    expect(screen.getByTestId('meter-Wind-1')).toHaveProp('accessibilityState', { checked: false });
    expect(screen.getByTestId('rate-amenity-water')).toHaveProp('accessibilityState', { checked: true });
    // The prefilled answers can be saved as they are, or changed.
    await fireEvent.press(screen.getByTestId('meter-Surface-3'));
    await fireEvent.press(screen.getByTestId('rate-save'));
    await waitFor(() => expect(mockRate).toHaveBeenCalled());
    expect(mockRate).toHaveBeenCalledWith('ck7', {
      surface: 3,
      nets_lines: 4,
      amenities: { water: true, restrooms: false },
    });
  });

  it('never overwrites answers the player already gave', async () => {
    mockParams.value = { checkinId: 'ck8', courtId: 'sample-mccarren', at: '2026-06-13T14:00:00-04:00' };
    let resolve: (v: unknown) => void = () => {};
    mockMine.mockReturnValue(new Promise((r) => (resolve = r)) as never);
    await render(<RateScreen />);
    await fireEvent.press(screen.getByTestId('meter-Surface-5'));
    resolve({ rating: { courtId: 'sample-mccarren', meters: { surface: 1 }, ratedOn: '2026-06-01' }, rate: null, rankCourtId: null });
    await waitFor(() => expect(mockMine).toHaveBeenCalled());
    expect(screen.getByTestId('meter-Surface-5')).toHaveProp('accessibilityState', { checked: true });
    expect(screen.queryByTestId('rate-prefilled')).toBeNull();
  });

  it('does not prefill from a rating of another row of the venue', async () => {
    mockParams.value = { checkinId: 'ck9', courtId: 'sample-mccarren', at: '2026-06-13T14:00:00-04:00' };
    mockMine.mockResolvedValue({
      rating: { courtId: 'the-bubble-over-it', meters: { surface: 1 }, ratedOn: '2026-06-01' },
      rate: null,
      rankCourtId: null,
    });
    await render(<RateScreen />);
    await waitFor(() => expect(mockMine).toHaveBeenCalled());
    expect(screen.queryByTestId('rate-prefilled')).toBeNull();
    expect(screen.getByTestId('meter-Surface-1')).toHaveProp('accessibilityState', { checked: false });
  });

  it('opens from a rate nudge with the check-in id alone: the form names the court', async () => {
    mockParams.value = { checkinId: 'ck9' };
    mockForm.mockResolvedValue({ kind: 'outdoor', access: 'public', lit: false, surfaces: [], courtId: 'sample-mccarren' });
    mockRate.mockResolvedValue({ ok: true });
    await render(<RateScreen />);
    await waitFor(() => expect(screen.getByText('How was McCarren Park tennis courts?')).toBeTruthy());
    expect(mockForm).toHaveBeenCalledWith('ck9');
    await fireEvent.press(screen.getByTestId('rate-skip'));
    expect(mockReplace).toHaveBeenCalledWith({ pathname: '/rank/[courtId]', params: { courtId: 'sample-mccarren' } });
  });

  it('asks only the meters that fit the court and saves the answers', async () => {
    mockParams.value = { checkinId: 'ck1', courtId: 'sample-mccarren', at: '2026-06-13T14:00:00-04:00' };
    mockRate.mockResolvedValue({ ok: true });
    const analytics = captureAnalytics();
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
    // The venue kind and how many questions were answered: never the court, the check-in or the answers.
    expect(analytics.events('rating_submitted')).toEqual([{ kind: 'outdoor', answered: 3 }]);
    expectNoPlace(analytics.events('rating_submitted')[0], ['sample-mccarren', 'ck1']);
    analytics.restore();
  });

  it('asks a bubble about air and temperature, a paid court about lead time, and never wind', async () => {
    mockParams.value = { checkinId: 'ck2', courtId: 'sample-mccarren', at: '2026-06-13T14:00:00-04:00' };
    mockForm.mockResolvedValue({ kind: 'bubble', access: 'pay_and_play', lit: true, surfaces: [] });
    mockRate.mockResolvedValue({ ok: true });
    await render(<RateScreen />);
    expect(await screen.findByTestId('meter-Air-3')).toBeTruthy();
    expect(mockForm).toHaveBeenCalledWith('ck2');
    expect(screen.getByTestId('meter-Temperature-3')).toBeTruthy();
    expect(screen.getByTestId('rate-lead')).toBeTruthy();
    expect(screen.queryByTestId('meter-Wind-3')).toBeNull();
    expect(screen.queryByTestId('rate-wait')).toBeNull();
    await fireEvent.press(screen.getByTestId('rate-lead-1_2_days'));
    await fireEvent.press(screen.getByTestId('meter-Air-2'));
    await fireEvent.press(screen.getByTestId('rate-save'));
    await waitFor(() => expect(mockRate).toHaveBeenCalledWith('ck2', { lead_time: '1_2_days', air: 2 }));
  });

  it('asks members-club guests whether they paid before booking and value', async () => {
    mockParams.value = { checkinId: 'ck3', courtId: 'sample-mccarren', at: '2026-06-13T14:00:00-04:00' };
    mockForm.mockResolvedValue({ kind: 'outdoor', access: 'members', lit: false, surfaces: ['hard', 'clay'] });
    mockRate.mockResolvedValue({ ok: true });
    await render(<RateScreen />);
    expect(await screen.findByTestId('rate-paid')).toBeTruthy();
    expect(screen.queryByTestId('meter-Value-3')).toBeNull();
    await fireEvent.press(screen.getByTestId('rate-paid-yes'));
    expect(screen.getByTestId('meter-Value-3')).toBeTruthy();
    expect(screen.getByTestId('rate-lead')).toBeTruthy();
    // Two surfaces at this venue: which one did you play?
    await fireEvent.press(screen.getByTestId('rate-surface-played-clay'));
    await fireEvent.press(screen.getByTestId('meter-Surface-5'));
    await fireEvent.press(screen.getByTestId('meter-Value-4'));
    await fireEvent.press(screen.getByTestId('rate-save'));
    await waitFor(() =>
      expect(mockRate).toHaveBeenCalledWith('ck3', { surface: 5, value: 4, paid: true, surface_played: 'clay' }),
    );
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
    const analytics = captureAnalytics();
    await render(<RankScreen />);
    expect(await screen.findByText('Which court did you like more?')).toBeTruthy();
    // Middle of three is asked first; worse, then better, lands it third.
    await fireEvent.press(screen.getByTestId('rank-pick-other'));
    expect(screen.queryByTestId('rank-done-towel', { includeHiddenElements: true })).toBeNull();
    await fireEvent.press(screen.getByTestId('rank-pick-new'));
    expect(await screen.findByText('#3 on your list')).toBeTruthy();
    // Each answer: the verdict and how far in, never either court.
    const answers = analytics.events('rank_compared');
    expect(answers).toEqual([
      { verdict: 'worse', asked: 1 },
      { verdict: 'better', asked: 2 },
    ]);
    for (const a of answers) expectNoPlace(a, ['sample-mccarren', 'sample-riverside-96', 'sample-central-park-tennis-center']);
    analytics.restore();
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
