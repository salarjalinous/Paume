import { Pressable, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Section } from '@/components/ui/section';
import { Spacing } from '@/constants/theme';
import type { RankLaterCourt } from '@/lib/ranking/rank-later';
import { formatRecency } from '@/lib/time/recency';

/**
 * Stadium's "Rank later": courts you checked in at and have not ranked yet, each with a way
 * into the head-to-head questions and a "Not now" that stops asking on this phone. Skipping
 * the questions after a check-in stays allowed (docs/specs/ranking.md section 2); this is the
 * way back. Renders nothing when there are none.
 */
export function RankLater({
  courts,
  onRank,
  onSetAside,
  now,
}: {
  courts: readonly RankLaterCourt[];
  onRank: (courtId: string) => void;
  onSetAside: (courtId: string) => void;
  now?: Date;
}) {
  if (!courts.length) return null;
  return (
    <Section title="Rank later" gap={Spacing.two} testID="profile-rank-later">
      {courts.map((c) => (
        <View key={c.courtId} style={styles.row} testID={`rank-later-${c.courtId}`}>
          <Pressable
            style={styles.main}
            onPress={() => onRank(c.courtId)}
            accessibilityRole="button"
            accessibilityLabel={`Rank ${c.courtName} against your courts`}
            testID={`rank-later-${c.courtId}-rank`}>
            <ThemedText type="courtNameSmall" numberOfLines={2}>
              {c.courtName}
            </ThemedText>
            <ThemedText type="caption" themeColor="textSecondary">
              {/* A New York day; noon keeps "today" and "yesterday" right. */}
              {`Played ${formatRecency(`${c.playedOn}T12:00:00`, now)}. Rank it against your courts`}
            </ThemedText>
          </Pressable>
          <Pressable
            onPress={() => onSetAside(c.courtId)}
            accessibilityRole="button"
            accessibilityLabel={`Not now, stop asking about ${c.courtName}`}
            hitSlop={6}
            style={styles.notNow}
            testID={`rank-later-${c.courtId}-not-now`}>
            <ThemedText type="caption" themeColor="textSecondary">
              Not now
            </ThemedText>
          </Pressable>
        </View>
      ))}
    </Section>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.three, minHeight: 52 },
  main: { flex: 1, gap: Spacing.half, minHeight: 44, justifyContent: 'center' },
  notNow: { minHeight: 44, minWidth: 44, alignItems: 'flex-end', justifyContent: 'center' },
});
