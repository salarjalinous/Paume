import { router, type Href } from 'expo-router';
import { useEffect, useState } from 'react';
import { Alert, Linking, Pressable, ScrollView, StyleSheet, Switch, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { ThemePicker } from '@/components/ui/theme-picker';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { analyticsOptedOut, setAnalyticsOptOut } from '@/lib/analytics';
import { AccountDeletionHeld, APPLE_MANUAL_REVOKE, deleteAccount, signOut, useProfile } from '@/lib/auth/profile';
import { isModerator } from '@/lib/moderation/api';
import { getSupabase } from '@/lib/supabase';
import { REPORT_PROMISE } from '@/lib/social/rules';

/**
 * Settings, linked from Stadium. Open to everyone: theme, analytics and links work signed out.
 * Signed in adds sign out, moderation and in-app deletion (App Store 5.1.1(v)).
 */
export default function AccountScreen() {
  const theme = useTheme();
  const { profile } = useProfile();
  const [busy, setBusy] = useState(false);
  const [optedOut, setOptedOut] = useState(analyticsOptedOut);
  const [moderator, setModerator] = useState(false);
  useEffect(() => {
    if (profile) isModerator().then(setModerator);
  }, [profile]);

  async function toggleAnalytics(off: boolean) {
    setOptedOut(off);
    await setAnalyticsOptOut(off);
    if (profile) await getSupabase()?.from('profiles').update({ analytics_opt_out: off }).eq('id', profile.id);
  }

  async function confirmSignOut() {
    await signOut();
    router.dismissAll();
  }

  function confirmDelete() {
    Alert.alert(
      'Delete your account?',
      'This deletes your check-ins, points, ratings, rankings, saved courts, hits, friends, and photos. It cannot be undone.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            setBusy(true);
            try {
              const { appleRevoked } = await deleteAccount({ revokeApple: true });
              router.dismissAll();
              if (appleRevoked === false) Alert.alert('Your account is deleted', APPLE_MANUAL_REVOKE);
            } catch (e) {
              if (e instanceof AccountDeletionHeld) Alert.alert('Deletion is on hold', e.message);
              else Alert.alert('Could not delete', 'Check your connection and try again.');
            } finally {
              setBusy(false);
            }
          },
        },
      ],
    );
  }

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: theme.background }}
      contentContainerStyle={styles.fill}
      testID="account-screen">
      {/* The header already says Settings; the page names the account only when there is a name. */}
      {profile?.username ? (
        <ThemedText type="subtitle" testID="account-username">
          {profile.username}
        </ThemedText>
      ) : null}
      {profile && !profile.username ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => router.push({ pathname: '/choose-username', params: { next: 'profile' } })}
          testID="account-choose-username"
          style={styles.row}>
          <ThemedText>Choose a username</ThemedText>
          <ThemedText type="small" themeColor="textSecondary">
            It signs every check-in stamp and is the only thing other players see.
          </ThemedText>
        </Pressable>
      ) : null}
      {profile ? (
        <Pressable
          accessibilityRole="button"
          onPress={confirmSignOut}
          testID="account-sign-out"
          style={styles.row}>
          <ThemedText>Sign out</ThemedText>
        </Pressable>
      ) : profile === null ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => router.push({ pathname: '/sign-in', params: { next: 'profile' } })}
          testID="account-sign-in"
          style={styles.row}>
          <ThemedText>Sign in</ThemedText>
          <ThemedText type="small" themeColor="textSecondary">
            To check in, rate courts and keep your Stadium.
          </ThemedText>
        </Pressable>
      ) : null}
      <View style={styles.switchRow}>
        <View style={{ flex: 1 }}>
          <ThemedText>Share usage analytics</ThemedText>
          <ThemedText type="small" themeColor="textSecondary">
            Anonymous app usage, never your location. Helps us fix what is broken.
          </ThemedText>
        </View>
        <Switch
          value={!optedOut}
          onValueChange={(on) => toggleAnalytics(!on)}
          trackColor={{ true: theme.accent, false: theme.drawing }}
          thumbColor={theme.background}
          ios_backgroundColor={theme.drawing}
          accessibilityLabel="Share usage analytics"
          testID="account-analytics"
        />
      </View>
      <Pressable
        accessibilityRole="button"
        testID="account-notifications"
        onPress={() => router.push('/notifications')}
        style={styles.row}>
        <ThemedText>Notifications</ThemedText>
        <ThemedText type="small" themeColor="textSecondary">
          Friend requests, hits, saved court changes and reminders.
        </ThemedText>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        testID="account-seasons"
        onPress={() => router.push('/seasons' as Href)}
        style={styles.row}>
        <ThemedText>Season calendar and permit</ThemedText>
        <ThemedText type="small" themeColor="textSecondary">
          When courts open and close, and a reminder before your permit runs out.
        </ThemedText>
      </Pressable>
      <ThemePicker />
      <Pressable
        accessibilityRole="link"
        onPress={() => Linking.openURL('https://playpaume.com/guidelines')}
        style={styles.row}>
        <ThemedText>Community guidelines</ThemedText>
      </Pressable>
      <Pressable
        accessibilityRole="link"
        onPress={() => Linking.openURL('https://playpaume.com/privacy')}
        style={styles.row}>
        <ThemedText>Privacy policy</ThemedText>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        testID="account-open-source"
        onPress={() => router.push('/open-source' as Href)}
        style={styles.row}>
        <ThemedText>Open source notices</ThemedText>
      </Pressable>
      <Pressable
        accessibilityRole="link"
        testID="account-contact"
        onPress={() => Linking.openURL('mailto:hello@playpaume.com?subject=Paume%20support')}
        style={styles.row}>
        <ThemedText>Contact and safety</ThemedText>
        <ThemedText type="small" themeColor="textSecondary">
          hello@playpaume.com. {REPORT_PROMISE}
        </ThemedText>
      </Pressable>
      {moderator ? (
        <Pressable
          accessibilityRole="button"
          testID="account-moderation"
          onPress={() => router.push('/moderation')}
          style={styles.row}>
          <ThemedText>Moderation</ThemedText>
          <ThemedText type="small" themeColor="textSecondary">
            Reports waiting for review
          </ThemedText>
        </Pressable>
      ) : null}
      {profile ? (
        <Pressable
          accessibilityRole="button"
          disabled={busy}
          onPress={confirmDelete}
          style={styles.row}
          testID="account-delete">
          <ThemedText style={{ color: theme.accent }}>{busy ? 'Deleting' : 'Delete account'}</ThemedText>
        </Pressable>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  fill: { padding: Spacing.four, gap: Spacing.three },
  row: { paddingVertical: Spacing.two },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.three, paddingVertical: Spacing.two },
});
