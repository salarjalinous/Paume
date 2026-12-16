import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { ActionSheetIOS, Linking } from 'react-native';

import { CourtBrief } from '@/components/court/court-brief';
import { parseBrief, reportBrief, type CourtBrief as Brief } from '@/lib/courts/brief';

const mockPush = jest.fn();
jest.mock('expo-router', () => ({ router: { push: (...a: unknown[]) => mockPush(...a) } }));
const auth: { session: unknown } = { session: null };
jest.mock('@/lib/auth/session', () => ({ useSession: () => auth.session }));
jest.mock('@/lib/supabase', () => ({ getSupabase: () => null }));
jest.mock('@/lib/courts/brief', () => ({
  ...jest.requireActual('@/lib/courts/brief'),
  reportBrief: jest.fn(async () => undefined),
}));

const NOW = new Date(2026, 11, 15, 12);

const brief = (over: Record<string, unknown> = {}): Brief =>
  parseBrief({
    id: 'b1',
    court_id: 'c1',
    researched_on: '2026-12-15',
    state: 'published',
    summary: 'Players on Reddit say the nets were replaced this fall and the lights stay on until 10.',
    sources: [
      { url: 'https://www.reddit.com/r/nyctennis/abc', title: 'McCarren nets', site: 'Reddit', kind: 'forum', published_on: '2026-11-03' },
      { url: 'https://www.nycgovparks.org/x', title: 'McCarren Park', site: 'NYC Parks', kind: 'parks' },
    ],
    paume_ratings: 3,
    paume_checkins_90d: 9,
    ...over,
  })!;

beforeEach(() => {
  auth.session = null;
  mockPush.mockClear();
  jest.mocked(reportBrief).mockClear();
});

it('renders nothing without a brief', async () => {
  await render(<CourtBrief brief={null} now={NOW} />);
  expect(screen.queryByTestId('court-brief')).toBeNull();
});

it('a published brief shows the summary as reports, its credit, and sources on request', async () => {
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  await render(<CourtBrief brief={brief()} now={NOW} />);
  expect(screen.getByRole('header')).toHaveTextContent('Word on the court');
  expect(screen.getByTestId('court-brief-summary')).toHaveTextContent(/^Players on Reddit say/);
  expect(screen.getByTestId('court-brief-credit')).toHaveTextContent('Summarized by AI from 2 sources, researched Dec 15. May be wrong or out of date.');
  expect(screen.queryByTestId('court-brief-thin')).toBeNull();
  expect(screen.getByTestId('court-brief-chalk', { includeHiddenElements: true })).toBeTruthy();
  expect(screen.queryByTestId('court-brief-sources')).toBeNull();

  await fireEvent.press(screen.getByText('Sources'));
  expect(screen.getByTestId('court-brief-source-0')).toHaveTextContent('Reddit, Nov 3');
  expect(screen.getByTestId('court-brief-source-1')).toHaveTextContent('NYC Parks');
  await fireEvent.press(screen.getByTestId('court-brief-source-0'));
  expect(open).toHaveBeenCalledWith('https://www.reddit.com/r/nyctennis/abc');

  await fireEvent.press(screen.getByText('Hide sources'));
  expect(screen.queryByTestId('court-brief-sources')).toBeNull();
  open.mockRestore();
});

it('a thin brief says so, adds a summary only when it says more, and invites the first rating', async () => {
  const { rerender } = await render(
    <CourtBrief brief={brief({ state: 'thin', summary: 'Not much chatter yet.', sources: [], paume_ratings: 0 })} now={NOW} />,
  );
  expect(screen.getByTestId('court-brief-thin')).toHaveTextContent('Not much chatter yet.');
  expect(screen.queryByTestId('court-brief-summary')).toBeNull();
  expect(screen.getByTestId('court-brief-first-rating')).toHaveTextContent(/leave the first one/);

  await rerender(
    <CourtBrief
      brief={brief({ state: 'thin', summary: 'One forum post from May says the courts flood after rain.', sources: [], paume_ratings: 2 })}
      now={NOW}
    />,
  );
  expect(screen.getByTestId('court-brief-thin')).toBeTruthy();
  expect(screen.getByTestId('court-brief-summary')).toHaveTextContent(/One forum post/);
  expect(screen.getByTestId('court-brief-credit')).toHaveTextContent('Summarized by AI from Paume players, researched Dec 15. May be wrong or out of date.');
  expect(screen.queryByTestId('court-brief-first-rating')).toBeNull();
});

it('reporting signed out goes to sign-in and sends nothing', async () => {
  await render(<CourtBrief brief={brief()} now={NOW} />);
  await fireEvent.press(screen.getByLabelText('Report this brief'));
  expect(mockPush).toHaveBeenCalledWith({ pathname: '/sign-in', params: { next: 'court' } });
  expect(reportBrief).not.toHaveBeenCalled();
});

it('reporting signed in offers the reasons, sends the pick, then thanks quietly', async () => {
  auth.session = { user: { id: 'u1' } };
  let pick: (i: number) => void = () => {};
  const sheet = jest.spyOn(ActionSheetIOS, 'showActionSheetWithOptions').mockImplementation((_o, cb) => {
    pick = cb;
  });
  await render(<CourtBrief brief={brief()} now={NOW} />);
  await fireEvent.press(screen.getByLabelText('Report this brief'));
  const options = sheet.mock.calls[0][0].options;
  expect(options).toEqual([
    'Wrong or out of date',
    'Names or exposes a person',
    'Harassment or bullying',
    'Hate or abuse',
    'Spam or advertising',
    'Something else',
    'Cancel',
  ]);
  await act(async () => pick(0));
  expect(reportBrief).toHaveBeenCalledWith('b1', 'inaccurate');
  expect(screen.getByTestId('court-brief-reported')).toHaveTextContent(/Thanks for the report/);
  expect(screen.queryByLabelText('Report this brief')).toBeNull();
  sheet.mockRestore();
});

it('a failed report says why and keeps the button', async () => {
  auth.session = { user: { id: 'u1' } };
  jest.mocked(reportBrief).mockRejectedValueOnce(new Error('You have sent a lot of reports today.'));
  const sheet = jest
    .spyOn(ActionSheetIOS, 'showActionSheetWithOptions')
    .mockImplementation((_o, cb) => cb(4));
  await render(<CourtBrief brief={brief()} now={NOW} />);
  await fireEvent.press(screen.getByLabelText('Report this brief'));
  await act(async () => {});
  expect(reportBrief).toHaveBeenCalledWith('b1', 'spam');
  expect(screen.getByTestId('court-brief-report-error')).toHaveTextContent('You have sent a lot of reports today.');
  expect(screen.getByLabelText('Report this brief')).toBeTruthy();
  sheet.mockRestore();
});

it('the cancel row reports nothing', async () => {
  auth.session = { user: { id: 'u1' } };
  const sheet = jest
    .spyOn(ActionSheetIOS, 'showActionSheetWithOptions')
    .mockImplementation((o, cb) => cb(o.options.length - 1));
  await render(<CourtBrief brief={brief()} now={NOW} />);
  await fireEvent.press(screen.getByLabelText('Report this brief'));
  expect(reportBrief).not.toHaveBeenCalled();
  sheet.mockRestore();
});

it('never words the brief as a fact or uses loud styling words', async () => {
  await render(<CourtBrief brief={brief()} now={NOW} />);
  const all = JSON.stringify(screen.toJSON());
  expect(all).not.toMatch(/fontStyle":"italic|textTransform":"uppercase|borderWidth/);
  expect(all).not.toMatch(/Verified|Fact|Paume says/);
});
