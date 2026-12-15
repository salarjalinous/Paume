import { router } from 'expo-router';
import { useState } from 'react';
import { Alert, Linking, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { PrimaryButton, TextButton } from '@/components/ui/button';
import { Screen } from '@/components/ui/screen';
import { Spacing } from '@/constants/theme';
import { acceptTerms } from '@/lib/social/api';

const RULES = [
  'Be kind. No harassment, hate, threats or sexual content.',
  'Never use Paume to follow, track or find someone who has not asked you to.',
  'Share only your own photos, and only of the court. Leave other visitors out of frame.',
  'Respect courts: no checking in at private or closed courts, follow posted rules and permits.',
  'Report anything that breaks these rules. A moderator reviews every report within a day, and accounts that break them are removed.',
];

/** Community terms, accepted once before first use of Social (App Store 1.2). */
export default function TermsScreen() {
  const [busy, setBusy] = useState(false);

  async function agree() {
    if (busy) return;
    setBusy(true);
    try {
      await acceptTerms();
      router.back();
    } catch (e) {
      Alert.alert('That did not save', e instanceof Error ? e.message : undefined);
      setBusy(false);
    }
  }

  return (
    <Screen underHeader testID="terms-screen">
      <ThemedText type="title" accessibilityRole="header">
        Community terms
      </ThemedText>
      <View style={styles.rules}>
        {RULES.map((r) => (
          <ThemedText key={r} type="default">
            {r}
          </ThemedText>
        ))}
      </View>
      <TextButton label="Read the full terms" onPress={() => Linking.openURL('https://playpaume.com/terms')} />
      <View style={styles.actions}>
        <PrimaryButton label="I agree" testID="terms-agree" onPress={agree} />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  rules: { marginTop: Spacing.four, gap: Spacing.three },
  actions: { marginTop: Spacing.four, alignItems: 'flex-start' },
});
