import type { ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ThemedText } from '@/components/themed-text';
import { BottomTabInset, MaxContentWidth, Spacing, TopTabInset } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

/** A tab's scrolling page: flat paper ground, left-aligned title, generous spacing. */
export function Screen({
  title,
  right,
  children,
  testID,
  underHeader = false,
}: {
  /** True on pushed screens that already have a navigation bar above them. */
  underHeader?: boolean;
  title?: string;
  right?: ReactNode;
  children: ReactNode;
  testID?: string;
}) {
  const insets = useSafeAreaInsets();
  const theme = useTheme();
  return (
    <ScrollView
      testID={testID}
      style={{ backgroundColor: theme.background }}
      contentInsetAdjustmentBehavior="never"
      // Fields stay above the keyboard on iOS; taps on buttons work while it is open.
      automaticallyAdjustKeyboardInsets
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="interactive"
      contentContainerStyle={[
        styles.content,
        {
          paddingTop: underHeader ? Spacing.three : insets.top + TopTabInset + Spacing.five,
          paddingBottom: insets.bottom + BottomTabInset + Spacing.five,
        },
      ]}>
      <View style={styles.inner}>
        {title || right ? (
          <View style={styles.titleRow}>
            {title ? (
              <ThemedText type="title" accessibilityRole="header" style={styles.title}>
                {title}
              </ThemedText>
            ) : (
              <View />
            )}
            {right}
          </View>
        ) : null}
        {children}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: Spacing.gutter, alignItems: 'center' },
  inner: { width: '100%', maxWidth: MaxContentWidth },
  titleRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: Spacing.three },
  title: { flex: 1 },
});
