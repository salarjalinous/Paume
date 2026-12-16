import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { ActionSheetIOS, Alert, Linking, Platform } from 'react-native';

import { CourtReports } from '@/components/court/court-reports';
import { CrowdPrices } from '@/components/court/crowd-prices';
import { Report311 } from '@/components/court/report-311';
import {
  deleteTip,
  parseCourtReports,
  postTip,
  reportCondition,
  reportPrice,
  reportTip,
  type CourtReports as Reports,
} from '@/lib/courts/reports';
import { blockUser } from '@/lib/social/api';

import { captureAnalytics, expectNoPlace } from './support/analytics';

const mockPush = jest.fn();
jest.mock('expo-router', () => ({ router: { push: (...a: unknown[]) => mockPush(...a) } }));
const auth: { session: unknown } = { session: { user: { id: 'u1' } } };
jest.mock('@/lib/auth/session', () => ({ useSession: () => auth.session }));
jest.mock('@/lib/supabase', () => ({ getSupabase: () => null }));
jest.mock('@/lib/courts/reports', () => ({
  ...jest.requireActual('@/lib/courts/reports'),
  postTip: jest.fn(async () => ({ state: 'live' })),
  deleteTip: jest.fn(async () => undefined),
  reportCondition: jest.fn(async () => undefined),
  reportPrice: jest.fn(async () => undefined),
  reportTip: jest.fn(async () => undefined),
}));
jest.mock('@/lib/social/api', () => ({
  ...jest.requireActual('@/lib/social/api'),
  blockUser: jest.fn(async () => undefined),
}));

const NOW = new Date(2026, 11, 16, 12);

const reports = (over: Record<string, unknown> = {}, mine: Record<string, unknown> | null = {}): Reports =>
  parseCourtReports({
    court_id: 'c1',
    clay: false,
    paid: false,
    tips: [{ id: 't1', body: 'Net on court 3 sags', month: '2026-12', username: 'cr_ann' }],
    conditions: [{ kind: 'nets', players: 2, hours_ago: 3, values: { up: 2 } }],
    prices: [],
    mine:
      mine === null
        ? null
        : {
            social: true,
            condition_checkin_id: null,
            tip_checkin_id: null,
            price_checkin_id: null,
            tip: null,
            conditions: {},
            ...mine,
          },
    ...over,
  })!;

beforeEach(() => {
  auth.session = { user: { id: 'u1' } };
  mockPush.mockClear();
  jest.mocked(postTip).mockClear();
  jest.mocked(deleteTip).mockClear();
  jest.mocked(reportCondition).mockClear();
  jest.mocked(reportPrice).mockClear();
  jest.mocked(reportTip).mockClear();
  jest.mocked(blockUser).mockClear();
});

it('renders nothing for a court that takes no reports', async () => {
  await render(<CourtReports reports={null} onChanged={jest.fn()} />);
  expect(screen.queryByTestId('court-reports')).toBeNull();
});

it('shows conditions as what players say and tips with author and month', async () => {
  await render(<CourtReports reports={reports({}, null)} onChanged={jest.fn()} now={NOW} />);
  expect(screen.getByRole('header')).toHaveTextContent('From players here');
  expect(screen.getByTestId('court-condition-nets')).toHaveTextContent('Nets up, say 2 players, 3 hours ago');
  expect(screen.getByTestId('court-tip-t1')).toHaveTextContent(/Net on court 3 sags/);
  expect(screen.getByTestId('court-tip-t1')).toHaveTextContent(/cr_ann, Dec 2026/);
  expect(screen.getByTestId('court-tips-note')).toHaveTextContent(/not checked by Paume.*60 days/);
  // Signed out: no ask, no composer.
  expect(screen.queryByTestId('court-condition-ask')).toBeNull();
  expect(screen.queryByTestId('court-tip-compose')).toBeNull();
});

it('says how conditions work when there are none, and invites the first tip', async () => {
  await render(<CourtReports reports={reports({ tips: [], conditions: [], clay: true })} onChanged={jest.fn()} />);
  expect(screen.getByTestId('court-conditions-empty')).toHaveTextContent(/nets are up and how the clay plays/);
  expect(screen.getByTestId('court-tips-empty')).toHaveTextContent(/No tips yet/);
});

