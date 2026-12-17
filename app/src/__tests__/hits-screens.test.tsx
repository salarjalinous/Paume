import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Alert, Share } from 'react-native';

import type { HitView } from '@/lib/hits/api';

import { captureAnalytics, expectNoPlace } from './support/analytics';

const mockParams: { value: Record<string, string> } = { value: {} };
const mockPush = jest.fn();
const mockReplace = jest.fn();
jest.mock('expo-router', () => {
  const { useEffect } = jest.requireActual('react');
  return {
    useLocalSearchParams: () => mockParams.value,
    router: { push: (...a: unknown[]) => mockPush(...a), replace: (...a: unknown[]) => mockReplace(...a) },
    Stack: { Screen: () => null },
    Link: ({ children }: { children: unknown }) => children,
    useFocusEffect: (cb: () => void | (() => void)) => useEffect(cb, [cb]),
  };
});
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('@/lib/supabase', () => ({ getSupabase: () => null }));
const mockSession: { value: unknown } = { value: null };
jest.mock('@/lib/auth/session', () => ({ useSession: () => mockSession.value }));
const mockGate: { value: string | undefined } = { value: 'ready' };
const mockSafety = jest.fn();
const mockSheet = jest.fn();
jest.mock('@/lib/social/api', () => ({
  useSocialGate: () => ({ gate: mockGate.value, reload: jest.fn() }),
  openSafetySheet: (...a: unknown[]) => mockSafety(...a),
  sheet: (...a: unknown[]) => mockSheet(...a),
  alertModerators: jest.fn(),
  REPORT_REASONS: [
    { value: 'child_safety', label: 'Involves someone under 18' },
    { value: 'spam', label: 'Spam' },
  ],
}));
jest.mock('@/lib/auth/profile', () => ({
  useProfile: () => ({ profile: { id: 'u1', username: 'nadia', memberSince: '2026-12-13' }, reload: () => {} }),
}));
const mockLoadHit = jest.fn();
const mockAnswer = jest.fn();
const mockCreate = jest.fn();
const mockRemove = jest.fn();
const mockReportHit = jest.fn();
jest.mock('@/lib/hits/api', () => {
  const actual = jest.requireActual('@/lib/hits/api');
  return {
    ...actual,
    loadHit: (...a: unknown[]) => mockLoadHit(...a),
    answerHit: (...a: unknown[]) => mockAnswer(...a),
    createHit: (...a: unknown[]) => mockCreate(...a),
    removeHitPlayer: (...a: unknown[]) => mockRemove(...a),
    reportHit: (...a: unknown[]) => mockReportHit(...a),
    loadPlanFacts: async () => ({ status: 'open', seasonOpenMd: null, seasonCloseMd: null, hours: null }),
  };
});
jest.mock('@/lib/hits/calendar', () => ({ addHitToCalendar: jest.fn().mockResolvedValue(undefined) }));
// The notifications primer has its own tests (components/notifications/__tests__).
jest.mock('@/components/notifications/notification-primer', () => ({ NotificationPrimer: () => null }));

// eslint-disable-next-line @typescript-eslint/no-require-imports
const HitScreen = require('@/app/h/[code]').default as () => React.JSX.Element;
// eslint-disable-next-line @typescript-eslint/no-require-imports
const PlanScreen = require('@/app/hit/plan').default as () => React.JSX.Element;

const hit: HitView = {
  code: 'Xq7k2mWp9rTa',
  status: 'open',
  startsAt: new Date(Date.now() + 3 * 86_400_000),
  durationMin: 90,
  spots: 2,
  spotsLeft: 1,
  level: null,
  courtId: 'sample-mccarren',
  courtName: 'McCarren Park tennis courts',
  venueName: null,
  borough: 'Brooklyn',
  hostUsername: 'salar',
  role: null,
  joinable: true,
  note: null,
  players: null,
};

beforeEach(() => {
  jest.clearAllMocks();
  mockParams.value = { code: 'Xq7k2mWp9rTa' };
  mockSession.value = null;
  mockGate.value = 'ready';
});

