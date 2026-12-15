import { StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { BrandFonts, Spacing, SurfaceLineColors } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { countText, courtFacts, factsDetailLine, factsLabel, surfaceText } from '@/lib/courts/facts';
import type { Court } from '@/lib/courts/types';

type Props = {
  court: Pick<Court, 'surfaces' | 'courtCount' | 'lit' | 'indoor'>;
  /** large: the court page's row of figures. compact: one bold line on the map card. */
  size?: 'large' | 'compact';
  /** Compact only: distance shown in the quiet line underneath. */
  distance?: string | null;
};

/**
 * How many courts and what surface, set large because players choose by them. The surface
 * word takes its court color, the same ink as the court drawings.
 */
export function CourtFactsRow({ court, size = 'large', distance = null }: Props) {
  const scheme = useColorScheme() === 'dark' ? 'dark' : 'light';
  const f = courtFacts(court);
  const ink = f.surface ? SurfaceLineColors[scheme][f.surface] : undefined;

  if (size === 'compact') {
    const detail = factsDetailLine(f, distance);
    return (
      <View testID="court-facts" accessible accessibilityLabel={[factsLabel(f), distance].filter(Boolean).join(', ')}>
        <View style={styles.compactLine}>
          <ThemedText style={styles.compactFact}>{countText(f) ?? 'Courts'}</ThemedText>
          {f.surfaceLabel ? (
            <ThemedText style={[styles.compactFact, { color: ink }]} numberOfLines={1}>
              {surfaceText(f)}
            </ThemedText>
          ) : null}
        </View>
        {detail ? (
          <ThemedText type="caption" themeColor="textSecondary" numberOfLines={1}>
            {detail}
          </ThemedText>
        ) : null}
      </View>
    );
  }

  return (
    <View style={styles.row} testID="court-facts" accessible accessibilityLabel={factsLabel(f)}>
      <View style={styles.cell}>
        {f.count ? (
          <ThemedText style={styles.figure}>{f.count}</ThemedText>
        ) : (
          <ThemedText style={[styles.word, styles.unknown]}>Courts</ThemedText>
        )}
        <ThemedText type="small" themeColor="textSecondary">
          {f.count ? f.countWord : 'count not confirmed'}
        </ThemedText>
      </View>
      <View style={[styles.cell, styles.grow]}>
        <ThemedText style={[styles.word, { color: ink }]} numberOfLines={2}>
          {f.surfaceLabel ?? 'Surface'}
        </ThemedText>
        <ThemedText type="small" themeColor="textSecondary" numberOfLines={2}>
          {f.surfaceLabel ? (f.moreSurfaces ?? 'surface') : 'not confirmed'}
        </ThemedText>
      </View>
      {f.setting || f.lights ? (
        <View style={styles.cell}>
          <ThemedText style={styles.word}>{f.setting ?? f.lights}</ThemedText>
          {f.setting && f.lights ? (
            <ThemedText type="small" themeColor="textSecondary">
              {f.lights.toLowerCase()}
            </ThemedText>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'flex-end', gap: Spacing.four },
  cell: { gap: 0 },
  grow: { flex: 1, minWidth: 0 },
  // The count is the largest figure on the page after the score.
  figure: { fontFamily: BrandFonts.display, fontSize: 52, lineHeight: 54 },
  word: { fontFamily: BrandFonts.display, fontSize: 28, lineHeight: 34 },
  unknown: { opacity: 0.7 },
  compactLine: { flexDirection: 'row', alignItems: 'baseline', gap: Spacing.two + 2, flexWrap: 'wrap' },
  compactFact: { fontFamily: BrandFonts.uiSemiBold, fontSize: 17, lineHeight: 23 },
});
