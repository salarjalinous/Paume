import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { router } from 'expo-router';

import ShareStampScreen from '@/app/share-stamp';
import { ResultView } from '@/components/checkin/result-view';
import type { VerifyResponse } from '@/lib/checkin/types';

import { captureAnalytics, expectNoPlace } from './support/analytics';

jest.mock('@/global.css', () => ({}));
// The real stamp needs Reanimated's native side; this stand-in shows the props it gets.
jest.mock('@/components/checkin/stamp', () => ({
  LusiHicStamp: (props: object) => {
    const { createElement } = jest.requireActual('react');
    const { Text } = jest.requireActual('react-native');
    return createElement(Text, { testID: 'stamp-props' }, JSON.stringify(props));
  },
}));
const mockParams: { date?: string; court?: string } = {};
jest.mock('expo-router', () => ({
  router: { push: jest.fn(), back: jest.fn() },
  useLocalSearchParams: () => mockParams,
}));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('@/lib/auth/profile', () => ({ useProfile: () => ({ profile: { id: 'u1', username: 'ana' }, reload: () => {} }) }));
const mockShare = jest.fn(async (_ref: unknown) => 'shared');
jest.mock('@/lib/share/stamp', () => ({
  ...jest.requireActual('@/lib/share/stamp'),
  shareStampImage: (ref: unknown) => mockShare(ref),
}));

const result = (over: Partial<VerifyResponse> = {}): VerifyResponse => ({
  checkin_id: 'k1',
  status: 'verified',
  score: 0.9,
  reasons: [],
  court: { id: 'c1', name: 'Central Park Tennis Center' },
  played_on: '2027-01-14',
  points: 10,
  new_court: false,
  scores_points: true,
  repeat: false,
  ...over,
});

beforeEach(() => {
  jest.clearAllMocks();
  mockParams.date = '2027-01-14';
  mockParams.court = 'Central Park Tennis Center';
});

describe('share stamp screen', () => {
  it('shows exactly the stamp that goes out, and makes it only on Share', async () => {
    await render(<ShareStampScreen />);
    expect(screen.getByTestId('stamp-card')).toBeTruthy();
    // The existing stamp, still, with the three facts and nothing else.
    expect(JSON.parse(screen.getByTestId('stamp-props').props.children)).toEqual({
      username: 'ana',
      isoDate: '2027-01-14',
      court: 'Central Park Tennis Center',
      animate: false,
    });
    expect(screen.getByTestId('share-stamp-note')).toHaveTextContent(/this court and this date\. Never where you are or the time/);
    expect(mockShare).not.toHaveBeenCalled();
    const analytics = captureAnalytics();
    await fireEvent.press(screen.getByTestId('share-stamp-go'));
    await waitFor(() => expect(mockShare).toHaveBeenCalledTimes(1));
    // That a stamp was shared, nothing about it: no court, no day, no name.
    await waitFor(() => expect(analytics.events('stamp_shared')).toEqual([{}]));
    expectNoPlace(analytics.events('stamp_shared')[0], ['Central Park Tennis Center', '2027-01-14', 'ana']);
    analytics.restore();
  });

  it('sends nothing when the phone cannot share', async () => {
    mockShare.mockResolvedValueOnce('unavailable');
    const analytics = captureAnalytics();
    await render(<ShareStampScreen />);
    await fireEvent.press(screen.getByTestId('share-stamp-go'));
    await waitFor(() => expect(mockShare).toHaveBeenCalledTimes(1));
    expect(analytics.events('stamp_shared')).toEqual([]);
    analytics.restore();
  });

  it('refuses anything that is not a stamp', async () => {
    mockParams.date = 'today at 3pm';
    await render(<ShareStampScreen />);
    expect(screen.getByTestId('share-stamp-missing')).toBeTruthy();
    expect(screen.queryByTestId('share-stamp-go')).toBeNull();
  });
});

describe('check-in result', () => {
  const noop = () => {};
  it('offers Share stamp after a verified check-in, with the court and day only', async () => {
    await render(<ResultView state={{ kind: 'done', result: result() }} username="ana" onDone={noop} onRetry={noop} />);
    await fireEvent.press(screen.getByTestId('checkin-share-stamp'));
    expect(router.push).toHaveBeenCalledWith({
      pathname: '/share-stamp',
      params: { date: '2027-01-14', court: 'Central Park Tennis Center' },
    });
  });

  it('does not offer it for a pending check-in', async () => {
    await render(
      <ResultView state={{ kind: 'done', result: result({ status: 'pending' }) }} username="ana" onDone={noop} onRetry={noop} />,
    );
    expect(screen.queryByTestId('checkin-share-stamp')).toBeNull();
  });

  it('offers the private hit log for a verified or pending check-in', async () => {
    await render(
      <ResultView state={{ kind: 'done', result: result({ status: 'pending' }) }} username="ana" onDone={noop} onRetry={noop} />,
    );
    await fireEvent.press(screen.getByTestId('checkin-hit-log'));
    expect(router.push).toHaveBeenCalledWith({ pathname: '/hit-log/[checkinId]', params: { checkinId: 'k1' } });
  });
});
