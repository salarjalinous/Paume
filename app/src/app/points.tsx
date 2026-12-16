import { StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Panel, PanelRow } from '@/components/ui/panel';
import { Screen } from '@/components/ui/screen';
import { Spacing } from '@/constants/theme';
import { POINTS_RULES } from '@/lib/checkin/points';

/**
 * "How points work": a sheet opened from wherever points appear (the check-in result and
 * Stadium). Plain rules, the same numbers the server uses (lib/checkin/points.ts).
 */
export default function PointsScreen() {
  return (
    <Screen underHeader testID="points-screen">
      <ThemedText type="default" style={styles.lead}>
        Points come from playing. Check in when you are on court and they are added for you.
      </ThemedText>
      <Panel>
        {POINTS_RULES.map((rule, i) => (
          <PanelRow key={rule.id} first={i === 0} testID={`points-rule-${rule.id}`}>
            <View style={styles.rule}>
              <ThemedText type="smallBold" accessibilityRole="header">
                {rule.title}
              </ThemedText>
              <ThemedText type="small" themeColor="textSecondary">
                {rule.body}
              </ThemedText>
            </View>
          </PanelRow>
        ))}
      </Panel>
    </Screen>
  );
}

const styles = StyleSheet.create({
  lead: { marginBottom: Spacing.four },
  rule: { gap: Spacing.one },
});