it('a player checked in today answers nets and clay with one tap', async () => {
  const onChanged = jest.fn();
  const analytics = captureAnalytics();
  await render(
    <CourtReports reports={reports({ clay: true }, { condition_checkin_id: 'k1' })} onChanged={onChanged} />,
  );
  await fireEvent.press(screen.getByTestId('court-nets-down'));
  expect(reportCondition).toHaveBeenCalledWith('k1', 'nets', 'down');
  // The kind only, never the court, the check-in or the answer.
  expect(analytics.events('court_report_sent')).toEqual([{ kind: 'nets' }]);
  expectNoPlace(analytics.events('court_report_sent')[0], ['c1', 'k1', 'down']);
  analytics.restore();
  expect(onChanged).toHaveBeenCalled();
  expect(await screen.findByTestId('court-reports-message')).toHaveTextContent(/24 hours/);
  await fireEvent.press(screen.getByTestId('court-clay-wet'));
  expect(reportCondition).toHaveBeenLastCalledWith('k1', 'clay', 'wet');
});

it('no clay question on a hard court', async () => {
  await render(<CourtReports reports={reports({}, { condition_checkin_id: 'k1' })} onChanged={jest.fn()} />);
  expect(screen.getByTestId('court-nets')).toBeTruthy();
  expect(screen.queryByTestId('court-clay')).toBeNull();
});

it('posts a one-line tip from a recent check-in, capped at 140 characters', async () => {
  const onChanged = jest.fn();
  await render(<CourtReports reports={reports({}, { tip_checkin_id: 'k1' })} onChanged={onChanged} />);
  const input = screen.getByTestId('court-tip-input');
  expect(input.props.maxLength).toBe(140);
  await fireEvent.changeText(input, '  Lights   off at 10 ');
  const analytics = captureAnalytics();
  await fireEvent.press(screen.getByTestId('court-tip-post'));
  expect(postTip).toHaveBeenCalledWith('k1', 'Lights off at 10');
  expect(analytics.events('court_report_sent')).toEqual([{ kind: 'tip' }]);
  expectNoPlace(analytics.events('court_report_sent')[0], ['Lights', 'k1']);
  analytics.restore();
  expect(onChanged).toHaveBeenCalled();
});

it('a held tip says a moderator reviews it first', async () => {
  jest.mocked(postTip).mockResolvedValueOnce({ state: 'held' });
  await render(<CourtReports reports={reports({}, { tip_checkin_id: 'k1' })} onChanged={jest.fn()} />);
  await fireEvent.changeText(screen.getByTestId('court-tip-input'), 'Something');
  await fireEvent.press(screen.getByTestId('court-tip-post'));
  expect(await screen.findByTestId('court-reports-message')).toHaveTextContent(/moderator reviews it/);
});

it('without the Social gate, a player sees why they cannot post', async () => {
  await render(<CourtReports reports={reports({}, { tip_checkin_id: 'k1', social: false })} onChanged={jest.fn()} />);
  expect(screen.queryByTestId('court-tip-compose')).toBeNull();
  expect(screen.getByTestId('court-tip-gate')).toHaveTextContent(/18 or over/);
});

it('the author sees their own tip, when others will see it, and can delete it', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation((_t, _m, buttons) => {
    buttons?.find((b) => b.style === 'destructive')?.onPress?.();
  });
  await render(
    <CourtReports
      reports={reports(
        {},
        {
          tip_checkin_id: 'k1',
          tip: { id: 'm1', body: 'My tip', state: 'live', shows_from: '2026-12-18T05:00:00Z', expires_at: '2027-02-14T00:00:00Z' },
        },
      )}
      onChanged={jest.fn()}
      now={NOW}
    />,
  );
  expect(screen.getByTestId('court-my-tip')).toHaveTextContent(/My tip/);
  expect(screen.getByTestId('court-my-tip-note')).toHaveTextContent(/never says you are here now/);
  // One live tip per court: no composer while one stands.
  expect(screen.queryByTestId('court-tip-compose')).toBeNull();
  await act(async () => {
    fireEvent.press(screen.getByTestId('court-my-tip-delete'));
  });
  expect(deleteTip).toHaveBeenCalledWith('m1');
  alert.mockRestore();
});

