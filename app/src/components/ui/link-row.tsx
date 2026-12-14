import { Link, type Href } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Icon } from '@/components/ui/icon';
import { Spacing } from '@/constants/theme';

/**
 * One tappable row: a small surface marker (a line-drawn court square in the surface
 * color), the name, one quiet line, chevron.
 */
export function LinkRow({
  href,
  onPress,
  marker,
  title,
  subtitle,
  testID,
}: {
  /** Either a route to open, or an action. */
  href?: Href;
  onPress?: () => void;
  /** Surface color for the marker, or null for no marker. */
  marker?: string | null;
  title: string;
  subtitle?: string | null;
  testID?: string;
}) {
  const row = (
    <Pressable style={styles.row} testID={testID} accessibilityRole={href ? 'link' : 'button'} onPress={onPress}>
      {marker ? (
        <View style={[styles.marker, { borderColor: marker }]}>
          <View style={[styles.net, { backgroundColor: marker }]} />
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
  row: { flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 48 },
  // A court seen from above: outline plus the net line across the middle.
  marker: { width: 22, height: 36, borderWidth: 1.5, borderRadius: 1, justifyContent: 'center' },
  net: { height: 1.5 },
  text: { flex: 1, gap: Spacing.half },
});
