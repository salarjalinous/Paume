import { StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { TextButton } from '@/components/ui/button';
import { Section } from '@/components/ui/section';
import { Spacing } from '@/constants/theme';
import type { MyCourtRating } from '@/lib/ratings/api';
import { describeRating } from '@/lib/ratings/meters';
import { formatRecency } from '@/lib/time/recency';

/**
 * The player's own side of a court page: what they said last time (private to them, never
 * shown to anyone else), a Rate entry while a check-in here is still open for rating (48
 * hours), and a Rank entry once they have played here. Renders nothing when there is none.
 */
export function YourRating({
  mine,
  onRate,
  onRank,
  now,
}: {
  mine: MyCourtRating;
  onRate: (checkinId: string, courtId: string, checkedInAt: string) => void;
  onRank: (courtId: string) => void;
  now?: Date;
}) {
  const lines = describeRating(mine.rating?.meters);
  if (!lines.length && !mine.rate && !mine.rankCourtId) return null;
  return (
    <Section title="Your rating" gap={Spacing.two} testID="court-your-rating">
      {lines.length ? (
        <>
          {lines.map((l) => (
            <View key={l.id} style={styles.line} testID={`your-rating-${l.id}`}>
              <ThemedText type="small" style={styles.flex}>
                {l.label}
              </ThemedText>
              <ThemedText type="small" themeColor="textSecondary">
                {l.value}
              </ThemedText>
            </View>
          ))}
          <ThemedText type="caption" themeColor="textSecondary" testID="your-rating-note">
            {/* A New York day; noon keeps "today" and "yesterday" right. */}
            Only you see this. You rated it {formatRecency(`${mine.rating!.ratedOn}T12:00:00`, now)}.
          </ThemedText>
        </>
      ) : mine.rate ? (
        <ThemedText type="caption" themeColor="textSecondary">
          You played here recently. Ratings stay open for 48 hours after you check in.
        </ThemedText>
      ) : null}
      {mine.rate ? (
        <TextButton
          label="Rate your session"
          onPress={() => onRate(mine.rate!.checkinId, mine.rate!.courtId, mine.rate!.checkedInAt)}
          testID="court-rate"
        />
      ) : null}
      {mine.rankCourtId ? (
        <TextButton label="Rank it against your courts" onPress={() => onRank(mine.rankCourtId!)} testID="court-rank" />
      ) : null}
    </Section>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  line: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, minHeight: 24 },
});
