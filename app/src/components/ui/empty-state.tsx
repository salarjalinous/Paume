import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { TextButton } from '@/components/ui/button';
import { Spacing } from '@/constants/theme';

/**
 * An empty or signed-out screen: one line drawing, a short heading, one sentence on
 * what fills this space, and the action that fills it. Left aligned like the rest of
 * the app. The drawing is decorative; the words carry the meaning.
 */
export function EmptyState({
  art,
  title,
  body,
  action,
  testID,
}: {
  art?: ReactNode;
  title?: string;
  body: string;
  action?: { label: string; onPress: () => void; testID?: string };
  testID?: string;
}) {
  return (
    <View style={styles.wrap} testID={testID}>
      {art ? <View style={styles.art}>{art}</View> : null}
      {title ? (
        <ThemedText type="heading" accessibilityRole="header">
          {title}
        </ThemedText>
      ) : null}
      <ThemedText type="default" themeColor="textSecondary" style={styles.body}>
        {body}
      </ThemedText>
      {action ? <TextButton label={action.label} onPress={action.onPress} testID={action.testID} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: Spacing.two },
  art: { marginBottom: Spacing.four },
  body: { maxWidth: 340 },
});
