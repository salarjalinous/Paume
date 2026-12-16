import { router, useLocalSearchParams } from 'expo-router';
import { useRef, useState, type ComponentRef } from 'react';
import { Alert, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { StampCard } from '@/components/share/stamp-card';
import { ThemedText } from '@/components/themed-text';
import { PrimaryButton, TextButton } from '@/components/ui/button';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { track } from '@/lib/analytics';
import { useProfile } from '@/lib/auth/profile';
import { shareStampImage, stampFromParams } from '@/lib/share/stamp';

/**
 * Share a stamp (docs/specs/app-structure.md, "Share"). The player sees exactly the image
 * that goes out (name, date, court) and nothing is made until they tap Share. It never
 * carries a location or a time of day.
 */
export default function ShareStampScreen() {
  const params = useLocalSearchParams<{ date?: string; court?: string }>();
  const { profile } = useProfile();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const card = useRef<ComponentRef<typeof View>>(null);
  const [busy, setBusy] = useState(false);
  const stamp = stampFromParams(profile?.username ?? null, params);

  async function share() {
    if (busy) return;
    setBusy(true);
    try {
      if ((await shareStampImage(card)) === 'unavailable') {
        Alert.alert('Sharing is not available on this phone');
      } else {
        track('stamp_shared', {});
      }
    } catch (e) {
      Alert.alert('That did not share', e instanceof Error ? e.message : undefined);
    } finally {
      setBusy(false);
    }
  }

  return (
    <View
      style={[styles.fill, { backgroundColor: theme.background, paddingTop: insets.top + Spacing.four, paddingBottom: insets.bottom + Spacing.four }]}
      testID="share-stamp-screen">
      {stamp ? (
        <>
          <View style={styles.preview}>
            <StampCard stamp={stamp} ref={card} />
          </View>
          <View style={styles.bottom}>
            <ThemedText type="caption" themeColor="textSecondary" style={styles.center} testID="share-stamp-note">
              Anyone you send it to sees this court and this date. Never where you are or the time.
            </ThemedText>
            <PrimaryButton label={busy ? 'Opening' : 'Share stamp'} testID="share-stamp-go" onPress={share} />
            <TextButton label="Not now" onPress={() => router.back()} />
          </View>
        </>
      ) : (
        <View style={styles.bottom} testID="share-stamp-missing">
          <ThemedText type="default">Only a confirmed check-in has a stamp to share.</ThemedText>
          <TextButton label="Close" onPress={() => router.back()} />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, paddingHorizontal: Spacing.gutter, justifyContent: 'space-between' },
  preview: { flex: 1, justifyContent: 'center' },
  bottom: { gap: Spacing.two, alignItems: 'stretch' },
  center: { textAlign: 'center' },
});
