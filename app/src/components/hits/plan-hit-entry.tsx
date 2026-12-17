import { router } from 'expo-router';
import { View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { TextButton } from '@/components/ui/button';
import { useIsMinor } from '@/lib/age/band';
import { planHitHref } from '@/lib/hits/routes';

/**
 * "Plan a hit" (docs/specs/hits.md section 6): pick a time at a court and send the link.
 * On the court page it carries the court; on Home it opens the planner with a court picker.
 * Exported for Home, which places it itself. Never shown to a teen: hits are for people 18 and
 * over (founder decision 2026-12-17; create_hit refuses on the server too).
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
  const minor = useIsMinor();
  if (minor) return null;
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

