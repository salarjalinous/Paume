import { Link } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';

import { CourtGlyph } from '@/components/court/court-glyph';
import { ThemedText } from '@/components/themed-text';
import { Spacing } from '@/constants/theme';
import { markerSurface } from '@/lib/courts/geojson';
import type { Court } from '@/lib/courts/types';
import { courtConditionLine, courtFactsLine, openness } from '@/lib/home/courts';
import { courtHref } from '@/lib/navigation';

/**
 * One court on Home: the court drawn from above in its surface color (dashed when it is
 * closed today), the name and distance, then the facts players ask first in a heavier
 * line, who can play and today's condition, and players' opinions with their counts.
 * The whole row opens the court page.
 */
export function HomeCourtRow({
  court,
  name,
  seasons,
  distance,
  rating,
  busy,
  testID,
}: {
  court: Court;
  /** The venue's name when the court is one row of a venue (docs/specs/courts-catalog.md section 5). */
  name?: string;
  /** The venue's rows in one line: "Outdoor closed until Apr 7, bubble open now". */
  seasons?: string | null;
  distance: string | null;
  rating: string | null;
  busy: string | null;
  testID?: string;
}) {
  const facts = courtFactsLine(court);
  const condition = courtConditionLine(court);
  const closed = openness(court) === 'closed';
  const title = name ?? court.name;
  const label = [title, distance, facts, condition, seasons, rating, busy].filter(Boolean).join('. ');
  return (
    <Link href={courtHref(court.id)} asChild>
      <Pressable
        style={styles.row}
        accessibilityRole="link"
        accessibilityLabel={label}
        accessibilityHint="Opens the court page"
        testID={testID}>
        <View style={styles.glyph}>
          <CourtGlyph surface={markerSurface(court.surfaces)} size="row" faint={closed} />
        </View>
        <View style={styles.text}>
          <View style={styles.nameRow}>
            <ThemedText type="courtNameSmall" style={styles.name}>
              {title}
            </ThemedText>
            {distance ? (
              <ThemedText type="small" themeColor="textSecondary" style={styles.distance}>
                {distance}
              </ThemedText>
            ) : null}
          </View>
          <ThemedText type="smallBold" style={styles.facts} testID={testID ? `${testID}-facts` : undefined}>
            {facts}
          </ThemedText>
          <ThemedText
            type="small"
            themeColor={closed ? 'textSecondary' : 'text'}
            testID={testID ? `${testID}-condition` : undefined}>
            {condition}
          </ThemedText>
          {seasons ? (
            <ThemedText type="small" themeColor="textSecondary" testID={testID ? `${testID}-seasons` : undefined}>
              {seasons}
            </ThemedText>
          ) : null}
          {rating ? (
            <ThemedText type="caption" themeColor="textSecondary" testID={testID ? `${testID}-rating` : undefined}>
              {rating}
            </ThemedText>
          ) : null}
          {busy ? (
            <ThemedText type="caption" themeColor="textSecondary" testID={testID ? `${testID}-busy` : undefined}>
              {busy}
            </ThemedText>
          ) : null}
        </View>
      </Pressable>
    </Link>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.three, paddingVertical: Spacing.one },
  glyph: { width: 32, alignItems: 'center', paddingTop: Spacing.one },
  text: { flex: 1, minWidth: 0, gap: Spacing.half },
  nameRow: { flexDirection: 'row', alignItems: 'baseline', gap: Spacing.three },
  name: { flex: 1, fontSize: 21, lineHeight: 26 },
  distance: { flexShrink: 0 },
  facts: { fontSize: 16, lineHeight: 22 },
});
