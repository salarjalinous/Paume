import { StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Panel, PanelRow } from '@/components/ui/panel';
import { Screen } from '@/components/ui/screen';
import { Spacing } from '@/constants/theme';
import { SCORE_RULES } from '@/lib/ratings/score-rules';

/**
 * "How scores work": a sheet opened wherever a score or meter appears (court page, Ranked).
 * What the numbers are, who is behind them, and when they show (Rule 2).
 */
export default function ScoresScreen() {
  return (
    <Screen underHeader testID="scores-screen">
      <ThemedText type="default" style={styles.lead}>
        Every number on Paume is what players said, with how many of them said it.
      </ThemedText>
      <Panel>
        {SCORE_RULES.map((rule, i) => (
          <PanelRow key={rule.id} first={i === 0} testID={`scores-rule-${rule.id}`}>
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
