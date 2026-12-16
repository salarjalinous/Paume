import { router } from 'expo-router';
import { View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { TextButton } from '@/components/ui/button';
import { planHitHref } from '@/lib/hits/routes';

/**
 * "Plan a hit" (docs/specs/hits.md section 6): pick a time at a court and send the link.
 * On the court page it carries the court; on Home it opens the planner with a court picker.
 * Exported for Home, which places it itself.
 */
export function PlanHitEntry({
  courtId,
  hint = 'Pick a time and send the link to who you want to play with.',
  testID = 'plan-hit-entry',
}: {
  courtId?: string | null;
  /** A quiet line under the action; null for none. */
  hint?: string | null;
  testID?: string;
}) {
  return (
    <View testID={testID}>
      <TextButton label="Plan a hit" onPress={() => router.push(planHitHref(courtId))} testID={`${testID}-button`} />
      {hint ? (
        <ThemedText type="caption" themeColor="textSecondary">
          {hint}
        </ThemedText>
      ) : null}
    </View>
  );
}

