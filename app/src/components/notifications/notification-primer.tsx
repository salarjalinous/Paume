import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { TextButton } from '@/components/ui/button';
import { ChalkLine } from '@/components/ui/chalk-line';
import { Spacing } from '@/constants/theme';
import { useSession } from '@/lib/auth/session';
import { loadPrefs, registerThisDevice, savePrefs } from '@/lib/notifications/api';
import { notificationPermission, requestNotificationPermission } from '@/lib/notifications/device';
import {
  loadPrimerMemory,
  PRIMER_COPY,
  recordPrimerDismissed,
  shouldOfferPrimer,
  shouldOfferWeekly,
  WEEKLY_COPY,
  type PrimerReason,
} from '@/lib/notifications/primer';

type Stage = 'hidden' | 'ask' | 'weekly' | 'done';

/**
 * The notifications primer (Privacy item 4), shown inline right after the action it is for:
 * a hit planned or joined, or a friend invite sent. Explains the value first; the OS prompt
 * appears only after "Turn on notifications". Then asks once about the Friday note, which
 * is off by default. "Not now" waits a week; Paume works the same without notifications.
 */
export function NotificationPrimer({ reason, now }: { reason: PrimerReason; now?: Date }) {
  const session = useSession();
  const userId = session?.user?.id ?? null;
  const [stage, setStage] = useState<Stage>('hidden');

  useEffect(() => {
    if (!userId) return;
    let live = true;
    (async () => {
      const [permission, memory] = await Promise.all([notificationPermission(), loadPrimerMemory()]);
      if (!live) return;
      if (shouldOfferPrimer({ reason, permission, signedIn: true, memory, now: now ?? new Date() })) {
        setStage('ask');
        return;
      }
      if (permission === 'granted') {
        const prefs = await loadPrefs().catch(() => null);
        if (live && shouldOfferWeekly({ permission, prefs })) setStage('weekly');
      }
    })().catch(() => undefined);
    return () => {
      live = false;
    };
  }, [userId, reason, now]);

  async function turnOn() {
    const permission = await requestNotificationPermission();
    if (permission !== 'granted') {
      setStage('hidden');
      return;
    }
    await registerThisDevice().catch(() => false);
    const prefs = await loadPrefs().catch(() => null);
    setStage(shouldOfferWeekly({ permission, prefs }) ? 'weekly' : 'done');
  }

  async function notNow() {
    setStage('hidden');
    await recordPrimerDismissed(now ?? new Date());
  }

  async function weekly(on: boolean) {
    setStage('done');
    if (!userId) return;
    await savePrefs(userId, { weekly_open: on, weekly_prompted_at: new Date().toISOString() }).catch(() => undefined);
  }

  if (!userId || stage === 'hidden') return null;

  return (
    <View style={styles.wrap} testID="notification-primer">
      <ChalkLine />
      {stage === 'ask' ? (
        <View style={styles.block}>
          <ThemedText type="smallBold" accessibilityRole="header">
            {PRIMER_COPY[reason].title}
          </ThemedText>
          <ThemedText type="default" themeColor="textSecondary">
            {PRIMER_COPY[reason].body}
          </ThemedText>
          <View style={styles.actions}>
            <TextButton label="Turn on notifications" onPress={turnOn} testID="notification-primer-on" />
            <TextButton label="Not now" onPress={notNow} testID="notification-primer-not-now" />
          </View>
        </View>
      ) : stage === 'weekly' ? (
        <View style={styles.block} testID="notification-primer-weekly">
          <ThemedText type="smallBold" accessibilityRole="header">
            {WEEKLY_COPY.title}
          </ThemedText>
          <ThemedText type="default" themeColor="textSecondary">
            {WEEKLY_COPY.body}
          </ThemedText>
          <View style={styles.actions}>
            <TextButton label="Yes, on Fridays" onPress={() => weekly(true)} testID="notification-weekly-yes" />
            <TextButton label="No thanks" onPress={() => weekly(false)} testID="notification-weekly-no" />
          </View>
        </View>
      ) : (
        <ThemedText type="default" themeColor="textSecondary" style={styles.block} testID="notification-primer-done">
          Notifications are on. Change them in Settings, Notifications.
        </ThemedText>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { marginTop: Spacing.four, gap: Spacing.three },
  block: { gap: Spacing.two },
  actions: { flexDirection: 'row', flexWrap: 'wrap', columnGap: Spacing.four },
});
