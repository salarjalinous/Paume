import { Stack, useLocalSearchParams } from 'expo-router';
import { useEffect } from 'react';
import { ActivityIndicator, Linking, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { BusyHistogram } from '@/components/busyness/busy-histogram';
import { BusyTicks } from '@/components/busyness/busy-ticks';
import { CourtGlyph } from '@/components/court/court-glyph';
import { ScoreFigure } from '@/components/court/score-figure';
import { MeterBar } from '@/components/ratings/meter-bar';
import { ThemedText } from '@/components/themed-text';
import { TextButton } from '@/components/ui/button';
import { Screen } from '@/components/ui/screen';
import { BallYellow, BrandFonts, MaxContentWidth, Radius, Spacing } from '@/constants/theme';
import { useCourtSummary } from '@/hooks/use-court-summary';
import { useCourt } from '@/hooks/use-courts';
import { useTheme } from '@/hooks/use-theme';
import { track } from '@/lib/analytics';
import { courtType } from '@/lib/analytics/court-type';
import { courtStatusLine, sourceCredit } from '@/lib/courts/describe';
import { markerSurface } from '@/lib/courts/geojson';
import { ratingsLine, shownMeters } from '@/lib/courts/summary';
import { loadCourtSummary } from '@/lib/courts/summary-api';
import { courtSummary } from '@/lib/courts/types';
import { openCheckin } from '@/lib/navigation';
import { WAIT_LABELS } from '@/lib/ratings/meters';

/**
 * Court page (docs/specs/ui-build.md, Court page): the court drawn from above, what it
 * is, players' score, busy now and a typical day, and what players say per meter.
 * Every opinion shows its count and recency, never stated as fact (Rule 2).
 */
export default function CourtScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { court, loading, failed } = useCourt(id);
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const summary = useCourtSummary(court?.id ?? null, loadCourtSummary);

  useEffect(() => {
    // The kind of court only, never which one (decision log, check-in analytics).
    if (court) track('court_opened', courtType(court));
  }, [court]);

  if (!court) {
    return (
      <Screen underHeader>
        {loading ? (
          <ActivityIndicator testID="court-loading" accessibilityLabel="Loading court" />
        ) : (
          <ThemedText type="default">
            {failed
              ? 'Could not load this court. Check your connection and try again.'
              : 'This court is not in the public catalog.'}
          </ThemedText>
        )}
      </Screen>
    );
  }

  const facts = courtSummary(court);
  const closed = court.status === 'closed';
  const meters = shownMeters(summary.meters);
  const directions = `https://maps.apple.com/?daddr=${court.location.latitude},${court.location.longitude}`;

  return (
    <View style={[styles.flex, { backgroundColor: theme.background }]}>
      <Stack.Screen options={{ title: '' }} />
      <ScrollView
        testID="court-screen"
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 120 }]}
        contentInsetAdjustmentBehavior="automatic">
        <View style={styles.inner}>
          <View style={[styles.hero, { backgroundColor: theme.backgroundElement }]}>
            <CourtGlyph surface={markerSurface(court.surfaces)} width={260} orientation="landscape" />
            <View style={[styles.ball, { backgroundColor: BallYellow }]} />
          </View>

          <View style={styles.header}>
            <ThemedText type="courtName" accessibilityRole="header" style={styles.name}>
              {court.name}
            </ThemedText>
            <ThemedText type="caption" themeColor="textSecondary" style={styles.facts}>
              {[facts || null, court.borough].filter(Boolean).join(' · ')}
            </ThemedText>
          </View>

          <ThemedText type="smallBold" style={styles.status} testID="court-status">
            {courtStatusLine(court)}
          </ThemedText>
          {court.reviewStatus === 'needs_review' ? (
            <ThemedText type="caption" themeColor="textSecondary">
              From open map data, not yet checked by Paume. Details may be out of date.
            </ThemedText>
          ) : null}

          <View style={styles.block}>
            <ScoreFigure
              score={summary.score}
              n={summary.scorePlayers}
              lastRatedAt={summary.lastRatedAt}
              yourRank={summary.yourRank}
            />
          </View>

          {summary.live || summary.typical ? (
            <View style={[styles.block, styles.ruled, { borderTopColor: theme.rule }]} testID="court-busy">
              <ThemedText type="smallBold" accessibilityRole="header" style={styles.h2}>
                Busy now
              </ThemedText>
              {summary.live ? <BusyTicks {...summary.live} /> : null}
              {summary.typical ? (
                <BusyHistogram
                  hours={summary.typical.hours}
                  dayLabel={summary.typical.dayLabel}
                  nowHour={new Date().getHours()}
                />
              ) : null}
            </View>
          ) : null}

          <View style={[styles.block, styles.ruled, { borderTopColor: theme.rule }]} testID="court-ratings">
            <ThemedText type="smallBold" accessibilityRole="header" style={styles.h2}>
              What players say
            </ThemedText>
            {meters.length || summary.wait ? (
              <>
                {summary.wait ? (
                  <ThemedText type="small" testID="court-wait">
                    Wait: {WAIT_LABELS[summary.wait.top].toLowerCase()}, say {summary.wait.count} of {summary.wait.n}{' '}
                    players
                  </ThemedText>
                ) : null}
                {meters.map((m) => (
                  <MeterBar key={m.id} mode="read" label={m.label} value={m.mean} n={m.n} />
                ))}
                <ThemedText type="caption" themeColor="textSecondary" testID="court-ratings-count">
                  {ratingsLine(summary.ratings, summary.lastRatedAt)}
                </ThemedText>
              </>
            ) : (
              <ThemedText type="caption" themeColor="textSecondary">
                Ratings for surface, nets, lights, and how busy it gets appear here after players check in. Each one
                shows how many players rated it and when.
              </ThemedText>
            )}
          </View>

          {court.bookingUrl ? (
            <View style={styles.block}>
              <TextButton label="Booking and permits" onPress={() => Linking.openURL(court.bookingUrl!)} />
            </View>
          ) : null}

          <ThemedText type="caption" themeColor="textSecondary" style={styles.credit}>
            {sourceCredit(court)}
          </ThemedText>
        </View>
      </ScrollView>

      <View
        style={[
          styles.bar,
          { paddingBottom: insets.bottom + Spacing.three, backgroundColor: theme.background, shadowColor: '#000' },
        ]}>
        {!closed ? (
          <Pressable
            onPress={() => openCheckin(court.id)}
            accessibilityRole="button"
            testID="court-checkin"
            style={({ pressed }) => [styles.primary, { backgroundColor: theme.accent, opacity: pressed ? 0.85 : 1 }]}>
            <ThemedText style={[styles.buttonText, { color: theme.onAccent }]}>Check in</ThemedText>
          </Pressable>
        ) : null}
        <Pressable
          onPress={() => Linking.openURL(directions)}
          accessibilityRole="button"
          testID="court-directions"
          style={({ pressed }) => [
            styles.secondary,
            closed && styles.flex,
            { backgroundColor: theme.backgroundElement, opacity: pressed ? 0.85 : 1 },
          ]}>
          <ThemedText style={styles.buttonText}>Directions</ThemedText>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { paddingHorizontal: Spacing.four - 4, paddingTop: Spacing.two, alignItems: 'center' },
  inner: { width: '100%', maxWidth: MaxContentWidth },
  hero: { height: 150, borderRadius: Radius.control, alignItems: 'center', justifyContent: 'center' },
  ball: { position: 'absolute', width: 10, height: 10, borderRadius: 5, right: '27%', top: '30%' },
  header: { gap: Spacing.two, marginTop: Spacing.four - 6 },
  name: { fontSize: 31, lineHeight: 34 },
  facts: { fontSize: 14, lineHeight: 20 },
  status: { marginTop: Spacing.three, fontSize: 15 },
  block: { marginTop: Spacing.four - 4, gap: Spacing.two },
  ruled: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: Spacing.three },
  h2: { fontSize: 16 },
  credit: { marginTop: Spacing.five },
  bar: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    flexDirection: 'row',
    gap: 12,
    paddingHorizontal: Spacing.four - 4,
    paddingTop: Spacing.three - 2,
    shadowOpacity: 0.08,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: -6 },
    elevation: 8,
  },
  primary: { flex: 1, minHeight: 52, borderRadius: Radius.control, alignItems: 'center', justifyContent: 'center' },
  secondary: {
    minWidth: 120,
    minHeight: 52,
    borderRadius: Radius.control,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: Spacing.four,
  },
  buttonText: { fontFamily: BrandFonts.uiSemiBold, fontSize: 16 },
});
