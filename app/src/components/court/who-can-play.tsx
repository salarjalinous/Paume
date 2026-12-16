import type { ReactNode } from 'react';
import { Linking, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { TextButton } from '@/components/ui/button';
import { Panel, PanelRow } from '@/components/ui/panel';
import { Section } from '@/components/ui/section';
import { BrandFonts, Spacing } from '@/constants/theme';
import {
  accessHeadline,
  accessLinks,
  formatPrice,
  priceParts,
  pricesSourceLine,
  type CourtAccessInfo,
} from '@/lib/courts/access';
import type { Court } from '@/lib/courts/types';

type Props = {
  court: Pick<Court, 'access' | 'bookingUrl'>;
  info: CourtAccessInfo;
  /** False while the details load: the headline shows, prices and links wait. */
  loaded: boolean;
  /** What players say they paid (CrowdPrices), under the published prices. */
  children?: ReactNode;
};

/**
 * "Who can play": the access rule, who runs the court, what it costs, and where to book.
 * Prices sit in a framed panel, like a price board at the desk: what each is for on the
 * left, the figure on the right, and where the prices came from and when at the foot
 * (docs/specs/court-access.md).
 */
export function WhoCanPlay({ court, info, loaded, children }: Props) {
  const links = accessLinks(court, info);
  const source = pricesSourceLine(info.prices);

  return (
    <Section title="Who can play" gap={Spacing.two} testID="court-access">
      <ThemedText style={styles.headline} testID="court-access-headline">
        {accessHeadline(court, info.operator, info.prices)}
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
        <Panel framed style={styles.prices} testID="court-prices">
          {info.prices.map((p, i) => {
            const { amount, unit } = priceParts(p);
            return (
              <PanelRow
                key={`${p.label}-${i}`}
                first={i === 0}
                accessible
                accessibilityLabel={`${p.label}: ${formatPrice(p)}${p.note ? `. ${p.note}` : ''}`}>
                <View style={styles.priceLine}>
                  <ThemedText type="small" style={styles.priceLabel}>
                    {p.label}
                  </ThemedText>
                  <View style={styles.figure}>
                    <ThemedText style={styles.amount}>{amount}</ThemedText>
                    <ThemedText type="caption" themeColor="textSecondary" style={styles.unit}>
                      {unit}
                    </ThemedText>
                  </View>
                </View>
                {p.note ? (
                  <ThemedText type="caption" themeColor="textSecondary">
                    {p.note}
                  </ThemedText>
                ) : null}
              </PanelRow>
            );
          })}
          {source ? (
            <PanelRow>
              <ThemedText type="caption" themeColor="textSecondary" testID="court-prices-source">
                {source}
              </ThemedText>
            </PanelRow>
          ) : null}
        </Panel>
      ) : loaded && court.access !== 'public' ? (
        <ThemedText type="caption" themeColor="textSecondary" testID="court-prices-none">
          No published prices yet. Ask the venue.
        </ThemedText>
      ) : null}

      {children}

      {links.length ? (
        <View style={styles.links}>
          {links.map((l) => (
            <TextButton key={l.url} label={l.label} onPress={() => Linking.openURL(l.url)} testID={`court-link-${l.label}`} />
          ))}
        </View>
      ) : null}
    </Section>
  );
}

const styles = StyleSheet.create({
  headline: { fontFamily: BrandFonts.uiSemiBold, fontSize: 18, lineHeight: 24 },
  prices: { marginTop: Spacing.two },
  priceLine: { flexDirection: 'row', alignItems: 'baseline', gap: Spacing.three },
  priceLabel: { flex: 1, minWidth: 0 },
  // Figure and unit on one baseline; the unit wraps under, right aligned, only when it must.
  figure: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'flex-end',
    alignItems: 'baseline',
    columnGap: Spacing.one,
    flexShrink: 1,
    maxWidth: '60%',
  },
  amount: { fontFamily: BrandFonts.display, fontSize: 20, lineHeight: 24, textAlign: 'right' },
  unit: { textAlign: 'right' },
  links: { flexDirection: 'row', flexWrap: 'wrap', columnGap: Spacing.four },
});
