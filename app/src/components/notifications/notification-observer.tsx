import { router } from 'expo-router';
import { useEffect } from 'react';

import { useSession } from '@/lib/auth/session';
import { registerThisDevice } from '@/lib/notifications/api';
import { onNotificationTap, showWhileOpen } from '@/lib/notifications/device';
import { notificationHref } from '@/lib/notifications/routes';

/**
 * Mounted once under the root stack. Opens the screen a tapped notification points to (a
 * hit, friend requests, a court, Home), and refreshes this phone's token for the signed-in
 * player when notifications are already allowed. It never asks for permission: only a
 * primer the player tapped does.
 */
export function NotificationObserver() {
  const session = useSession();
  const userId = session?.user?.id ?? null;

  useEffect(() => {
    showWhileOpen();
    return onNotificationTap((data) => {
      const href = notificationHref(data);
      if (href) router.push(href);
    });
  }, []);

  useEffect(() => {
    if (userId) registerThisDevice().catch(() => undefined);
  }, [userId]);

  return null;
}
