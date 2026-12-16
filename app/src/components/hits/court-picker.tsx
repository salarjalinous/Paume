import { useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { LinkRow } from '@/components/ui/link-row';
import { Section } from '@/components/ui/section';
import { BrandFonts, Spacing } from '@/constants/theme';
import { useCourtSearch } from '@/hooks/use-court-search';
import { useTheme } from '@/hooks/use-theme';
import { markerSurface } from '@/lib/courts/geojson';
import type { CourtSurface } from '@/lib/courts/types';

export type PickableCourt = { courtId: string; courtName: string; surfaces: CourtSurface[] };

/**
 * Where to play, when the planner opens without a court (Home's entry): the courts you
 * play most, then a search of the whole catalog. Search sends the words only, no location.
 */
export function CourtPicker({
  yours,
  onPick,
}: {
  yours: readonly PickableCourt[];
  onPick: (courtId: string, courtName: string) => void;
}) {
  const theme = useTheme();
  const [query, setQuery] = useState('');
  const { courts, searching, failed } = useCourtSearch(query, null);
  const typing = query.trim().length >= 2;

  return (
    <View testID="plan-court-picker">
      <ThemedText type="title" accessibilityRole="header">
        Plan a hit
      </ThemedText>
      <ThemedText type="small" themeColor="textSecondary">
        Where do you want to play?
      </ThemedText>
      <TextInput
        value={query}
        onChangeText={setQuery}
        placeholder="Search courts"
        placeholderTextColor={theme.textSecondary}
        autoCorrect={false}
        returnKeyType="search"
        accessibilityLabel="Search courts"
        testID="plan-court-search"
        style={[styles.input, { color: theme.text, borderColor: theme.drawing }]}
      />
      {typing ? (
        <View style={styles.rows}>
          {courts.map((c) => (
            <LinkRow
              key={c.id}
              surface={markerSurface(c.surfaces)}
              title={c.name}
              subtitle={c.borough}
              onPress={() => onPick(c.id, c.name)}
              testID={`plan-court-${c.id}`}
            />
          ))}
          {!courts.length ? (
            <ThemedText type="small" themeColor="textSecondary">
              {searching ? 'Searching' : failed ? 'Search did not go through. Try again.' : 'No courts by that name.'}
            </ThemedText>
          ) : null}
        </View>
      ) : yours.length ? (
        <Section title="Your courts" testID="plan-your-courts">
          <View style={styles.rows}>
            {yours.slice(0, 8).map((c) => (
              <LinkRow
                key={c.courtId}
                surface={markerSurface(c.surfaces)}
                title={c.courtName}
                onPress={() => onPick(c.courtId, c.courtName)}
                testID={`plan-court-${c.courtId}`}
              />
            ))}
          </View>
        </Section>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  input: {
    fontFamily: BrandFonts.display,
    fontSize: 24,
    lineHeight: 32,
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingVertical: Spacing.two,
    marginTop: Spacing.four,
  },
  rows: { gap: Spacing.three, marginTop: Spacing.four },
});