it('report and block from a tip; signed out goes to sign-in', async () => {
  const os = Platform.OS;
  Object.defineProperty(Platform, 'OS', { value: 'ios', configurable: true });
  // Report, then the fifth reason (inaccurate, child safety, privacy, stalking, harassment).
  const picks = [0, 4];
  const spy = jest.spyOn(ActionSheetIOS, 'showActionSheetWithOptions').mockImplementation((_o, cb) => cb(picks.shift()!));
  await render(<CourtReports reports={reports()} onChanged={jest.fn()} />);
  await act(async () => {
    fireEvent.press(screen.getByTestId('court-tip-report-t1'));
  });
  expect(reportTip).toHaveBeenCalledWith('t1', 'harassment');

  picks.push(1);
  await act(async () => {
    fireEvent.press(screen.getByTestId('court-tip-report-t1'));
  });
  expect(blockUser).toHaveBeenCalledWith('cr_ann');
  spy.mockRestore();
  Object.defineProperty(Platform, 'OS', { value: os, configurable: true });

  auth.session = null;
  await render(<CourtReports reports={reports({}, null)} onChanged={jest.fn()} />);
  await fireEvent.press(screen.getByTestId('court-tip-report-t1'));
  expect(mockPush).toHaveBeenCalledWith({ pathname: '/sign-in', params: { next: 'court' } });
});

it('crowd prices sit beside the venue prices at paid venues only', async () => {
  const paid = reports({
    paid: true,
    prices: [{ peak: true, players: 5, median_cents: 9500, latest_on: '2026-12-14' }],
  });
  await render(<CrowdPrices reports={paid} onChanged={jest.fn()} now={NOW} />);
  expect(screen.getByTestId('court-crowd-price-peak')).toHaveTextContent(
    'Players report paying $95 an hour at peak times (median of 5, latest Dec 14)',
  );
  expect(screen.queryByTestId('court-price-form')).toBeNull();

  await render(<CrowdPrices reports={reports({ paid: false })} onChanged={jest.fn()} />);
  expect(screen.queryByTestId('court-crowd-prices')).toBeNull();
});

it('a player who paid reports one court hour, peak or off peak', async () => {
  const onChanged = jest.fn();
  await render(<CrowdPrices reports={reports({ paid: true }, { price_checkin_id: 'k1' })} onChanged={onChanged} />);
  await fireEvent.changeText(screen.getByTestId('court-price-input'), '95');
  await fireEvent.press(screen.getByTestId('court-price-save'));
  expect(reportPrice).not.toHaveBeenCalled();
  expect(screen.getByTestId('court-price-message')).toHaveTextContent(/peak or off peak/);
  await fireEvent.press(screen.getByTestId('court-price-peak-off_peak'));
  const analytics = captureAnalytics();
  await fireEvent.press(screen.getByTestId('court-price-save'));
  expect(reportPrice).toHaveBeenCalledWith('k1', 9500, false);
  expect(analytics.events('court_report_sent')).toEqual([{ kind: 'price' }]);
  expectNoPlace(analytics.events('court_report_sent')[0], ['95', 'k1']);
  analytics.restore();
  expect(onChanged).toHaveBeenCalled();
  expect(await screen.findByTestId('court-price-message')).toHaveTextContent(/once 3 players/);
});

it('Parks courts link to the official 311 page and send nothing', async () => {
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  await render(<Report311 court={{ sourceName: 'nyc_parks' }} />);
  await fireEvent.press(screen.getByTestId('court-311-link'));
  expect(open).toHaveBeenCalledWith('https://portal.311.nyc.gov/article/?kanumber=KA-01060');
  expect(screen.getByTestId('court-311')).toHaveTextContent(/Paume sends nothing/);
  open.mockRestore();

  await render(<Report311 court={{ sourceName: 'paume_curated' }} />);
  expect(screen.queryByTestId('court-311')).toBeNull();
});
