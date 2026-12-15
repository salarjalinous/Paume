import { Linking, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { TextButton } from '@/components/ui/button';
import { BrandFonts, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import {
  accessHeadline,
  accessLinks,
  formatPrice,
  pricesSourceLine,
  type CourtAccessInfo,
} from '@/lib/courts/access';
import type { Court } from '@/lib/courts/types';

type Props = {
  court: Pick<Court, 'access' | 'bookingUrl'>;
  info: CourtAccessInfo;
  /** False while the details load: the headline shows, prices and links wait. */
  loaded: boolean;
};

/**
 * "Who can play": the access rule, who runs the court, what it costs, and where to book.
 * Prices are the venue's published prices with their source and date (docs/specs/court-access.md).
 */
export function WhoCanPlay({ court, info, loaded }: Props) {
  const theme = useTheme();
  const links = accessLinks(court, info);
  const source = pricesSourceLine(info.prices);

  return (
    <View style={styles.section} testID="court-access">
      <ThemedText type="heading" accessibilityRole="header">
        Who can play
      </ThemedText>
      <ThemedText style={styles.headline} testID="court-access-headline">
        {accessHeadline(court, info.operator)}
      </ThemedText>
      {info.operator ? (
        <ThemedText type="small" themeColor="textSecondary" testID="court-operator">
          Run by {info.operator}
        </ThemedText>
      ) : null}
      {info.accessNote ? (
        <ThemedText type="default" testID="court-access-note">
          {info.accessNote}
        </ThemedText>
      ) : null}

      {info.prices.length ? (
        <View style={styles.prices} testID="court-prices">
          {info.prices.map((p, i) => (
            <View
              key={`${p.label}-${i}`}
              style={[styles.price, i > 0 && { borderTopColor: theme.rule, borderTopWidth: StyleSheet.hairlineWidth }]}
              accessible
              accessibilityLabel={`${p.label}: ${formatPrice(p)}${p.note ? `. ${p.note}` : ''}`}>
              <View style={styles.priceLine}>
                <ThemedText type="small" style={styles.priceLabel}>
                  {p.label}
                </ThemedText>
                <ThemedText type="smallBold" style={styles.amount}>
                  {formatPrice(p)}
                </ThemedText>
              </View>
              {p.note ? (
                <ThemedText type="caption" themeColor="textSecondary">
                  {p.note}
                </ThemedText>
              ) : null}
            </View>
          ))}
        </View>
      ) : loaded && court.access !== 'public' ? (
        <ThemedText type="caption" themeColor="textSecondary" testID="court-prices-none">
          No published prices yet. Ask the venue.
        </ThemedText>
      ) : null}

      {links.length ? (
        <View style={styles.links}>
          {links.map((l) => (
            <TextButton key={l.url} label={l.label} onPress={() => Linking.openURL(l.url)} testID={`court-link-${l.label}`} />
          ))}
        </View>
      ) : null}

      {source ? (
        <ThemedText type="caption" themeColor="textSecondary" testID="court-prices-source">
          {source}
        </ThemedText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { marginTop: Spacing.five, gap: Spacing.two },
  headline: { fontFamily: BrandFonts.uiSemiBold, fontSize: 18, lineHeight: 24 },
  prices: { marginTop: Spacing.two },
  price: { paddingVertical: Spacing.two + 2, gap: Spacing.half },
  priceLine: { flexDirection: 'row', alignItems: 'baseline', gap: Spacing.three },
  priceLabel: { flex: 1, minWidth: 0 },
  amount: { fontSize: 15, textAlign: 'right', flexShrink: 0, maxWidth: '55%' },
  links: { flexDirection: 'row', flexWrap: 'wrap', columnGap: Spacing.four },
});
