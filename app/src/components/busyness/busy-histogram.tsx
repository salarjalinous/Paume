import { StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { useTheme } from '@/hooks/use-theme';

/** One hour of typical busyness, 0 to 1. Null when the server withheld it (fewer than k check-ins). */
export type HourLevel = { hour: number; level: number | null };

/** Hours shown need at least this many cells with data, or the chart says nothing. */
export const MIN_HOURS_WITH_DATA = 4;

const hourLabel = (h: number) => (h === 0 ? '12 am' : h < 12 ? `${h} am` : h === 12 ? '12 pm' : `${h - 12} pm`);

/**
 * Typical busyness by hour for one weekday, aggregated and thresholded on the server
 * (docs/specs/busyness.md). Withheld hours draw as empty; too little data draws nothing.
 */
export function BusyHistogram({
  hours,
  nowHour,
  dayLabel,
}: {
  hours: readonly HourLevel[];
  nowHour: number | null;
  dayLabel: string;
}) {
  const theme = useTheme();
  const withData = hours.filter((h) => h.level !== null);
  if (hours.length === 0 || withData.length < MIN_HOURS_WITH_DATA) return null;
  const busiest = withData.reduce((a, b) => ((b.level ?? 0) > (a.level ?? 0) ? b : a));
  return (
    <View
      testID="busy-histogram"
      accessible
      accessibilityLabel={`Typical ${dayLabel}, busiest around ${hourLabel(busiest.hour)}`}>
      <View style={styles.bars}>
        {hours.map((h) => (
          <View
            key={h.hour}
            style={[
              styles.bar,
              {
                height: `${Math.max(6, Math.round((h.level ?? 0) * 100))}%`,
                backgroundColor: h.hour === nowHour ? theme.accent : theme.meterEmpty,
                opacity: h.level === null ? 0.4 : 1,
              },
            ]}
          />
        ))}
      </View>
      <View style={styles.labels}>
        <ThemedText type="caption" themeColor="textSecondary" style={styles.label}>
          {hourLabel(hours[0].hour)}
        </ThemedText>
        <ThemedText type="caption" themeColor="textSecondary" style={styles.label}>
          Typical {dayLabel}
        </ThemedText>
        <ThemedText type="caption" themeColor="textSecondary" style={styles.label}>
          {hourLabel(hours[hours.length - 1].hour)}
        </ThemedText>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  bars: { flexDirection: 'row', alignItems: 'flex-end', gap: 4, height: 64 },
  bar: { flex: 1 },
  labels: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 6,
  },
  label: { fontSize: 11, lineHeight: 14 },
});
