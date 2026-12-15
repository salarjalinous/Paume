import { Link, type Href } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';

import { CourtGlyph } from '@/components/court/court-glyph';
import { ThemedText } from '@/components/themed-text';
import { Icon } from '@/components/ui/icon';
import { Spacing } from '@/constants/theme';
import type { CourtSurface } from '@/lib/courts/types';

/**
 * One tappable row: a small court drawn from above in the surface color, the name, one
 * quiet line, chevron. Rows without a court keep the same text edge.
 */
export function LinkRow({
  href,
  onPress,
  surface,
  title,
  subtitle,
  testID,
}: {
  /** Either a route to open, or an action. */
  href?: Href;
  onPress?: () => void;
  /** Surface of the court drawn at the start of the row, or null for no drawing. */
  surface?: CourtSurface | null;
  title: string;
  subtitle?: string | null;
  testID?: string;
}) {
  const row = (
    <Pressable style={styles.row} testID={testID} accessibilityRole={href ? 'link' : 'button'} onPress={onPress}>
      {surface ? (
        <View style={styles.marker}>
          <CourtGlyph surface={surface} size="list" />
        </View>
      ) : null}
      <View style={styles.text}>
        <ThemedText type="courtNameSmall" numberOfLines={2}>
          {title}
        </ThemedText>
        {subtitle ? (
          <ThemedText type="caption" themeColor="textSecondary" numberOfLines={1}>
            {subtitle}
          </ThemedText>
        ) : null}
      </View>
      <Icon name="chevron.right" size={14} />
    </Pressable>
  );
  return href ? (
    <Link href={href} asChild>
      {row}
    </Link>
  ) : (
    row
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.three, minHeight: 52 },
  marker: { width: 22, alignItems: 'center' },
  text: { flex: 1, gap: Spacing.half },
});
