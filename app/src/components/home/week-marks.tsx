import { StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { useTheme } from '@/hooks/use-theme';
import type { WeekMark } from '@/lib/streak/weekly';

/** Eight small squares, one per week. Filled means a match played that week. */
export function WeekMarks({ marks }: { marks: readonly WeekMark[] }) {
  const theme = useTheme();
  const done = marks.filter((m) => m.played).length;
  return (
    <View
      style={styles.row}
      accessible
      accessibilityLabel={`Played in ${done} of the last ${marks.length} weeks`}>
      {marks.map((m) => (
        <View key={m.weekStart} style={styles.cell}>
          <View
            style={[
              styles.mark,
              m.played
                ? { backgroundColor: theme.accent, borderColor: theme.accent }
                : { borderColor: theme.drawing },
            ]}
          />
          <ThemedText type="caption" style={[styles.label, { color: m.current ? theme.text : 'transparent' }]}>
            Now
          </ThemedText>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', justifyContent: 'space-between' },
  cell: { alignItems: 'center', gap: 6 },
  mark: { width: 22, height: 22, borderRadius: 4, borderWidth: 1.2 },
  label: { fontSize: 11, lineHeight: 14 },
});
