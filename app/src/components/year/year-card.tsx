import type { ComponentRef, Ref } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { CHALK_LINE } from '@/components/ui/chalk-line';
import { BrandFonts, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { reviewFigures, type YearReview } from '@/lib/year/review';

/**
 * The year in review card (docs/specs/hit-log.md, "Year in review"): the year, the player's
 * name, and their counts for it. It names a court only when the player turns that on, and
 * only a public one (`canShareMostPlayed`). Never a time, a date, a partner's name or
 * anything about where the player is. `collapsable={false}` keeps the View on Android so it
 * can be captured, like the stamp card.
 */
export function YearCard({
  review,
  username,
  showCourt = false,
  ref,
}: {
  review: YearReview;
  username: string | null;
  showCourt?: boolean;
  ref?: Ref<ComponentRef<typeof View>>;
}) {
  const theme = useTheme();
  const figures = reviewFigures(review);
  return (
    <View ref={ref} collapsable={false} style={[styles.card, { backgroundColor: theme.background }]} testID="year-card">
      <Text style={[styles.year, { color: theme.accent }]}>{review.year}</Text>
      <Text style={[styles.who, { color: theme.text }]}>
        {username ? `${username}, lusi hic` : 'lusi hic'}
      </Text>
      <View style={[styles.rule, { backgroundColor: theme.accent }]} />
      <View style={styles.rows}>
        {figures.map((f) => (
          <View key={f.label} style={styles.row}>
            <Text style={[styles.label, { color: theme.textSecondary }]}>{f.label}</Text>
            <Text style={[styles.value, { color: theme.text }]}>{f.value}</Text>
          </View>
        ))}
        {showCourt && review.mostPlayed ? (
          <View style={styles.row} testID="year-card-court">
            <Text style={[styles.label, { color: theme.textSecondary }]}>Most played</Text>
            <Text style={[styles.value, { color: theme.text }]} numberOfLines={2}>
              {review.mostPlayed.name}
            </Text>
          </View>
        ) : null}
      </View>
      <View style={styles.foot}>
        <Text style={[styles.word, { color: theme.text }]}>Paume</Text>
        <Text style={[styles.site, { color: theme.textSecondary }]}>playpaume.com</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { paddingVertical: Spacing.six, paddingHorizontal: Spacing.five, gap: Spacing.three },
  year: { fontFamily: BrandFonts.display, fontSize: 56, lineHeight: 60 },
  who: { fontFamily: BrandFonts.displayRegular, fontSize: 20, lineHeight: 26 },
  rule: { height: CHALK_LINE, marginVertical: Spacing.two },
  rows: { gap: Spacing.two },
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: Spacing.three },
  label: { fontFamily: BrandFonts.ui, fontSize: 14, lineHeight: 20 },
  value: { fontFamily: BrandFonts.uiSemiBold, fontSize: 14, lineHeight: 20, flexShrink: 1, textAlign: 'right' },
  foot: { alignItems: 'center', gap: Spacing.half, marginTop: Spacing.four },
  word: { fontFamily: BrandFonts.display, fontSize: 22, lineHeight: 26 },
  site: { fontFamily: BrandFonts.ui, fontSize: 13, lineHeight: 18 },
});