describe('/h/[code]', () => {
  it('shows the preview signed out and asks for the public preview only', async () => {
    mockLoadHit.mockResolvedValue(hit);
    await render(<HitScreen />);
    await waitFor(() => expect(screen.getByTestId('hit-details')).toBeTruthy());
    expect(mockLoadHit).toHaveBeenCalledWith('Xq7k2mWp9rTa', false);
    await fireEvent.press(screen.getByTestId('hit-sign-in'));
    expect(mockPush).toHaveBeenCalledWith('/sign-in');
  });

  it('says a dead link has expired', async () => {
    mockLoadHit.mockResolvedValue(null);
    await render(<HitScreen />);
    await waitFor(() => expect(screen.getByTestId('hit-dead')).toBeTruthy());
    expect(screen.getByText('This link has expired')).toBeTruthy();
  });

  it('offers a retry when the network fails', async () => {
    mockLoadHit.mockRejectedValueOnce(new Error('That did not go through.')).mockResolvedValue(hit);
    await render(<HitScreen />);
    await waitFor(() => expect(screen.getByTestId('hit-error')).toBeTruthy());
    await fireEvent.press(screen.getByTestId('hit-retry'));
    await waitFor(() => expect(screen.getByTestId('hit-details')).toBeTruthy());
  });

  it("joins when signed in, and reloads to show the answer", async () => {
    mockSession.value = { user: { id: 'u1' } };
    mockLoadHit.mockResolvedValueOnce(hit).mockResolvedValue({ ...hit, role: 'in', players: [] });
    mockAnswer.mockResolvedValue(undefined);
    await render(<HitScreen />);
    await waitFor(() => expect(screen.getByTestId('hit-in')).toBeTruthy());
    expect(mockLoadHit).toHaveBeenCalledWith('Xq7k2mWp9rTa', true);
    await fireEvent.press(screen.getByTestId('hit-in'));
    await waitFor(() => expect(screen.getByTestId('hit-answer')).toHaveTextContent("You're in."));
    expect(mockAnswer).toHaveBeenCalledWith('Xq7k2mWp9rTa', 'in');
  });

  it('sharing the link from the hit page sends hit_shared with no court, time or code', async () => {
    mockSession.value = { user: { id: 'u1' } };
    mockLoadHit.mockResolvedValue({ ...hit, role: 'host', players: [] });
    jest.spyOn(Share, 'share').mockResolvedValue({ action: 'dismissedAction', activityType: undefined });
    const analytics = captureAnalytics();
    await render(<HitScreen />);
    await waitFor(() => expect(screen.getByTestId('hit-share')).toBeTruthy());
    await fireEvent.press(screen.getByTestId('hit-share'));
    await waitFor(() => expect(analytics.events('hit_shared')).toEqual([{ from: 'hit_page', completed: false }]));
    expectNoPlace(analytics.events('hit_shared')[0], ['sample-mccarren', 'Xq7k2mWp9rTa', 'Brooklyn']);
    analytics.restore();
  });

  it('reports the host from the link as a hit report (the server adds the note)', async () => {
    mockSession.value = { user: { id: 'u1' } };
    mockLoadHit.mockResolvedValue(hit);
    await render(<HitScreen />);
    await waitFor(() => expect(screen.getByTestId('hit-report')).toHaveTextContent('Report or block salar'));
    await fireEvent.press(screen.getByTestId('hit-report'));
    expect(mockSafety).toHaveBeenCalledWith({ username: 'salar', hitCode: 'Xq7k2mWp9rTa' }, expect.any(Function));
  });

  it('a player who is in can report the host or another player, never themselves', async () => {
    mockSession.value = { user: { id: 'u1' } };
    mockLoadHit.mockResolvedValue({
      ...hit,
      role: 'in',
      note: 'Bring balls',
      players: [
        { username: 'salar', host: true },
        { username: 'nadia', host: false },
        { username: 'omar', host: false },
      ],
    });
    await render(<HitScreen />);
    await waitFor(() => expect(screen.getByTestId('hit-report')).toHaveTextContent('Report or block a player'));
    await fireEvent.press(screen.getByTestId('hit-report'));
    expect(mockSheet).toHaveBeenCalledWith('Report or block', ['salar', 'omar'], undefined, expect.any(Function));
    // Picking omar opens the usual Report or Block sheet for omar.
    mockSheet.mock.calls[0][3](1);
    // The client sends no note: report_hit records the hit's real note on the server.
    expect(mockSafety).toHaveBeenCalledWith({ username: 'omar', hitCode: 'Xq7k2mWp9rTa' }, expect.any(Function));
  });

  it('the host can report a player who joined', async () => {
    mockSession.value = { user: { id: 'u1' } };
    mockLoadHit.mockResolvedValue({
      ...hit,
      hostUsername: 'nadia',
      role: 'host',
      players: [
        { username: 'nadia', host: true },
        { username: 'omar', host: false },
      ],
    });
    await render(<HitScreen />);
    await waitFor(() => expect(screen.getByTestId('hit-report')).toHaveTextContent('Report or block omar'));
    await fireEvent.press(screen.getByTestId('hit-report'));
    expect(mockSafety).toHaveBeenCalledWith({ username: 'omar', hitCode: 'Xq7k2mWp9rTa' }, expect.any(Function));
  });

  it('the host removes a player after a confirmation, then reloads', async () => {
    mockSession.value = { user: { id: 'u1' } };
    mockLoadHit.mockResolvedValue({
      ...hit,
      hostUsername: 'nadia',
      role: 'host',
      players: [
        { username: 'nadia', host: true },
        { username: 'omar', host: false },
      ],
    });
    mockRemove.mockResolvedValue(undefined);
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    await render(<HitScreen />);
    await waitFor(() => expect(screen.getByTestId('hit-remove-omar')).toBeTruthy());
    await fireEvent.press(screen.getByTestId('hit-remove-omar'));
    const [title, body, buttons] = alert.mock.calls[0];
    expect(title).toBe('Remove omar?');
    expect(body).toMatch(/They are not told/);
    expect(mockRemove).not.toHaveBeenCalled();
    await buttons!.find((b) => b.text === 'Remove')?.onPress?.();
    expect(mockRemove).toHaveBeenCalledWith('Xq7k2mWp9rTa', 'omar');
    await waitFor(() => expect(mockLoadHit).toHaveBeenCalledTimes(2));
    alert.mockRestore();
  });

  it('a dead link can still be reported when signed in', async () => {
    mockSession.value = { user: { id: 'u1' } };
    mockLoadHit.mockResolvedValue(null);
    mockReportHit.mockResolvedValue(undefined);
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    await render(<HitScreen />);
    await waitFor(() => expect(screen.getByTestId('hit-dead-report')).toBeTruthy());
    await fireEvent.press(screen.getByTestId('hit-dead-report'));
    expect(mockSheet.mock.calls[0][1]).toEqual(['Involves someone under 18', 'Spam']);
    await mockSheet.mock.calls[0][3](0);
    expect(mockReportHit).toHaveBeenCalledWith('Xq7k2mWp9rTa', 'child_safety');
    expect(alert).toHaveBeenCalledWith('Report sent', expect.any(String));
    alert.mockRestore();
  });

  it('a dead link offers no report signed out', async () => {
    mockLoadHit.mockResolvedValue(null);
    await render(<HitScreen />);
    await waitFor(() => expect(screen.getByTestId('hit-dead')).toBeTruthy());
    expect(screen.queryByTestId('hit-dead-report')).toBeNull();
  });

  it('sends a player without confirmed age to the age gate before joining', async () => {
    mockSession.value = { user: { id: 'u1' } };
    mockGate.value = 'needs_age';
    mockLoadHit.mockResolvedValue(hit);
    await render(<HitScreen />);
    await waitFor(() => expect(screen.getByTestId('hit-in')).toBeTruthy());
    await fireEvent.press(screen.getByTestId('hit-in'));
    // Age and terms are one screen.
    expect(mockPush).toHaveBeenCalledWith('/friends/gate');
    expect(mockAnswer).not.toHaveBeenCalled();
  });

  it('a teen sees that hits are for 18 and over, and nothing of the hit', async () => {
    mockSession.value = { user: { id: 'u1' } };
    mockGate.value = 'under_18';
    mockLoadHit.mockResolvedValue(hit);
    await render(<HitScreen />);
    expect(await screen.findByTestId('hit-under-18')).toBeTruthy();
    expect(screen.queryByTestId('hit-in')).toBeNull();
    expect(screen.queryByText(hit.courtName)).toBeNull();
  });
});

