import { StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Section } from '@/components/ui/section';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { CHALK_LINE } from '@/components/ui/chalk-line';
import { goalsSummary, type Goal } from '@/lib/goals/goals';

/** "3 of 5" for counts; "Not yet" or "Done" for a single moment. */
export function goalProgressLabel(g: Pick<Goal, 'n' | 'of' | 'done'>): string {
  if (g.of === 1) return g.done ? 'Done' : 'Not yet';
  return `${g.n} of ${g.of}`;
}

/**
 * A line-drawn tick, the weight of a chalk court line, drawn with views so it takes the
 * theme's accent. Decoration only: the row's label says "done".
 */
export function GoalTick({ testID }: { testID?: string }) {
  const theme = useTheme();
  return (
    <View
      style={[styles.tick, { borderColor: theme.accent }]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      testID={testID}
    />
  );
}

/**
 * Stadium's NYC goals (docs/specs/app-structure.md, Goals): one quiet row each, a tick
 * when done and the count beside it, no badges. Only the player sees them, and they earn
 * no points.
 */
export function GoalList({ goals }: { goals: readonly Goal[] }) {
  return (
    <Section
      title="NYC goals"
      note={`${goalsSummary(goals)}. Only you see these, and they earn no points.`}
      testID="profile-goals">
      <View style={styles.rows}>
        {goals.map((g) => (
          <View
            key={g.id}
            style={styles.row}
            accessible
            accessibilityLabel={`${g.title}: ${g.done ? 'done' : goalProgressLabel(g)}. ${g.detail}`}
            testID={`goal-${g.id}`}>
            <View style={styles.mark}>{g.done ? <GoalTick testID={`goal-${g.id}-tick`} /> : null}</View>
            <View style={styles.text}>
              <ThemedText type="smallBold">{g.title}</ThemedText>
              <ThemedText type="caption" themeColor="textSecondary">
                {g.detail}
              </ThemedText>
            </View>
            <ThemedText type="caption" themeColor="textSecondary" testID={`goal-${g.id}-progress`}>
              {goalProgressLabel(g)}
            </ThemedText>
          </View>
        ))}
      </View>
    </Section>
  );
}

const styles = StyleSheet.create({
  rows: { gap: Spacing.three },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.three },
  mark: { width: 22, alignItems: 'center', paddingTop: 2 },
  // A tick: the bottom and right edges of a narrow box, turned 45 degrees.
  tick: {
    width: 7,
    height: 13,
    borderRightWidth: CHALK_LINE,
    borderBottomWidth: CHALK_LINE,
    transform: [{ rotate: '45deg' }],
  },
  text: { flex: 1, minWidth: 0, gap: Spacing.half },
});
