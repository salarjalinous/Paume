import AsyncStorage from '@react-native-async-storage/async-storage';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { router } from 'expo-router';
import { Linking } from 'react-native';

import NotificationsScreen from '@/app/notifications';
import { NotificationObserver } from '@/components/notifications/notification-observer';
import { NotificationPrimer } from '@/components/notifications/notification-primer';
import { loadPrefs, registerThisDevice, savePrefs } from '@/lib/notifications/api';
import { requestNotificationPermission } from '@/lib/notifications/device';
import { DEFAULT_PREFS, type NotificationPrefs } from '@/lib/notifications/kinds';
import { recordPrimerDismissed } from '@/lib/notifications/primer';

jest.mock('@react-native-async-storage/async-storage', () =>
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('expo-router', () => ({ router: { push: jest.fn() }, Link: () => null }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('@/lib/supabase', () => ({ getSupabase: () => null }));

const mockSession: { value: unknown } = { value: { user: { id: 'u1' } } };
jest.mock('@/lib/auth/session', () => ({ useSession: () => mockSession.value }));

const mockState: { permission: string; afterRequest: string; prefs: NotificationPrefs; tap: ((d: unknown) => void) | null } = {
  permission: 'undetermined',
  afterRequest: 'granted',
  prefs: { ...DEFAULT_PREFS },
  tap: null,
};
jest.mock('@/lib/notifications/device', () => ({
  notificationPermission: jest.fn(async () => mockState.permission),
  requestNotificationPermission: jest.fn(async () => {
    mockState.permission = mockState.afterRequest;
    return mockState.afterRequest;
  }),
  showWhileOpen: jest.fn(),
  onNotificationTap: jest.fn((open: (d: unknown) => void) => {
    mockState.tap = open;
    return () => {
      mockState.tap = null;
    };
  }),
}));
jest.mock('@/lib/notifications/api', () => ({
  registerThisDevice: jest.fn(async () => true),
  loadPrefs: jest.fn(async () => mockState.prefs),
  savePrefs: jest.fn(async () => undefined),
}));

beforeEach(async () => {
  jest.clearAllMocks();
  await AsyncStorage.clear();
  mockSession.value = { user: { id: 'u1' } };
  mockState.permission = 'undetermined';
  mockState.afterRequest = 'granted';
  mockState.prefs = { ...DEFAULT_PREFS };
});

describe('NotificationPrimer', () => {
  it('explains first; the OS prompt comes only after the tap, then the weekly question once', async () => {
    await render(<NotificationPrimer reason="hit_planned" />);
    await waitFor(() => expect(screen.getByText('Know when someone is in')).toBeTruthy());
    expect(requestNotificationPermission).not.toHaveBeenCalled();
    // App Store 5.1.1(iv): the button says only "Continue", and the body names every kind.
    expect(screen.getByTestId('notification-primer-on')).toHaveTextContent('Continue');
    expect(
      screen.getByText(/Plus reminders about your own play, like your streak or rating yesterday's court\. Turn any off in Settings\.$/),
    ).toBeTruthy();
    await fireEvent.press(screen.getByTestId('notification-primer-on'));
    await waitFor(() => expect(screen.getByTestId('notification-primer-weekly')).toBeTruthy());
    expect(requestNotificationPermission).toHaveBeenCalledTimes(1);
    expect(registerThisDevice).toHaveBeenCalled();
    await fireEvent.press(screen.getByTestId('notification-weekly-yes'));
    await waitFor(() => expect(screen.getByTestId('notification-primer-done')).toBeTruthy());
    expect(savePrefs).toHaveBeenCalledWith('u1', expect.objectContaining({ weekly_open: true, weekly_prompted_at: expect.any(String) }));
  });

  it('No thanks records the question without turning the note on', async () => {
    mockState.permission = 'granted';
    await render(<NotificationPrimer reason="invite_sent" />);
    await waitFor(() => expect(screen.getByTestId('notification-primer-weekly')).toBeTruthy());
    await fireEvent.press(screen.getByTestId('notification-weekly-no'));
    expect(savePrefs).toHaveBeenCalledWith('u1', expect.objectContaining({ weekly_open: false }));
  });

  it('shows nothing once the weekly question was asked and notifications are on', async () => {
    mockState.permission = 'granted';
    mockState.prefs = { ...DEFAULT_PREFS, weekly_prompted_at: '2026-12-10T00:00:00Z' };
    await render(<NotificationPrimer reason="hit_joined" />);
    await waitFor(() => expect(loadPrefs).toHaveBeenCalled());
    expect(screen.queryByTestId('notification-primer')).toBeNull();
  });

  it('a denial hides it and the app carries on', async () => {
    mockState.afterRequest = 'denied';
    await render(<NotificationPrimer reason="hit_joined" />);
    await waitFor(() => expect(screen.getByText('Hear if plans change')).toBeTruthy());
    await fireEvent.press(screen.getByTestId('notification-primer-on'));
    await waitFor(() => expect(screen.queryByTestId('notification-primer')).toBeNull());
    expect(registerThisDevice).not.toHaveBeenCalled();
  });

  it('Not now hides it for a week', async () => {
    const now = new Date('2026-12-18T15:00:00Z');
    await render(<NotificationPrimer reason="invite_sent" now={now} />);
    await waitFor(() => expect(screen.getByTestId('notification-primer-not-now')).toBeTruthy());
    await fireEvent.press(screen.getByTestId('notification-primer-not-now'));
    await waitFor(() => expect(screen.queryByTestId('notification-primer')).toBeNull());
    await render(<NotificationPrimer reason="invite_sent" now={new Date('2026-12-20T15:00:00Z')} />);
    await waitFor(() => expect(loadPrefs).not.toHaveBeenCalled());
    expect(screen.queryByTestId('notification-primer')).toBeNull();
  });

  it('is never shown when off for good, or signed out', async () => {
    mockState.permission = 'denied';
    await render(<NotificationPrimer reason="hit_planned" />);
    expect(screen.queryByTestId('notification-primer')).toBeNull();
    mockSession.value = null;
    mockState.permission = 'undetermined';
    await render(<NotificationPrimer reason="hit_planned" />);
    expect(screen.queryByTestId('notification-primer')).toBeNull();
  });

  it('respects three dismissals', async () => {
    const t = new Date('2026-01-01T00:00:00Z');
    await recordPrimerDismissed(t);
    await recordPrimerDismissed(t);
    await recordPrimerDismissed(t);
    await render(<NotificationPrimer reason="hit_planned" />);
    await new Promise((r) => setTimeout(r, 10));
    expect(screen.queryByTestId('notification-primer')).toBeNull();
  });
});

describe('Settings, Notifications', () => {
  it('has a labeled switch per kind and saves each change', async () => {
    mockState.permission = 'granted';
    await render(<NotificationsScreen />);
    await waitFor(() => expect(screen.getByTestId('notify-hit_left')).toBeTruthy());
    for (const k of ['friend_request', 'friend_accepted', 'hit_joined', 'hit_left', 'hit_cancelled', 'hit_reminder', 'weekly_open', 'quiet_hours']) {
      expect(screen.getByTestId(`notify-${k}`).props.accessibilityLabel).toBeTruthy();
    }
    expect(screen.getByTestId('notify-weekly_open').props.value).toBe(false);
    expect(screen.getByTestId('notify-quiet_hours').props.value).toBe(true);
    await fireEvent(screen.getByTestId('notify-hit_left'), 'valueChange', false);
    expect(savePrefs).toHaveBeenCalledWith('u1', { hit_left: false });
    expect(screen.getByTestId('notify-hit_left').props.value).toBe(false);
    // Turning the weekly note on here counts as having been asked.
    await fireEvent(screen.getByTestId('notify-weekly_open'), 'valueChange', true);
    expect(savePrefs).toHaveBeenLastCalledWith('u1', { weekly_open: true, weekly_prompted_at: expect.any(String) });
    expect(screen.queryByTestId('notifications-off')).toBeNull();
    expect(screen.queryByTestId('notifications-ask')).toBeNull();
  });

  it('rolls a switch back when saving fails', async () => {
    (savePrefs as jest.Mock).mockRejectedValueOnce(new Error('offline'));
    await render(<NotificationsScreen />);
    await waitFor(() => expect(screen.getByTestId('notify-hit_reminder')).toBeTruthy());
    await fireEvent(screen.getByTestId('notify-hit_reminder'), 'valueChange', false);
    await waitFor(() => expect(screen.getByTestId('notify-hit_reminder').props.value).toBe(true));
  });

  it('points to the system settings when notifications are off for good', async () => {
    mockState.permission = 'denied';
    const open = jest.spyOn(Linking, 'openSettings').mockResolvedValue(undefined as never);
    await render(<NotificationsScreen />);
    await waitFor(() => expect(screen.getByTestId('notifications-off')).toBeTruthy());
    await fireEvent.press(screen.getByTestId('notifications-open-settings'));
    expect(open).toHaveBeenCalled();
  });

  it('offers to turn them on when the phone has not been asked', async () => {
    await render(<NotificationsScreen />);
    await waitFor(() => expect(screen.getByTestId('notifications-ask')).toBeTruthy());
    await fireEvent.press(screen.getByTestId('notifications-turn-on'));
    await waitFor(() => expect(registerThisDevice).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByTestId('notifications-ask')).toBeNull());
  });

  it('asks a signed-out player to sign in', async () => {
    mockSession.value = null;
    await render(<NotificationsScreen />);
    expect(screen.getByTestId('notifications-signed-out')).toBeTruthy();
  });
});

describe('NotificationObserver', () => {
  it('opens the screen a tapped notification points to, and ignores anything else', async () => {
    await render(<NotificationObserver />);
    expect(mockState.tap).toBeTruthy();
    mockState.tap?.({ url: '/h/NTFhit234567' });
    expect(router.push).toHaveBeenLastCalledWith({ pathname: '/h/[code]', params: { code: 'NTFhit234567' } });
    mockState.tap?.({ url: '/friends' });
    expect(router.push).toHaveBeenLastCalledWith('/friends');
    mockState.tap?.({ url: '/court/b3200000-0000-0000-0000-000000000001' });
    expect(router.push).toHaveBeenLastCalledWith({ pathname: '/court/[id]', params: { id: 'b3200000-0000-0000-0000-000000000001' } });
    (router.push as jest.Mock).mockClear();
    mockState.tap?.({ url: 'https://evil.example' });
    expect(router.push).not.toHaveBeenCalled();
  });

  it('refreshes the token when signed in and never prompts at launch', async () => {
    await render(<NotificationObserver />);
    await waitFor(() => expect(registerThisDevice).toHaveBeenCalled());
    expect(requestNotificationPermission).not.toHaveBeenCalled();
    jest.clearAllMocks();
    mockSession.value = null;
    await render(<NotificationObserver />);
    expect(registerThisDevice).not.toHaveBeenCalled();
  });
});

describe('app.json', () => {
  const config = require('../../../../app.json').expo;
  it('configures expo-notifications without background modes, and background location stays blocked', () => {
    const plugin = config.plugins.find((p: unknown) => Array.isArray(p) && p[0] === 'expo-notifications');
    expect(plugin).toBeTruthy();
    expect(plugin[1].enableBackgroundRemoteNotifications).not.toBe(true);
    expect(config.android.blockedPermissions).toContain('android.permission.ACCESS_BACKGROUND_LOCATION');
    expect(config.ios.infoPlist?.UIBackgroundModes ?? []).not.toContain('location');
  });
});
