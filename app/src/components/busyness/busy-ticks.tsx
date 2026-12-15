import { StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { useTheme } from '@/hooks/use-theme';

const MAX_TICKS = 30;

/** "About 4 of 26 courts free". The estimate is a live report, so it says "about". */
export function freeCourtsLine(free: number, total: number): string {
  const f = Math.max(0, Math.min(free, total));
  if (f === 0) return `All ${total} courts in use`;
  return `About ${f} of ${total} ${total === 1 ? 'court' : 'courts'} free`;
}

/**
 * Live busyness from player reports (docs/specs/busyness.md). Never shows who
 * reported. One tick per court, free courts filled; banks larger than 30 courts
 * are scaled so the row stays readable.
 */
export function BusyTicks({
  free,
  total,
  reports,
  minutes,
}: {
  free: number;
  total: number;
  reports: number;
  minutes: number;
}) {
  const theme = useTheme();
  const count = Math.min(total, MAX_TICKS);
  const filled = total > 0 ? Math.round((Math.max(0, Math.min(free, total)) / total) * count) : 0;
  return (
    <View testID="busy-ticks">
      <ThemedText type="smallBold" style={styles.headline}>
        {freeCourtsLine(free, total)}
      </ThemedText>
      <ThemedText type="caption" themeColor="textSecondary">
        From {reports} player {reports === 1 ? 'report' : 'reports'} in the last {minutes} min
      </ThemedText>
      <View style={styles.ticks} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
        {Array.from({ length: count }, (_, i) => (
          <View key={i} style={[styles.tick, { backgroundColor: i < filled ? theme.accent : theme.meterEmpty }]} />
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  headline: { fontSize: 16 },
  ticks: { flexDirection: 'row', gap: 3, marginTop: 8 },
  tick: { flex: 1, height: 8 },
});
