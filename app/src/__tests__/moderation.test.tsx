import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Alert, Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import ModerationScreen from '@/app/moderation';
import { actOnReport, loadReports, type ModReport } from '@/lib/moderation/api';

jest.mock('expo-router', () => {
  const { useEffect } = jest.requireActual('react');
  return { useFocusEffect: (cb: () => void) => useEffect(cb, [cb]) };
});
jest.mock('@/lib/moderation/api', () => {
  const actual = jest.requireActual('@/lib/moderation/api');
  return { ...actual, loadReports: jest.fn(), actOnReport: jest.fn(async () => undefined) };
});

const report = (over: Partial<ModReport>): ModReport => ({
  id: 'r1',
  created_at: '2026-12-14T10:00:00Z',
  status: 'open',
  target_kind: 'checkin',
  target_id: 'c1',
  reason: 'spam',
  details: null,
  reporter: 'amy',
  target_user: 'bob',
  target_suspended: false,
  preview: 'McCarren Park tennis courts',
  removed: false,
  open_reports_on_target: 1,
  ...over,
});

const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
const renderScreen = () =>
  render(
    <SafeAreaProvider initialMetrics={metrics}>
      <ModerationScreen />
    </SafeAreaProvider>,
  );

beforeEach(() => {
  jest.clearAllMocks();
  Platform.OS = 'android';
});

it('lists open reports with stalking first, and the court behind a check-in', async () => {
  (loadReports as jest.Mock).mockResolvedValue([
    report({ id: 'r1', reason: 'spam', created_at: '2026-12-14T09:00:00Z' }),
    report({ id: 'r2', reason: 'stalking', target_kind: 'user', preview: null, details: 'keeps showing up' }),
  ]);
  await renderScreen();
  await waitFor(() => expect(screen.getByTestId('report-r2')).toBeTruthy());
  const ids = screen.getAllByTestId(/^report-/).map((n) => n.props.testID);
  expect(ids).toEqual(['report-r2', 'report-r1']);
  expect(screen.getByTestId('report-r1')).toHaveTextContent(/Check-in by bob at McCarren Park tennis courts/);
  expect(screen.getByTestId('report-r2')).toHaveTextContent(/keeps showing up/);
});

it('asks before suspending, then records the action', async () => {
  (loadReports as jest.Mock).mockResolvedValue([report({})]);
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  await renderScreen();
  await waitFor(() => expect(screen.getByTestId('report-r1')).toBeTruthy());
  await fireEvent.press(screen.getByTestId('report-r1'));
  const sheet = alert.mock.calls[0][2]!;
  expect(sheet.map((b) => b.text)).toEqual([
    'Dismiss, no action',
    'Take it down',
    'Suspend from Social',
    'Mark under 18',
    'Hold account',
    'Cancel',
  ]);
  sheet[2].onPress?.();
  const [title, body, confirm] = alert.mock.calls[1];
  expect(title).toBe('Suspend from Social');
  expect(body).toMatch(/Check-ins still work/);
  expect(actOnReport).not.toHaveBeenCalled();
  confirm!.find((b) => b.text === 'Confirm')?.onPress?.();
  await waitFor(() => expect(actOnReport).toHaveBeenCalledWith('r1', 'suspend'));
});

it('shows why the inbox is closed to non-moderators', async () => {
  (loadReports as jest.Mock).mockRejectedValue(new Error('Moderators only.'));
  await renderScreen();
  await waitFor(() => expect(screen.getByText('Moderators only.')).toBeTruthy());
});

it('holds an account after a confirmation, and says who is held or under 18', async () => {
  (loadReports as jest.Mock).mockResolvedValue([
    report({ id: 'r3', reason: 'child_safety', target_kind: 'user', preview: null, target_minor: true }),
    report({ id: 'r4', reason: 'spam', reporter: null, source: 'word_filter', target_held_until: '2027-12-16T00:00:00Z' }),
  ]);
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  await renderScreen();
  await waitFor(() => expect(screen.getByTestId('report-r3')).toBeTruthy());
  expect(screen.getAllByTestId(/^report-/).map((n) => n.props.testID)).toEqual(['report-r3', 'report-r4']);
  expect(screen.getByTestId('report-r3')).toHaveTextContent(/involves someone under 18/);
  expect(screen.getByTestId('report-r3')).toHaveTextContent(/under 18/);
  expect(screen.getByTestId('report-r4')).toHaveTextContent(/from the word filter/);
  expect(screen.getByTestId('report-r4')).toHaveTextContent(/on hold until/);
  await fireEvent.press(screen.getByTestId('report-r3'));
  const sheet = alert.mock.calls[0][2]!;
  expect(sheet.map((b) => b.text)).toEqual(['Dismiss, no action', 'Suspend from Social', 'Hold account', 'Cancel']);
  sheet[2].onPress?.();
  const [title, body, confirm] = alert.mock.calls[1];
  expect(title).toBe('Hold account');
  expect(body).toMatch(/cannot be deleted until the hold ends/);
  confirm!.find((b) => b.text === 'Confirm')?.onPress?.();
  await waitFor(() => expect(actOnReport).toHaveBeenCalledWith('r3', 'hold_account'));
});
