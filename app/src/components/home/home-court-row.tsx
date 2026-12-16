import { Link } from 'expo-router';
import { Linking, Pressable, StyleSheet, View } from 'react-native';

import { CourtGlyph } from '@/components/court/court-glyph';
import { ThemedText } from '@/components/themed-text';
import { TextButton } from '@/components/ui/button';
import { Spacing } from '@/constants/theme';
import { markerSurface } from '@/lib/courts/geojson';
import type { AccessLink } from '@/lib/courts/access';
import type { Court } from '@/lib/courts/types';
import { courtConditionLine, courtFactsLine, openness } from '@/lib/home/courts';
import { courtHref } from '@/lib/navigation';

/**
 * One venue in "Play this week" on Home: the court drawn from above in its surface color
 * (dashed when it is closed today), the name and distance, then the facts players ask
 * first in a heavier line, who can play, what it costs (plain text; the court page frames
 * the prices with their source), the open line, and players' opinions with their counts.
 * The row opens the court page; the Book link under it opens the venue's booking page.
 */
export function HomeCourtRow({
  court,
  name,
  seasons,
  open,
  price,
  book,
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
  /** "Open today, year round"; the venue's `seasons` line replaces it when there is one. */
  open?: string | null;
  /** The cheapest way in: "From $36 an hour", "$15 a visit". */
  price?: string | null;
  /** The venue's booking page. */
  book?: AccessLink | null;
  distance: string | null;
  rating: string | null;
  busy: string | null;
  testID?: string;
}) {
  const facts = courtFactsLine(court);
  const condition = courtConditionLine(court);
  const closed = openness(court) === 'closed';
  const title = name ?? court.name;
  const when = seasons ?? open ?? null;
  const label = [title, distance, facts, condition, price, when, rating, busy].filter(Boolean).join('. ');
  const id = (part: string) => (testID ? `${testID}-${part}` : undefined);
  const link = (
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
          {price ? (
            <ThemedText type="small" testID={id('price')}>
              {price}
            </ThemedText>
          ) : null}
          {when ? (
            <ThemedText type="small" themeColor="textSecondary" testID={id(seasons ? 'seasons' : 'open')}>
              {when}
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
  if (!book) return link;
  // The Book link sits under the row, not inside it, so the two never nest.
  return (
    <View>
      {link}
      <View style={styles.book}>
        <TextButton
          label={book.label}
          onPress={() => {
            Linking.openURL(book.url).catch(() => {});
          }}
          accessibilityLabel={`${book.label} at ${title}`}
          testID={id('book')}
        />
      </View>
    </View>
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
  // Lines up with the text column: glyph width plus the row gap.
  book: { marginLeft: 32 + Spacing.three, alignItems: 'flex-start', marginTop: -Spacing.one },
});
