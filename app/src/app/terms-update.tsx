import { router } from 'expo-router';
import { useState } from 'react';
import { Alert, Linking, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { PrimaryButton, TextButton } from '@/components/ui/button';
import { Screen } from '@/components/ui/screen';
import { Spacing } from '@/constants/theme';
import { signOut } from '@/lib/auth/profile';
import { PRIVACY_URL, TERMS_URL } from '@/lib/legal/links';
import { acceptCurrentTerms } from '@/lib/legal/terms';

/**
 * Asked once on launch when the server's terms version is newer than the one on the profile
 * (components/legal/terms-check.tsx, docs/specs/auth.md, Terms). Agreeing records the current
 * version (accept_terms); the age band is never touched here. Signing out is the other way out.
 */
export default function TermsUpdateScreen() {
  const [busy, setBusy] = useState(false);

  async function agree() {
    if (busy) return;
    setBusy(true);
    try {
      await acceptCurrentTerms();
      router.back();
    } catch {
      Alert.alert('That did not save', 'Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  }

  async function leave() {
    await signOut().catch(() => undefined);
    router.back();
  }

  return (
    <Screen underHeader testID="terms-update">
      <ThemedText type="title" accessibilityRole="header">
        We updated our terms
      </ThemedText>
      <ThemedText type="default" style={styles.body}>
        The Terms of use and the Privacy policy have changed since you agreed to them. Read them, then agree to keep
        using your account.
      </ThemedText>
      <View style={styles.links}>
        <TextButton label="Terms of use" testID="terms-update-terms" onPress={() => Linking.openURL(TERMS_URL)} />
        <TextButton label="Privacy policy" testID="terms-update-privacy" onPress={() => Linking.openURL(PRIVACY_URL)} />
      </View>
      <View style={styles.actions}>
        <PrimaryButton label={busy ? 'Saving' : 'I agree'} testID="terms-update-agree" onPress={agree} />
        <TextButton label="Sign out" testID="terms-update-sign-out" onPress={leave} />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  body: { marginTop: Spacing.three },
  links: { marginTop: Spacing.four, gap: Spacing.two, alignItems: 'flex-start' },
  actions: { marginTop: Spacing.five, gap: Spacing.two, alignItems: 'flex-start' },
});
