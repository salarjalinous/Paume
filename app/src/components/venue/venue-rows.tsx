import { Link } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Panel, PanelRow } from '@/components/ui/panel';
import { Section } from '@/components/ui/section';
import { Spacing } from '@/constants/theme';
import { courtFactsLine } from '@/lib/home/courts';
import { courtHref } from '@/lib/navigation';
import { orderedRows, rowState, type Venue } from '@/lib/venues/venues';

/**
 * The court page's venue section (docs/specs/courts-catalog.md section 5): each court row
 * of the venue with its facts and today's state ("closed until Apr 7", "open now"). The
 * row this page shows is marked; the others open their own page.
 */
export function VenueRows({ venue, currentId }: { venue: Venue; currentId: string }) {
  const rows = orderedRows(venue);
  return (
    <Section title="Courts at this venue" gap={0} testID="venue-rows">
      <Panel>
        {rows.map((r, i) => {
          const current = r.id === currentId;
          const state = rowState(r);
          const line = `${courtFactsLine(r)}. ${state.charAt(0).toUpperCase()}${state.slice(1)}`;
          const body = (
            <View style={styles.text}>
              <ThemedText type="smallBold">{r.name}</ThemedText>
              <ThemedText type="small" themeColor="textSecondary">
                {line}
              </ThemedText>
              {current ? (
                <ThemedText type="caption" themeColor="textSecondary">
                  This page
                </ThemedText>
              ) : null}
            </View>
          );
          return (
            <PanelRow key={r.id} first={i === 0} testID={`venue-row-${r.id}`}>
              {current ? (
                body
              ) : (
                <Link href={courtHref(r.id)} asChild>
                  <Pressable
                    accessibilityRole="link"
                    accessibilityLabel={`${r.name}. ${line}`}
                    accessibilityHint="Opens this court's page">
                    {body}
                  </Pressable>
                </Link>
              )}
            </PanelRow>
          );
        })}
      </Panel>
    </Section>
  );
}

const styles = StyleSheet.create({
  text: { gap: Spacing.half },
});