describe('/hit/plan', () => {
  it('asks a signed-out player to sign in', async () => {
    mockParams.value = { courtId: 'sample-mccarren' };
    await render(<PlanScreen />);
    expect(screen.getByTestId('plan-signed-out')).toBeTruthy();
  });

  it('plans at the court, opens the hit and the share sheet with the link', async () => {
    mockSession.value = { user: { id: 'u1' } };
    mockParams.value = { courtId: 'sample-mccarren' };
    mockCreate.mockResolvedValue('Xq7k2mWp9rTa');
    const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction', activityType: undefined });
    const analytics = captureAnalytics();
    await render(<PlanScreen />);
    await waitFor(() => expect(screen.getByTestId('plan-form')).toBeTruthy());
    // Tomorrow is always offered in full when hours are unknown: pick its 9:00 am.
    const tomorrow = screen.getAllByRole('radio').find((n) => n.props.accessibilityLabel === 'Tomorrow');
    await fireEvent.press(tomorrow!);
    await fireEvent.press(screen.getByTestId('plan-time-540'));
    await fireEvent.press(screen.getByTestId('plan-submit'));
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith({ pathname: '/h/[code]', params: { code: 'Xq7k2mWp9rTa' } }));
    expect(mockCreate).toHaveBeenCalledWith(expect.objectContaining({ courtId: 'sample-mccarren', durationMin: 90, spots: 1 }));
    expect(share).toHaveBeenCalledWith({ message: expect.stringContaining('https://playpaume.com/h/Xq7k2mWp9rTa') });
    // Where it was shared from and whether the sheet says it went out: never the court, time or code.
    await waitFor(() => expect(analytics.events('hit_shared')).toEqual([{ from: 'planner', completed: true }]));
    expectNoPlace(analytics.events('hit_shared')[0], ['sample-mccarren', 'Xq7k2mWp9rTa']);
    analytics.restore();
  });

  it('starts with a court picker from Home', async () => {
    mockSession.value = { user: { id: 'u1' } };
    mockParams.value = {};
    await render(<PlanScreen />);
    expect(screen.getByTestId('plan-court-picker')).toBeTruthy();
  });

  it('explains the age gate before planning', async () => {
    mockSession.value = { user: { id: 'u1' } };
    mockGate.value = 'needs_terms';
    mockParams.value = { courtId: 'sample-mccarren' };
    await render(<PlanScreen />);
    expect(screen.getByTestId('plan-gate')).toBeTruthy();
    await fireEvent.press(screen.getByText('Continue'));
    expect(mockPush).toHaveBeenCalledWith('/friends/gate');
  });
});
