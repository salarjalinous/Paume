import { Pressable, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { useTheme } from '@/hooks/use-theme';
import { meterLine } from '@/lib/ratings/score-copy';

const STEPS = [1, 2, 3, 4, 5] as const;

type ReadProps = {
  mode: 'read';
  label: string;
  /** Mean on a 1 to 5 scale. */
  value: number;
  n: number;
};

type InputProps = {
  mode: 'input';
  label: string;
  value: number | null;
  onChange: (v: number | null) => void;
  low: string;
  high: string;
};

/**
 * A five-step meter drawn as short chalk lines. Read mode shows a court's mean with its
 * count (Rule 2). Input mode is a radio group; tapping the chosen step again clears it,
 * since every meter is optional.
 */
export function MeterBar(props: ReadProps | InputProps) {
  const theme = useTheme();
  const filled = props.value === null ? 0 : Math.round(props.value);
  const fill = (k: number) => (k <= filled ? theme.accent : theme.meterEmpty);

  if (props.mode === 'read') {
    // "4.3 of 5 from 198 players" under the label: a scale and a count, never a bare number (Rule 2).
    return (
      <View style={styles.readRow} accessible accessibilityLabel={`${props.label} ${meterLine(props.value, props.n)}`}>
        <View style={styles.flex}>
          <ThemedText type="small">{props.label}</ThemedText>
          <ThemedText type="caption" themeColor="textSecondary">
            {meterLine(props.value, props.n)}
          </ThemedText>
        </View>
        <View style={styles.readSteps}>
          {STEPS.map((k) => (
            <View key={k} style={[styles.readStep, { backgroundColor: fill(k) }]} />
          ))}
        </View>
      </View>
    );
  }

  const { label, value, onChange, low, high } = props;
  return (
    <View style={styles.inputRow}>
      <ThemedText type="small" style={styles.inputLabel}>
        {label}
      </ThemedText>
      <View style={styles.flex}>
        <View style={styles.inputSteps} accessibilityRole="radiogroup" accessibilityLabel={label}>
          {STEPS.map((k) => (
            <Pressable
              key={k}
              accessibilityRole="radio"
              accessibilityState={{ checked: value === k }}
              accessibilityLabel={`${label} ${k} of 5`}
              testID={`meter-${label}-${k}`}
              onPress={() => onChange(value === k ? null : k)}
              style={styles.hit}>
              <View style={[styles.inputStep, { backgroundColor: fill(k) }]} />
            </Pressable>
          ))}
        </View>
        <View style={styles.ends}>
          <ThemedText type="caption" themeColor="textSecondary" style={styles.endText}>
            {low}
          </ThemedText>
          <ThemedText type="caption" themeColor="textSecondary" style={styles.endText}>
            {high}
          </ThemedText>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  readRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 44,
  },
  readSteps: { flexDirection: 'row', gap: 3 },
  readStep: { width: 16, height: 6 },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 58,
  },
  inputLabel: { width: 118 },
  inputSteps: { flexDirection: 'row', gap: 4 },
  hit: { flex: 1, height: 44, justifyContent: 'center' },
  inputStep: { height: 6 },
  ends: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: -8,
  },
  endText: { fontSize: 11, lineHeight: 14 },
});
