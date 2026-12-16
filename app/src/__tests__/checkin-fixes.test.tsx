import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { renderRouter } from 'expo-router/testing-library';
import { Alert, Text } from 'react-native';

import CheckinsScreen from '@/app/checkins';
import ConnectionsScreen from '@/app/friends/index';
import GateScreen from '@/app/friends/gate';
import { ResultView } from '@/components/checkin/result-view';
import type { MyCheckin, MyRecord } from '@/lib/checkin/mine';
import type { VerifyResponse } from '@/lib/checkin/types';

// Blind test 2026-12-16: delete a wrong check-in (item 15), the surface at mixed venues
// (item 8), one age and terms gate at the first social action (item 26), and who is asking
// on a follow request.

jest.mock('@/global.css', () => ({}));
jest.mock('@/components/checkin/stamp', () => ({ LusiHicStamp: () => null }));
jest.mock('@/lib/supabase', () => ({ getSupabase: () => null }));
// The gate deletes an under-13 account through the profile module; not exercised here (under-13.test.tsx).
jest.mock('@/lib/auth/profile', () => ({ AccountDeletionHeld: Error, deleteAccount: jest.fn(), signOut: jest.fn() }));

const mockRecord: { checkins: MyCheckin[] } = { checkins: [] };
jest.mock('@/lib/checkin/mine', () => ({
  ...jest.requireActual('@/lib/checkin/mine'),
  useMyRecord: (): MyRecord => ({ mode: 'mine', checkins: mockRecord.checkins, points: 0, error: null }),
}));

const mockDelete = jest.fn();
const mockForm = jest.fn();
const mockSetSurface = jest.fn();
jest.mock('@/lib/checkin/manage', () => ({
  deleteCheckin: (...a: unknown[]) => mockDelete(...a),
  loadSurfaceForm: (...a: unknown[]) => mockForm(...a),
  setCheckinSurface: (...a: unknown[]) => mockSetSurface(...a),
}));

const mockGate: { value: string } = { value: 'needs_age' };
const mockSetAge = jest.fn(async (_band: string) => {});
const mockAccept = jest.fn(async () => {});
const mockConnections: { value: unknown[] } = { value: [] };
jest.mock('@/lib/social/api', () => ({
  ...jest.requireActual('@/lib/social/api'),
  useSocialGate: () => ({ gate: mockGate.value, reload: async () => {} }),
  setAgeBand: (b: string) => mockSetAge(b),
  acceptTerms: () => mockAccept(),
  loadMutedCourts: async () => [],
  loadConnections: async () => mockConnections.value,
}));
const mockContext: { value: Record<string, unknown> } = { value: {} };
jest.mock('@/lib/social/requests', () => ({
  ...jest.requireActual('@/lib/social/requests'),
  loadRequestContext: async () => mockContext.value,
}));

const checkin = (id: string, over: Partial<MyCheckin> = {}): MyCheckin => ({
  id,
  courtId: 'pptc',
  courtName: 'Prospect Park Tennis Center',
  surfaces: ['green_clay', 'hard'],
  borough: 'Brooklyn',
  playedOn: '2026-12-12',
  checkedInAt: new Date('2026-12-12T15:00:00'),
  status: 'verified',
  hidden: false,
  playedSurface: null,
  ...over,
});

beforeEach(() => {
  jest.clearAllMocks();
  mockGate.value = 'needs_age';
  mockRecord.checkins = [checkin('k1'), checkin('k2', { courtId: 'other', courtName: 'Other Courts', playedSurface: 'hard' })];
});

