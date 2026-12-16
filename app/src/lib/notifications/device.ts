import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { AndroidImportance, IosAuthorizationStatus } from 'expo-notifications';
import { Platform } from 'react-native';

/**
 * The only file that talks to expo-notifications (SDK 58 docs:
 * docs.expo.dev/versions/v58.0.0/sdk/notifications). Every call is safe on web and in tests,
 * where it reports notifications as unavailable.
 */

export type PermissionState = 'granted' | 'undetermined' | 'denied';

export const ANDROID_CHANNEL = 'default';

const supported = Platform.OS === 'ios' || Platform.OS === 'android';

type Status = { granted: boolean; canAskAgain: boolean; ios?: { status?: number } | null };

/** Granted (including iOS provisional), still askable, or off for good (only Settings can change it). */
export function toPermissionState(p: Status): PermissionState {
  const iosStatus = p.ios?.status;
  if (
    p.granted ||
    iosStatus === IosAuthorizationStatus.PROVISIONAL ||
    iosStatus === IosAuthorizationStatus.EPHEMERAL
  ) {
    return 'granted';
  }
  return p.canAskAgain ? 'undetermined' : 'denied';
}

export async function notificationPermission(): Promise<PermissionState> {
  if (!supported) return 'denied';
  try {
    return toPermissionState(await Notifications.getPermissionsAsync());
  } catch {
    return 'denied';
  }
}

/** Android 13+ shows the permission prompt only once a channel exists. */
async function ensureChannel(): Promise<void> {
  if (Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync(ANDROID_CHANNEL, {
    name: 'Friends and hits',
    importance: AndroidImportance.DEFAULT,
  });
}

/** Shows the OS prompt. Call only from a primer the player tapped, never at launch. */
export async function requestNotificationPermission(): Promise<PermissionState> {
  if (!supported) return 'denied';
  try {
    await ensureChannel();
    return toPermissionState(
      await Notifications.requestPermissionsAsync({ ios: { allowAlert: true, allowBadge: false, allowSound: true } }),
    );
  } catch {
    return 'denied';
  }
}

/** This device's Expo push token, or null (no permission, no network, simulator). */
export async function expoPushToken(): Promise<string | null> {
  if (!supported) return null;
  try {
    await ensureChannel();
    const extra = Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined;
    const projectId = extra?.eas?.projectId ?? Constants.easConfig?.projectId;
    const token = await Notifications.getExpoPushTokenAsync(projectId ? { projectId } : undefined);
    return typeof token?.data === 'string' ? token.data : null;
  } catch {
    return null;
  }
}

export const devicePlatform = (): 'ios' | 'android' | null =>
  Platform.OS === 'ios' || Platform.OS === 'android' ? Platform.OS : null;

let handlerSet = false;

/** While the app is open, show the banner quietly: no sound, no badge. */
export function showWhileOpen(): void {
  if (!supported || handlerSet) return;
  handlerSet = true;
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: false,
      shouldSetBadge: false,
    }),
  });
}

type ResponseLike = { notification: { request: { content: { data?: unknown } } } };

/**
 * Calls `open` with the data of the notification the player tapped: the one that launched
 * the app, then each later tap. Returns the unsubscribe.
 */
export function onNotificationTap(open: (data: unknown) => void): () => void {
  if (!supported) return () => {};
  let live = true;
  const handle = (r: ResponseLike | null) => {
    if (!live || !r) return;
    open(r.notification.request.content.data);
    Notifications.clearLastNotificationResponseAsync().catch(() => undefined);
  };
  Notifications.getLastNotificationResponseAsync().then(handle, () => undefined);
  const sub = Notifications.addNotificationResponseReceivedListener(handle);
  return () => {
    live = false;
    sub.remove();
  };
}
