import type { ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

import { CHALK_LINE } from './chalk-line';

/**
 * Rows a player reads side by side, split by hairlines. `framed` draws one chalk frame
 * around them, kept for a court's prices only (design review 2026-12-16: one frame on a
 * screen, or frames become the style); other row lists, like Home's conditions, go unframed.
 */
export function Panel({
  children,
  framed = false,
  style,
  testID,
}: {
  children: ReactNode;
  framed?: boolean;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}) {
  const theme = useTheme();
  return (
    <View style={[framed && styles.framed, framed && { borderColor: theme.chalk }, style]} testID={testID}>
      {children}
    </View>
  );
}

/** One row of a panel. Every row after the first draws a hairline above itself. */
export function PanelRow({
  first,
  children,
  style,
  testID,
  accessible,
  accessibilityLabel,
}: {
  first?: boolean;
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  testID?: string;
  accessible?: boolean;
  accessibilityLabel?: string;
}) {
  const theme = useTheme();
  return (
    <View
      style={[styles.row, !first && { borderTopColor: theme.rule, borderTopWidth: StyleSheet.hairlineWidth }, style]}
      testID={testID}
      accessible={accessible}
      accessibilityLabel={accessibilityLabel}>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  framed: { borderWidth: CHALK_LINE, borderRadius: Radius.control, paddingHorizontal: Spacing.three },
  row: { paddingVertical: Spacing.three - 2, gap: Spacing.half },
});
