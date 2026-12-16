import AsyncStorage from '@react-native-async-storage/async-storage';

import { forgetThisDevice, registerThisDevice, savePrefs } from '@/lib/notifications/api';
import { toPermissionState } from '@/lib/notifications/device';
import { DEFAULT_PREFS, KIND_GROUPS, NOTIFICATION_KINDS, withDefaults } from '@/lib/notifications/kinds';
import {
  loadPrimerMemory,
  PRIMER_ALSO,
  PRIMER_BUTTON,
  PRIMER_COOLDOWN_MS,
  PRIMER_COPY,
  recordPrimerDismissed,
  shouldOfferPrimer,
  shouldOfferWeekly,
} from '@/lib/notifications/primer';
import { notificationHref } from '@/lib/notifications/routes';

jest.mock('@react-native-async-storage/async-storage', () =>
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('expo-notifications', () => ({
  IosAuthorizationStatus: { NOT_DETERMINED: 0, DENIED: 1, AUTHORIZED: 2, PROVISIONAL: 3, EPHEMERAL: 4 },
}));

const mockDevice = { permission: 'granted' as string, token: 'ExponentPushToken[abc]' as string | null };
jest.mock('@/lib/notifications/device', () => ({
  ...jest.requireActual('@/lib/notifications/device'),
  notificationPermission: jest.fn(async () => mockDevice.permission),
  expoPushToken: jest.fn(async () => mockDevice.token),
  devicePlatform: () => 'ios',
}));

const mockDb = {
  rpc: jest.fn(async (..._a: unknown[]) => ({ error: null })),
  updated: [] as unknown[],
  calls: [] as { table: string; op: string; arg?: unknown; eq?: unknown[] }[],
};
jest.mock('@/lib/supabase', () => ({
  getSupabase: () => ({
    rpc: (...a: unknown[]) => mockDb.rpc(...a),
    from: (table: string) => ({
      update: (arg: unknown) => ({
        eq: (...eq: unknown[]) => ({
          select: async () => {
            mockDb.calls.push({ table, op: 'update', arg, eq });
            return { data: mockDb.updated, error: null };
          },
        }),
      }),
      insert: async (arg: unknown) => {
        mockDb.calls.push({ table, op: 'insert', arg });
        return { error: null };
      },
      delete: () => ({
        eq: async (...eq: unknown[]) => {
          mockDb.calls.push({ table, op: 'delete', eq });
          return { error: null };
        },
      }),
    }),
  }),
}));

beforeEach(async () => {
  await AsyncStorage.clear();
  mockDb.calls = [];
  mockDb.updated = [];
  mockDb.rpc.mockClear();
  mockDevice.permission = 'granted';
  mockDevice.token = 'ExponentPushToken[abc]';
});

const NOW = new Date('2026-12-18T15:00:00Z');
const fresh = { dismissedAt: null, dismissals: 0 };

describe('primer timing', () => {
  it('offers only after a hit or an invite, never at launch or for any other reason', () => {
    for (const reason of ['hit_planned', 'hit_joined', 'invite_sent']) {
      expect(shouldOfferPrimer({ reason, permission: 'undetermined', signedIn: true, memory: fresh, now: NOW })).toBe(true);
    }
    for (const reason of ['launch', 'home', 'checkin', '']) {
      expect(shouldOfferPrimer({ reason, permission: 'undetermined', signedIn: true, memory: fresh, now: NOW })).toBe(false);
    }
  });

  it('needs a signed-in player whose phone can still ask', () => {
    const base = { reason: 'hit_planned', memory: fresh, now: NOW };
    expect(shouldOfferPrimer({ ...base, permission: 'undetermined', signedIn: false })).toBe(false);
    expect(shouldOfferPrimer({ ...base, permission: 'granted', signedIn: true })).toBe(false);
    expect(shouldOfferPrimer({ ...base, permission: 'denied', signedIn: true })).toBe(false);
    expect(shouldOfferPrimer({ ...base, permission: undefined, signedIn: true })).toBe(false);
  });

  it('waits a week after Not now and stops after three', async () => {
    const m1 = await recordPrimerDismissed(NOW);
    expect(m1.dismissals).toBe(1);
    expect(await loadPrimerMemory()).toEqual(m1);
    const ask = (memory: typeof m1, now: Date) =>
      shouldOfferPrimer({ reason: 'invite_sent', permission: 'undetermined', signedIn: true, memory, now });
    expect(ask(m1, new Date(NOW.getTime() + PRIMER_COOLDOWN_MS - 1))).toBe(false);
    expect(ask(m1, new Date(NOW.getTime() + PRIMER_COOLDOWN_MS))).toBe(true);
    await recordPrimerDismissed(NOW);
    const m3 = await recordPrimerDismissed(NOW);
    expect(m3.dismissals).toBe(3);
    expect(ask(m3, new Date(NOW.getTime() + 10 * PRIMER_COOLDOWN_MS))).toBe(false);
  });

  it('asks about the weekly note once, with notifications on and the note off', () => {
    expect(shouldOfferWeekly({ permission: 'granted', prefs: DEFAULT_PREFS })).toBe(true);
    expect(shouldOfferWeekly({ permission: 'undetermined', prefs: DEFAULT_PREFS })).toBe(false);
    expect(shouldOfferWeekly({ permission: 'granted', prefs: { ...DEFAULT_PREFS, weekly_prompted_at: '2026-12-18' } })).toBe(
      false,
    );
    expect(shouldOfferWeekly({ permission: 'granted', prefs: { ...DEFAULT_PREFS, weekly_open: true } })).toBe(false);
    expect(shouldOfferWeekly({ permission: 'granted', prefs: null })).toBe(false);
  });
});

describe('kinds and defaults', () => {
  it('has a setting for every kind, weekly off by default and quiet hours on', () => {
    const listed = KIND_GROUPS.flatMap((g) => g.kinds.map((k) => k.kind)).sort();
    expect(listed).toEqual([...NOTIFICATION_KINDS].sort());
    expect(DEFAULT_PREFS.weekly_open).toBe(false);
    expect(DEFAULT_PREFS.quiet_hours).toBe(true);
    expect(NOTIFICATION_KINDS.some((k) => /checkin|check_in|location/.test(k))).toBe(false);
  });

  it('fills a missing or partial row with the defaults', () => {
    expect(withDefaults(null)).toEqual(DEFAULT_PREFS);
    expect(withDefaults({ hit_left: false, weekly_open: true, junk: 1 })).toEqual({
      ...DEFAULT_PREFS,
      hit_left: false,
      weekly_open: true,
    });
  });
});

describe('notification routes', () => {
  it('opens a hit, friend requests, a court or Home', () => {
    expect(notificationHref({ url: '/friends' })).toBe('/friends');
    expect(notificationHref({ url: '/home' })).toBe('/home');
    expect(notificationHref({ url: '/h/NTFhit234567' })).toEqual({ pathname: '/h/[code]', params: { code: 'NTFhit234567' } });
    expect(notificationHref({ url: '/court/b3200000-0000-0000-0000-000000000001' })).toEqual({
      pathname: '/court/[id]',
      params: { id: 'b3200000-0000-0000-0000-000000000001' },
    });
  });

  it('opens nothing for anything else', () => {
    for (const data of [
      null,
      undefined,
      'x',
      {},
      { url: 5 },
      { url: 'https://evil.example/friends' },
      { url: '/friends/../account' },
      { url: '/h/short' },
      { url: '/court/not-a-uuid' },
      { url: '/checkin' },
    ]) {
      expect(notificationHref(data)).toBeNull();
    }
  });
});

describe('permission state', () => {
  it('reads granted, provisional, askable and off for good', () => {
    expect(toPermissionState({ granted: true, canAskAgain: true })).toBe('granted');
    expect(toPermissionState({ granted: false, canAskAgain: true, ios: { status: 3 } })).toBe('granted');
    expect(toPermissionState({ granted: false, canAskAgain: true, ios: { status: 0 } })).toBe('undetermined');
    expect(toPermissionState({ granted: false, canAskAgain: false, ios: { status: 1 } })).toBe('denied');
  });
});

describe('device registration', () => {
  it('saves the token only when notifications are allowed', async () => {
    mockDevice.permission = 'undetermined';
    expect(await registerThisDevice()).toBe(false);
    expect(mockDb.rpc).not.toHaveBeenCalled();
    mockDevice.permission = 'granted';
    expect(await registerThisDevice()).toBe(true);
    expect(mockDb.rpc).toHaveBeenCalledWith('register_push_token', { p_token: 'ExponentPushToken[abc]', p_platform: 'ios' });
  });

  it('sign out removes this phone\'s token', async () => {
    await registerThisDevice();
    await forgetThisDevice();
    expect(mockDb.calls).toContainEqual({ table: 'push_tokens', op: 'delete', eq: ['token', 'ExponentPushToken[abc]'] });
    mockDb.calls = [];
    await forgetThisDevice();
    expect(mockDb.calls).toEqual([]);
  });

  it('saves switches on the existing row, or makes one', async () => {
    mockDb.updated = [{ user_id: 'u1' }];
    await savePrefs('u1', { hit_left: false });
    expect(mockDb.calls).toEqual([
      { table: 'notification_prefs', op: 'update', arg: { hit_left: false }, eq: ['user_id', 'u1'] },
    ]);
    mockDb.calls = [];
    mockDb.updated = [];
    await savePrefs('u1', { weekly_open: true });
    expect(mockDb.calls[1]).toEqual({ table: 'notification_prefs', op: 'insert', arg: { user_id: 'u1', weekly_open: true } });
  });
});

describe('primer copy (App Store 5.1.1(iv))', () => {
  it('every primer names the reminders about your own play and says Continue', () => {
    expect(PRIMER_BUTTON).toBe('Continue');
    for (const c of Object.values(PRIMER_COPY)) {
      expect(c.body.endsWith(` ${PRIMER_ALSO}`)).toBe(true);
    }
    expect(PRIMER_ALSO).toBe(
      "Plus reminders about your own play, like your streak or rating yesterday's court. Turn any off in Settings.",
    );
  });
});
