import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { TextButton } from '@/components/ui/button';
import { ChoiceRow } from '@/components/ui/choice-row';
import { EmptyState } from '@/components/ui/empty-state';
import { LinkRow } from '@/components/ui/link-row';
import { Screen } from '@/components/ui/screen';
import { Section } from '@/components/ui/section';
import { Spacing } from '@/constants/theme';
import { useSession } from '@/lib/auth/session';
import { permitGuideHref } from '@/lib/navigation';
import { loadPermit, removePermit, savePermit } from '@/lib/permits/api';
import { expiryChoices, isAcceptableExpiry, permitStatus, type PermitEntry } from '@/lib/permits/permits';

/**
 * Permit wallet (docs/specs/seasons-permits.md): note that you hold an NYC Parks season
 * permit and when it runs out, and get one reminder a week before (Settings, Notifications,
 * "Permit reminder"). Paume keeps the end date only: no permit number, no photo.
 */
export default function PermitScreen() {
  const session = useSession();
  const userId = session?.user?.id ?? null;
  const [entry, setEntry] = useState<PermitEntry | null | undefined>(undefined);
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const now = new Date();
  const choices = expiryChoices(now);

  useEffect(() => {
    if (!userId) return;
    let live = true;
    loadPermit().then(
      (e) => live && setEntry(e),
      () => {
        if (!live) return;
        setFailed(true);
        setEntry(null);
      },
    );
    return () => {
      live = false;
    };
  }, [userId]);

  async function choose(iso: string | null) {
    if (!userId || !iso || saving || !isAcceptableExpiry(iso, new Date())) return;
    setSaving(true);
    setMessage(null);
    try {
      await savePermit(userId, iso);
      setEntry({ expiresOn: iso, remindedFor: null });
    } catch {
      setMessage('That did not save. Check your connection and try again.');
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (!userId || saving) return;
    setSaving(true);
    setMessage(null);
    try {
      await removePermit(userId);
      setEntry(null);
    } catch {
      setMessage('That did not save. Check your connection and try again.');
    } finally {
      setSaving(false);
    }
  }

  if (session === null) {
    return (
      <Screen underHeader testID="permit-signed-out">
        <EmptyState
          title="Permit wallet"
          body="Sign in to note when your NYC Parks season permit runs out and get a reminder a week before."
          action={{ label: 'Sign in', onPress: () => router.push('/sign-in') }}
        />
      </Screen>
    );
  }

  const status = entry ? permitStatus(entry, now) : null;

  return (
    <Screen underHeader testID="permit-screen">
      <Section title="Your season permit" rule={false} gap={Spacing.two} testID="permit-wallet">
        {entry === undefined ? (
          <ActivityIndicator accessibilityLabel="Loading your permit" />
        ) : failed ? (
          <ThemedText testID="permit-error">Your permit did not load. Check your connection and try again.</ThemedText>
        ) : status ? (
          <View style={styles.block} testID="permit-status">
            <ThemedText>{status.headline}</ThemedText>
            {status.reminder ? (
              <ThemedText type="small" themeColor="textSecondary" testID="permit-reminder-line">
                {status.reminder}
              </ThemedText>
            ) : null}
          </View>
        ) : (
          <ThemedText testID="permit-none">
            Hold an NYC Parks season permit? Note when it runs out and Paume sends one reminder a week before.
          </ThemedText>
        )}
        {entry !== undefined && !failed ? (
          <View style={styles.block}>
            <ThemedText type="small" themeColor="textSecondary">
              Season permits are good until the end of the season they were bought for.
            </ThemedText>
            <ChoiceRow
              label="When your permit runs out"
              options={choices}
              value={entry && choices.some((c) => c.id === entry.expiresOn) ? entry.expiresOn : null}
              onChange={choose}
              testID="permit-expiry"
            />
            {entry ? <TextButton label="Remove from wallet" onPress={remove} testID="permit-remove" /> : null}
          </View>
        ) : null}
        {message ? (
          <ThemedText type="small" testID="permit-message">
            {message}
          </ThemedText>
        ) : null}
      </Section>

      <Section title="What Paume keeps" gap={Spacing.two} testID="permit-privacy">
        <ThemedText type="small" themeColor="textSecondary">
          Only the date your permit runs out, on your account, where only you can see it. Never the permit number or a
          photo of it. It is deleted 60 days after the permit runs out, or when you remove it or delete your account.
          Turn the reminder off in Settings, Notifications.
        </ThemedText>
      </Section>

      <Section title="Buying one" gap={Spacing.two}>
        <LinkRow
          href={permitGuideHref}
          title="How NYC permits work"
          subtitle="Season and single play permits, prices, and where to buy"
          testID="permit-guide-link"
        />
      </Section>
    </Screen>
  );
}

const styles = StyleSheet.create({
  block: { gap: Spacing.two },
});
