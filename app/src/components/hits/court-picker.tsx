import { useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { LinkRow } from '@/components/ui/link-row';
import { Section } from '@/components/ui/section';
import { BrandFonts, Spacing } from '@/constants/theme';
import { useCourtSearch } from '@/hooks/use-court-search';
import { useTheme } from '@/hooks/use-theme';
import { markerSurface } from '@/lib/courts/geojson';
import type { Court, CourtSurface } from '@/lib/courts/types';

export type PickableCourt = { courtId: string; courtName: string; surfaces: CourtSurface[] };

/**
 * Where to play, when the planner opens without a court (Home's entry): the courts you
 * play most, then a search of the whole catalog. Search sends the words only, no location.
 * Also picks the court for "Add a court you've played" (app/log.tsx), with its own title,
 * test ids and a filter to the courts that can be logged.
 */
export function CourtPicker({
  yours,
  onPick,
  title = 'Plan a hit',
  prompt = 'Where do you want to play?',
  idPrefix = 'plan',
  canPick,
}: {
  yours: readonly PickableCourt[];
  onPick: (courtId: string, courtName: string) => void;
  title?: string;
  prompt?: string;
  /** Test id prefix: `plan` for the hit planner. */
  idPrefix?: string;
  /** Search results to offer; every court when left out. */
  canPick?: (court: Court) => boolean;
}) {
  const theme = useTheme();
  const [query, setQuery] = useState('');
  const search = useCourtSearch(query, null);
  const { searching, failed } = search;
  const courts = canPick ? search.courts.filter(canPick) : search.courts;
  const typing = query.trim().length >= 2;

  return (
    <View testID={`${idPrefix}-court-picker`}>
      <ThemedText type="title" accessibilityRole="header">
        {title}
      </ThemedText>
      <ThemedText type="small" themeColor="textSecondary">
        {prompt}
      </ThemedText>
      <TextInput
        value={query}
        onChangeText={setQuery}
        placeholder="Search courts"
        placeholderTextColor={theme.textSecondary}
        autoCorrect={false}
        returnKeyType="search"
        accessibilityLabel="Search courts"
        testID={`${idPrefix}-court-search`}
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
              testID={`${idPrefix}-court-${c.id}`}
            />
          ))}
          {!courts.length ? (
            <ThemedText type="small" themeColor="textSecondary">
              {searching
                ? 'Searching'
                : failed
                  ? 'Search did not go through. Try again.'
                  : search.courts.length
                    ? 'Only public, permit, pay and play, and members club courts can be added.'
                    : 'No courts by that name.'}
            </ThemedText>
          ) : null}
        </View>
      ) : yours.length ? (
        <Section title="Your courts" testID={`${idPrefix}-your-courts`}>
          <View style={styles.rows}>
            {yours.slice(0, 8).map((c) => (
              <LinkRow
                key={c.courtId}
                surface={markerSurface(c.surfaces)}
                title={c.courtName}
                onPress={() => onPick(c.courtId, c.courtName)}
                testID={`${idPrefix}-court-${c.courtId}`}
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
