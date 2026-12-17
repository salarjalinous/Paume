import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Linking, StyleSheet, Switch, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { TextButton } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Screen } from '@/components/ui/screen';
import { Section } from '@/components/ui/section';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useAgeStatus } from '@/lib/age/band';
import { useSession } from '@/lib/auth/session';
import { loadPrefs, registerThisDevice, savePrefs } from '@/lib/notifications/api';
import { notificationPermission, requestNotificationPermission, type PermissionState } from '@/lib/notifications/device';
import { kindGroupsFor, type NotificationKind, type NotificationPrefs } from '@/lib/notifications/kinds';

/**
 * Settings, Notifications (docs/specs/notifications.md): one switch per kind and quiet
 * hours. The switches are saved on the account, so they hold on every phone. When the phone
 * has notifications off, the page says so and offers the system settings.
 */
export default function NotificationsScreen() {
  const session = useSession();
  // Teens, and accounts whose age is not answered, get no streak, friend or hit notifications.
  const age = useAgeStatus();
  const under18 = age === 'minor' || age === 'pending';
  const userId = session?.user?.id ?? null;
  const [prefs, setPrefs] = useState<NotificationPrefs | null | undefined>(undefined);
  const [permission, setPermission] = useState<PermissionState | undefined>(undefined);

  useEffect(() => {
    notificationPermission().then(setPermission, () => setPermission('denied'));
  }, []);

  useEffect(() => {
    if (!userId) return;
    let live = true;
    loadPrefs().then(
      (p) => live && setPrefs(p),
      () => live && setPrefs(null),
    );
    return () => {
      live = false;
    };
  }, [userId]);

  async function change(patch: Partial<NotificationPrefs>) {
    if (!userId || !prefs) return;
    const before = prefs;
    const next = { ...prefs, ...patch };
    if ('weekly_open' in patch && next.weekly_prompted_at === null) {
      next.weekly_prompted_at = new Date().toISOString();
      patch = { ...patch, weekly_prompted_at: next.weekly_prompted_at };
    }
    setPrefs(next);
    try {
      await savePrefs(userId, patch);
    } catch {
      setPrefs(before);
    }
  }

  async function turnOn() {
    const p = await requestNotificationPermission();
    setPermission(p);
    if (p === 'granted') await registerThisDevice().catch(() => false);
  }

  if (session === null) {
    return (
      <Screen underHeader testID="notifications-signed-out">
        <EmptyState
          title="Notifications"
          body="Sign in to hear when friends accept and when players join your hits."
          action={{ label: 'Sign in', onPress: () => router.push('/sign-in') }}
        />
      </Screen>
    );
  }

  return (
    <Screen underHeader testID="notifications-screen">
      {permission === 'denied' ? (
        <View style={styles.block} testID="notifications-off">
          <ThemedText type="default">Notifications are off for Paume on this phone.</ThemedText>
          <TextButton label="Open Settings" onPress={() => Linking.openSettings()} testID="notifications-open-settings" />
        </View>
      ) : permission === 'undetermined' ? (
        <View style={styles.block} testID="notifications-ask">
          <ThemedText type="default">
            {under18
              ? 'Turn them on to hear about your saved courts, your ratings and your permit.'
              : 'Turn them on to hear when friends accept and when players join, drop out of, or cancel a hit.'}
          </ThemedText>
          <TextButton label="Turn on notifications" onPress={turnOn} testID="notifications-turn-on" />
        </View>
      ) : null}
      <ThemedText type="small" themeColor="textSecondary" style={styles.block}>
        Paume never sends a notification about where a friend is or when they check in.
      </ThemedText>

      {prefs === undefined ? (
        <ActivityIndicator accessibilityLabel="Loading notification settings" style={styles.block} />
      ) : prefs === null ? (
        <ThemedText type="default" style={styles.block} testID="notifications-error">
          Your settings did not load. Check your connection and try again.
        </ThemedText>
      ) : (
        <>
          {kindGroupsFor(!under18).map((g) => (
            <Section key={g.title} title={g.title} gap={Spacing.one}>
              {g.kinds.map((k) => (
                <SwitchRow
                  key={k.kind}
                  label={k.label}
                  detail={k.detail}
                  value={prefs[k.kind]}
                  onChange={(on) => change({ [k.kind]: on } as Partial<Record<NotificationKind, boolean>>)}
                  testID={`notify-${k.kind}`}
                />
              ))}
            </Section>
          ))}
          {under18 ? (
            <ThemedText type="small" themeColor="textSecondary" style={styles.block} testID="notify-under-18">
              Streak reminders and friend and hit notifications are for players 18 and over.
            </ThemedText>
          ) : null}
          <Section title="Quiet hours" gap={Spacing.one}>
            <SwitchRow
              label="10 PM to 8 AM"
              detail="Messages wait until 8 AM, New York time. A reminder for a hit that has started is dropped."
              value={prefs.quiet_hours}
              onChange={(on) => change({ quiet_hours: on })}
              testID="notify-quiet_hours"
            />
            <ThemedText type="small" themeColor="textSecondary" testID="notify-planning-quiet">
              Saved court changes, rating, streak and permit notes never arrive between 9 PM and 8 AM, and at most three of
              them come in a day.
            </ThemedText>
          </Section>
        </>
      )}
    </Screen>
  );
}

function SwitchRow({
  label,
  detail,
  value,
  onChange,
  testID,
}: {
  label: string;
  detail: string;
  value: boolean;
  onChange: (on: boolean) => void;
  testID: string;
}) {
  const theme = useTheme();
  return (
    <View style={styles.row}>
      <View style={styles.text}>
        <ThemedText>{label}</ThemedText>
        <ThemedText type="small" themeColor="textSecondary">
          {detail}
        </ThemedText>
      </View>
      <Switch
        value={value}
        onValueChange={onChange}
        trackColor={{ true: theme.accent, false: theme.drawing }}
        thumbColor={theme.background}
        ios_backgroundColor={theme.drawing}
        accessibilityLabel={label}
        accessibilityHint={detail}
        testID={testID}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  block: { gap: Spacing.two, marginBottom: Spacing.three },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.three, paddingVertical: Spacing.two },
  text: { flex: 1, gap: Spacing.half },
});