describe('delete a check-in', () => {
  it('asks once in plain words, then removes it from the list', async () => {
    mockDelete.mockResolvedValueOnce({ pointsRemoved: 10, ratingsWithdrawn: 0, unranked: false });
    const alert = jest.spyOn(Alert, 'alert');
    await renderRouter({ checkins: CheckinsScreen }, { initialUrl: '/checkins' });
    expect(screen.getByText('Prospect Park Tennis Center')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('checkin-delete-k1'));
    const [title, body, buttons] = alert.mock.calls[0];
    expect(title).toBe('Delete this check-in?');
    expect(body).toMatch(/comes off your record, Stadium and friends' activity, and so do its points/);
    expect(body).toMatch(/A rating from it is withdrawn/);
    expect(mockDelete).not.toHaveBeenCalled();
    await act(async () => buttons!.find((b) => b.text === 'Delete')!.onPress!());
    expect(mockDelete).toHaveBeenCalledWith('k1');
    expect(screen.queryByText('Prospect Park Tennis Center')).toBeNull();
    expect(screen.getByText('Other Courts')).toBeTruthy();
    alert.mockRestore();
  });

  it('puts the row back and says why when the server refuses', async () => {
    mockDelete.mockRejectedValueOnce(new Error('You can delete 3 check-ins a week. Try again in a few days.'));
    const alert = jest.spyOn(Alert, 'alert');
    await renderRouter({ checkins: CheckinsScreen }, { initialUrl: '/checkins' });
    await fireEvent.press(screen.getByTestId('checkin-delete-k1'));
    await act(async () => alert.mock.calls[0][2]!.find((b) => b.text === 'Delete')!.onPress!());
    await waitFor(() => expect(screen.getByText('Prospect Park Tennis Center')).toBeTruthy());
    expect(alert).toHaveBeenLastCalledWith('Could not delete', 'You can delete 3 check-ins a week. Try again in a few days.');
    alert.mockRestore();
  });

  it('the list shows the surface played, not the venue surfaces', async () => {
    await renderRouter({ checkins: CheckinsScreen }, { initialUrl: '/checkins' });
    expect(screen.getByText('12 Dec 2026')).toBeTruthy();
    expect(screen.getByText('12 Dec 2026 · Hard')).toBeTruthy();
    expect(screen.queryByText(/Green clay/)).toBeNull();
  });
});

describe('which surface at a mixed venue', () => {
  const done: VerifyResponse = {
    checkin_id: 'ck1',
    status: 'verified',
    score: 0.92,
    reasons: [],
    court: { id: 'pptc', name: 'Prospect Park Tennis Center' },
    played_on: '2026-12-13',
    points: 35,
    new_court: true,
    scores_points: true,
    repeat: false,
  };

  it('asks under the stamp, saves the answer, and hands it to the rate screen', async () => {
    mockForm.mockResolvedValue({ choices: ['green_clay', 'hard'], played: null });
    mockSetSurface.mockResolvedValue(undefined);
    const onRate = jest.fn();
    await render(
      <ResultView state={{ kind: 'done', result: done }} username="salar" onDone={() => {}} onRetry={() => {}} onRate={onRate} />,
    );
    expect(await screen.findByTestId('checkin-surface')).toHaveTextContent(/Which surface did you play\?/);
    await fireEvent.press(screen.getByTestId('checkin-surface-choice-green_clay'));
    expect(mockSetSurface).toHaveBeenCalledWith('ck1', 'green_clay');
    await fireEvent.press(screen.getByTestId('checkin-rate'));
    expect(onRate).toHaveBeenCalledWith('ck1', 'pptc', 'green_clay');
  });

  it('asks nothing at a one-surface venue', async () => {
    mockForm.mockResolvedValue({ choices: [], played: 'hard' });
    await render(<ResultView state={{ kind: 'done', result: done }} username="salar" onDone={() => {}} onRetry={() => {}} />);
    await waitFor(() => expect(mockForm).toHaveBeenCalledWith('ck1'));
    expect(screen.queryByTestId('checkin-surface')).toBeNull();
  });
});

describe('one gate for age and terms', () => {
  const routes = {
    'friends/gate': GateScreen,
    'friends/invite': () => <Text testID="invite-stub">invite</Text>,
  };

  it('saves the age band, then the terms, then goes where the player was headed', async () => {
    await renderRouter(routes, { initialUrl: '/friends/gate?next=invite' });
    await fireEvent.changeText(screen.getByTestId('age-year'), '1990');
    await fireEvent.press(screen.getByTestId('gate-continue'));
    await waitFor(() => expect(screen).toHavePathname('/friends/invite'));
    expect(mockSetAge).toHaveBeenCalledWith('18_plus');
    expect(mockAccept).toHaveBeenCalledTimes(1);
    expect(mockSetAge.mock.invocationCallOrder[0]).toBeLessThan(mockAccept.mock.invocationCallOrder[0]);
  });

  it('under 18: the band is saved, the terms are not, and Friends stays closed', async () => {
    await renderRouter(routes, { initialUrl: '/friends/gate?next=invite' });
    // 13 to 17 (under 13 deletes the account instead: under-13.test.tsx).
    await fireEvent.changeText(screen.getByTestId('age-year'), String(new Date().getFullYear() - 15));
    await fireEvent.press(screen.getByTestId('gate-continue'));
    expect(await screen.findByTestId('gate-under-18')).toHaveTextContent(/18 and over/);
    expect(mockSetAge).toHaveBeenCalledWith('13_17');
    expect(mockAccept).not.toHaveBeenCalled();
    expect(screen).toHavePathname('/friends/gate');
  });

  it('an impossible year is explained and nothing is saved', async () => {
    await renderRouter(routes, { initialUrl: '/friends/gate' });
    await fireEvent.changeText(screen.getByTestId('age-year'), '19');
    await fireEvent.press(screen.getByTestId('gate-continue'));
    expect(screen.getByTestId('age-problem')).toBeTruthy();
    expect(mockSetAge).not.toHaveBeenCalled();
    expect(mockAccept).not.toHaveBeenCalled();
  });
});

describe('follow requests say who is asking', () => {
  it('friends in common, the month they joined, and check-ins; no courts, no times', async () => {
    mockConnections.value = [{ username: 'rex', kind: 'request', since: '2026-12-15T10:00:00Z' }];
    mockContext.value = { rex: { mutualFriends: 2, joinedMonth: '2026-11', checkins: 14 } };
    await renderRouter({ 'friends/index': ConnectionsScreen }, { initialUrl: '/friends' });
    const row = await screen.findByTestId('connection-rex');
    await waitFor(() => expect(row).toHaveTextContent(/2 friends in common · Joined Nov 2026 · 14 check-ins/));
    expect(row).not.toHaveTextContent(/\d{1,2}:\d{2}/);
  });
});
