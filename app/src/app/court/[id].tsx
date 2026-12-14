import { Stack, useLocalSearchParams } from 'expo-router';
import { useEffect } from 'react';
import { Linking, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { PrimaryButton, TextButton } from '@/components/ui/button';
import { Screen } from '@/components/ui/screen';
import { Section } from '@/components/ui/section';
import { Spacing } from '@/constants/theme';
import { track } from '@/lib/analytics';
import { findCourt } from '@/lib/courts/cache';
import { courtStatusLine, sourceCredit } from '@/lib/courts/describe';
import { courtSummary } from '@/lib/courts/types';
import { openCheckin } from '@/lib/navigation';

/**
 * Court page. Catalog facts with their source; ratings, ranking, and busyness
 * slot in below as those features land (docs/specs). Ratings will always show
 * counts and recency, never stated as fact (Rule 2).
 */
export default function CourtScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const court = id ? findCourt(id) : null;

  useEffect(() => {
    if (court) track('court_opened', { court_id: court.id });
  }, [court]);

  if (!court) {
    return (
      <Screen underHeader>
        <ThemedText type="default">This court is not in the public catalog.</ThemedText>
      </Screen>
    );
  }

  const summary = courtSummary(court);
  const closed = court.status === 'closed';

  return (
    <Screen testID="court-screen" underHeader>
      <Stack.Screen options={{ title: '' }} />
      <View style={styles.header}>
        <ThemedText type="courtName">{court.name}</ThemedText>
        {summary ? (
          <ThemedText type="small" themeColor="textSecondary">
            {summary}
          </ThemedText>
        ) : null}
        {court.borough ? (
          <ThemedText type="small" themeColor="textSecondary">
            {court.borough}
          </ThemedText>
        ) : null}
      </View>

      <ThemedText type="default" style={styles.status} testID="court-status">
        {courtStatusLine(court)}
      </ThemedText>
      {court.reviewStatus === 'needs_review' ? (
        <ThemedText type="caption" themeColor="textSecondary">
          From open map data, not yet checked by Paume. Details may be out of date.
        </ThemedText>
      ) : null}

      <View style={styles.cta}>
        {!closed ? <PrimaryButton label="Check in here" onPress={() => openCheckin(court.id)} testID="court-checkin" /> : null}
        {court.bookingUrl ? (
          <TextButton label="Booking and permits" onPress={() => Linking.openURL(court.bookingUrl!)} />
        ) : null}
      </View>

      <Section title="Players say" testID="court-ratings">
        <ThemedText type="caption" themeColor="textSecondary">
          Ratings for surface, nets, lights, and how busy it gets appear here after players check in. Each one shows how
          many players rated it and when.
        </ThemedText>
      </Section>

      <ThemedText type="caption" themeColor="textSecondary" style={styles.credit}>
        {sourceCredit(court)}
      </ThemedText>
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: { gap: Spacing.one, marginTop: Spacing.three },
  status: { marginTop: Spacing.four },
  cta: { marginTop: Spacing.four, gap: Spacing.two, alignItems: 'flex-start' },
  credit: { marginTop: Spacing.five },
});
