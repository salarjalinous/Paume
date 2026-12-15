import { StyleSheet, View } from 'react-native';

import { CourtWithPlayer } from '@/components/illustrations/drawings';
import { ThemedText } from '@/components/themed-text';
import { PrimaryButton, TextButton } from '@/components/ui/button';
import { Screen } from '@/components/ui/screen';
import { Spacing } from '@/constants/theme';
import { CAMERA_BLOCKED, CAMERA_PRIMER } from '@/lib/photos/copy';

/**
 * Explains the camera before the system asks (Privacy item 4). One drawing, one
 * heading, two short lines, one main action. When the camera is already off for
 * good, it says so and points to Settings and the library instead.
 */
export function CameraPrimer({
  blocked = false,
  onContinue,
  onOpenSettings,
  onNotNow,
}: {
  blocked?: boolean;
  onContinue: () => void;
  onOpenSettings: () => void;
  onNotNow: () => void;
}) {
  return (
    <Screen title={blocked ? CAMERA_BLOCKED.title : CAMERA_PRIMER.title} testID="camera-primer">
      <View style={styles.art}>
        <CourtWithPlayer />
      </View>
      {blocked ? (
        <View style={styles.copy}>
          <ThemedText type="default">{CAMERA_BLOCKED.body}</ThemedText>
        </View>
      ) : (
        <View style={styles.copy}>
          <ThemedText type="default">{CAMERA_PRIMER.body}</ThemedText>
          <ThemedText type="default" themeColor="textSecondary">
            {CAMERA_PRIMER.next}
          </ThemedText>
        </View>
      )}
      <View style={styles.actions}>
        {blocked ? (
          <PrimaryButton label={CAMERA_BLOCKED.openSettings} onPress={onOpenSettings} testID="camera-primer-settings" />
        ) : (
          <PrimaryButton label={CAMERA_PRIMER.continue} onPress={onContinue} testID="camera-primer-continue" />
        )}
        <TextButton label={CAMERA_PRIMER.notNow} onPress={onNotNow} testID="camera-primer-not-now" />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  art: { marginTop: Spacing.four, marginBottom: Spacing.five },
  copy: { gap: Spacing.three, maxWidth: 360 },
  actions: { marginTop: Spacing.five, gap: Spacing.two },
});
