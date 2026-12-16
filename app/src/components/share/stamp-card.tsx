import type { ComponentRef, Ref } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { LusiHicStamp } from '@/components/checkin/stamp';
import { BrandFonts, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import type { StampShare } from '@/lib/share/stamp';

/**
 * The image a player shares: the existing "lusi hic" stamp, still (no press animation),
 * on the paper ground, with the wordmark and the site under it. Exactly the stamp's
 * three facts (name, date, court) and nothing about where or when in the day.
 * `collapsable={false}` keeps the View on Android so it can be captured.
 */
export function StampCard({ stamp, ref }: { stamp: StampShare; ref?: Ref<ComponentRef<typeof View>> }) {
  const theme = useTheme();
  return (
    <View ref={ref} collapsable={false} style={[styles.card, { backgroundColor: theme.background }]} testID="stamp-card">
      <LusiHicStamp username={stamp.username} isoDate={stamp.isoDate} court={stamp.court} animate={false} />
      <View style={styles.foot}>
        <Text style={[styles.word, { color: theme.text }]}>Paume</Text>
        <Text style={[styles.site, { color: theme.textSecondary }]}>playpaume.com</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { paddingVertical: Spacing.six, paddingHorizontal: Spacing.five, alignItems: 'center', gap: Spacing.five },
  foot: { alignItems: 'center', gap: Spacing.half },
  word: { fontFamily: BrandFonts.display, fontSize: 22, lineHeight: 26 },
  site: { fontFamily: BrandFonts.ui, fontSize: 13, lineHeight: 18 },
});
