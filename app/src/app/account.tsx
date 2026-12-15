import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Alert, Linking, Pressable, ScrollView, StyleSheet, Switch, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { ThemePicker } from '@/components/ui/theme-picker';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { analyticsOptedOut, setAnalyticsOptOut } from '@/lib/analytics';
import { deleteAccount, signOut, useProfile } from '@/lib/auth/profile';
import { isModerator } from '@/lib/moderation/api';
import { getSupabase } from '@/lib/supabase';

/** Account and settings: sign out, theme, analytics, in-app deletion (App Store 5.1.1(v)). Linked from Stadium. */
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
      'This deletes your check-ins, points, and photos. It cannot be undone.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            setBusy(true);
            try {
              await deleteAccount();
              router.dismissAll();
            } catch {
              Alert.alert('Could not delete', 'Check your connection and try again.');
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
      <ThemedText type="subtitle">{profile?.username ?? 'Account'}</ThemedText>
      <Pressable
        accessibilityRole="button"
        onPress={confirmSignOut}
        testID="account-sign-out"
        style={styles.row}>
        <ThemedText>Sign out</ThemedText>
      </Pressable>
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
        accessibilityRole="link"
        testID="account-contact"
        onPress={() => Linking.openURL('mailto:hello@playpaume.com?subject=Paume%20support')}
        style={styles.row}>
        <ThemedText>Contact and safety</ThemedText>
        <ThemedText type="small" themeColor="textSecondary">
          hello@playpaume.com. We answer safety reports within a day.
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
      <Pressable
        accessibilityRole="button"
        disabled={busy}
        onPress={confirmDelete}
        style={styles.row}
        testID="account-delete">
        <ThemedText style={{ color: theme.accent }}>{busy ? 'Deleting' : 'Delete account'}</ThemedText>
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  fill: { padding: Spacing.four, gap: Spacing.three },
  row: { paddingVertical: Spacing.two },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.three, paddingVertical: Spacing.two },
});
