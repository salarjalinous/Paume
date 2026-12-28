import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect } from 'react';
import { ActivityIndicator, Linking, Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { BusyHistogram } from '@/components/busyness/busy-histogram';
import { BusyTicks } from '@/components/busyness/busy-ticks';
import { CourtBrief } from '@/components/court/court-brief';
import { CourtFactsRow } from '@/components/court/court-facts';
import { CourtReports } from '@/components/court/court-reports';
import { CrowdPrices } from '@/components/court/crowd-prices';
import { Report311 } from '@/components/court/report-311';
import { CourtGlyph } from '@/components/court/court-glyph';
import { FriendsHere } from '@/components/court/friends-here';
import { SaveControl } from '@/components/court/save-control';
import { ScoreFigure } from '@/components/court/score-figure';
import { WhoCanPlay } from '@/components/court/who-can-play';
import { YourRating } from '@/components/court/your-rating';
import { VenueRows } from '@/components/venue/venue-rows';
import { GooglePlaceSection } from '@/components/google/google-place-section';
import { PlanHitEntry } from '@/components/hits/plan-hit-entry';
import { Sketch } from '@/components/illustrations/sketch';
import { CourtGallery } from '@/components/photos/court-gallery';
import { MeterBar } from '@/components/ratings/meter-bar';
import { RatingsTrust } from '@/components/ratings/ratings-trust';
import { ThemedText } from '@/components/themed-text';
import { TextButton } from '@/components/ui/button';
import { Screen } from '@/components/ui/screen';
import { Section } from '@/components/ui/section';
import { DataCredit } from '@/components/court/data-credit';
import { BallYellow, BrandFonts, MaxContentWidth, Radius, Spacing } from '@/constants/theme';
import { COURT_M } from '@/lib/courts/geometry';
import { useCourtAccess } from '@/hooks/use-court-access';
import { useCourtBrief } from '@/hooks/use-court-brief';
import { useCourtReports } from '@/hooks/use-court-reports';
import { useCourtSummaryState } from '@/hooks/use-court-summary';
import { useGooglePlace } from '@/hooks/use-google-place';
import { useCourt } from '@/hooks/use-courts';
import { useCourtFriends } from '@/hooks/use-court-friends';
import { useLoggedSessions } from '@/hooks/use-logged-sessions';
import { useSavedCourts } from '@/hooks/use-saved-courts';
import { useMyCourtRating } from '@/hooks/use-my-court-rating';
import { useCourtGallery } from '@/hooks/use-photos';
import { useRatingTrust } from '@/hooks/use-rating-trust';
import { useTheme } from '@/hooks/use-theme';
import { useVenues } from '@/hooks/use-venues';
import { track } from '@/lib/analytics';
import { courtType } from '@/lib/analytics/court-type';
import { loadCourtAccess } from '@/lib/courts/access';
import { loadCourtBrief } from '@/lib/courts/brief';
import { loadCourtReports } from '@/lib/courts/reports';
import { courtOpenLine, sourceCredit } from '@/lib/courts/describe';
import { directionsUrl, entranceFor } from '@/lib/courts/entrances';
import { markerSurface } from '@/lib/courts/geojson';
import { SURFACE_LABELS } from '@/lib/courts/types';
import { ratingsLine, shownMeters } from '@/lib/courts/summary';
import { loadCourtSummary } from '@/lib/courts/summary-api';
import { googleMapsSearchUrl, wantsGoogle } from '@/lib/google/places';
import { useRefreshOnFocus } from '@/lib/data/use-refresh';
import { logSessionHref, openCheckin, openRank, openRate, scoresHref } from '@/lib/navigation';
import { canLog, LOGGED_CAPTION } from '@/lib/logged/logged';
import { loadMyCourtRating } from '@/lib/ratings/api';
import { HOW_SCORES_WORK } from '@/lib/ratings/score-copy';
import { loadRatingTrust } from '@/lib/ratings/trust';
import { loadCourtFriends } from '@/lib/social/friends';
import { LEAD_SUMMARY, WAIT_LABELS } from '@/lib/ratings/meters';
import { venueOf } from '@/lib/venues/venues';

/**
 * Court page (docs/specs/ui-build.md, Court page): the court drawn from above, what it
 * is, what players say per meter (condition first), then players' preference (the
 * head-to-head score), busy now and a typical day.
 * Every opinion shows its count and recency, never stated as fact (Rule 2).
 */
export default function CourtScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { court, loading, failed, retry } = useCourt(id);
  // Back from a check-in, rating or rank above this page, or another tab: reload what players say.
  useRefreshOnFocus(['court-summary']);
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { width: windowWidth } = useWindowDimensions();
  const { data: summary, loaded: summaryLoaded } = useCourtSummaryState(court?.id ?? null, loadCourtSummary);
  // Google content fills in while Paume players have little to say (docs/specs/google-places.md).
  const google = useGooglePlace(court?.id ?? null, summaryLoaded && wantsGoogle(summary));
  const access = useCourtAccess(court?.id ?? null, loadCourtAccess);
  // What public pages and players say, as reports with sources (Rule 2). Court page only, never the map.
  const brief = useCourtBrief(court?.id ?? null, loadCourtBrief);
  // A Parks site and its bubble are one venue: the page names the venue and lists its rows.
  const venues = useVenues(court ? [court.id] : []);
  const venue = court ? venueOf(venues, court.id) : null;
  // Want to play and Favorite: private to the player (docs/specs/saved-courts.md).
  const saved = useSavedCourts();
  // The player's own rating (private to them) and the Rate and Rank entries.
  const mine = useMyCourtRating(court?.id ?? null, loadMyCourtRating);
  // How players answered, regulars beside first visits: aggregates only (Rule 2).
  const trust = useRatingTrust(court?.id ?? null, loadRatingTrust);
  // Friends who played here, released two days on, and how many rank it (Rule 1).
  const friends = useCourtFriends(court?.id ?? null, loadCourtFriends);
  // Tips, nets and clay reports, and what players paid, from verified check-ins (docs/specs/court-reports.md).
  const reports = useCourtReports(court?.id ?? null, loadCourtReports);
  // Played here before Paume: logged to the player's own record, earning nothing (docs/specs/logged-sessions.md).
  const logged = useLoggedSessions();
  // Players' photos of the court, no names, each looked at by a person first (docs/specs/photos.md).
  const gallery = useCourtGallery(court?.id ?? null);

  useEffect(() => {
    // The kind of court only, never which one (decision log, check-in analytics).
    if (court) track('court_opened', courtType(court));
  }, [court]);

  if (!court) {
    return (
      <Screen underHeader>
        {loading ? (
          <View style={styles.missing}>
            <ActivityIndicator testID="court-loading" accessibilityLabel="Loading court" />
            <ThemedText type="small" themeColor="textSecondary" style={styles.loadingText}>
              Loading the court
            </ThemedText>
          </View>
        ) : (
          <View style={styles.missing}>
            {/* Just a corner of a court: it exists, the rest is not ours to show. Errors stay plain. */}
            {failed ? null : <Sketch name="court-corner" testID="court-missing-corner" />}
            <ThemedText type="default">
              {failed
                ? 'Could not load this court. Check your connection and try again.'
                : 'This court is not in the public catalog.'}
            </ThemedText>
            {failed ? <TextButton label="Try again" onPress={retry} testID="court-retry" /> : null}
          </View>
        )}
      </Screen>
    );
  }

  const closed = court.status === 'closed';
  const meters = shownMeters(summary.meters);
  // Surface per surface played, only where the court has more than one surface to tell apart.
  const bySurface = summary.surfaces ?? [];
  const surfaceSplit = bySurface.length > 1 || (bySurface.length === 1 && court.surfaces.length > 1) ? bySurface : [];
  // At the big parks, the courts' own spot and the gate nearest them (lib/courts/entrances.ts).
  const entrance = entranceFor(court);
  const directions = directionsUrl(court, entrance);
  const place = entrance?.courtsAt ?? access.data.address ?? court.borough;

  return (
    <View style={[styles.flex, { backgroundColor: theme.background }]}>
      <Stack.Screen options={{ title: '' }} />
      <ScrollView
        testID="court-screen"
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 120 }]}
        contentInsetAdjustmentBehavior="automatic">
        <View style={styles.inner}>
          <View style={styles.hero}>
            <CourtGlyph
              surface={markerSurface(court.surfaces)}
              width={Math.min(windowWidth - Spacing.gutter * 2, 420)}
              orientation="landscape"
              posts>
              {(layout) => {
                // A serve just landed in the deuce box, a ball's width inside the service line.
                const p = layout.point(
                  COURT_M.doublesWidth / 2 + 1.6,
                  COURT_M.length / 2 + COURT_M.serviceFromNet - 0.5,
                );
                const d = Math.max(7, layout.scale * 0.8);
                return (
                  <View
                    style={[
                      styles.ball,
                      { width: d, height: d, borderRadius: d / 2, left: p.x - d / 2, top: p.y - d / 2 },
                      { backgroundColor: BallYellow },
                    ]}
                  />
                );
              }}
            </CourtGlyph>
          </View>

          <View style={styles.header}>
            <ThemedText type="title" accessibilityRole="header">
              {venue?.name ?? court.name}
            </ThemedText>
            {venue && venue.name !== court.name ? (
              <ThemedText type="smallBold" testID="court-row-name">
                {court.name}
              </ThemedText>
            ) : null}
            {place ? (
              <ThemedText type="small" themeColor="textSecondary" testID="court-place">
                {place}
              </ThemedText>
            ) : null}
            {entrance ? (
              <ThemedText type="small" testID="court-entrance">
                {entrance.enter}
              </ThemedText>
            ) : null}
          </View>

          <View style={styles.facts}>
            <CourtFactsRow court={court} />
          </View>

          {courtOpenLine(court) ? (
            <ThemedText type="smallBold" style={styles.status} testID="court-status">
              {courtOpenLine(court)}
            </ThemedText>
          ) : null}
          {court.reviewStatus === 'needs_review' ? (
            <ThemedText type="caption" themeColor="textSecondary">
              From open map data, not yet checked by Paume. Details may be out of date.
            </ThemedText>
          ) : null}

          <View style={styles.block}>
            <SaveControl courtId={court.id} venueId={venue?.id ?? null} saved={saved} />
            {/* An invite link for a time here; never listed on this page (docs/specs/hits.md). */}
            <PlanHitEntry courtId={court.id} />
            {canLog(court.access) ? (
              logged.isLogged(court.id, venue?.id ?? null) ? (
                <ThemedText type="caption" themeColor="textSecondary" testID="court-logged">
                  {`In your Stadium: ${LOGGED_CAPTION.toLowerCase()}. Check in next time you play here.`}
                </ThemedText>
              ) : (
                <TextButton
                  label="I've played here before"
                  accessibilityLabel="I've played here before. Adds this court to your Stadium record"
                  onPress={() =>
                    logged.status === 'signed-out' ? router.push('/sign-in') : router.push(logSessionHref(court.id))
                  }
                  testID="court-log-session"
                />
              )
            ) : null}
          </View>

          <CourtGallery photos={gallery} courtName={venue?.name ?? court.name} />

          <Section title="What players say" gap={Spacing.two} testID="court-ratings">
            {meters.length || summary.wait || summary.leadTime ? (
              <>
                {summary.wait ? (
                  <ThemedText type="small" testID="court-wait">
                    Wait: {WAIT_LABELS[summary.wait.top].toLowerCase()}, say {summary.wait.count} of {summary.wait.n}{' '}
                    players
                  </ThemedText>
                ) : null}
                {summary.leadTime ? (
                  <ThemedText type="small" testID="court-lead-time">
                    Typical lead time: {LEAD_SUMMARY[summary.leadTime.top]}, say {summary.leadTime.count} of{' '}
                    {summary.leadTime.n} players
                  </ThemedText>
                ) : null}
                {meters.map((m) => (
                  <MeterBar key={m.id} mode="read" label={m.label} value={m.mean} n={m.n} />
                ))}
                {surfaceSplit.map((s) => (
                  <MeterBar
                    key={`surface-${s.surface}`}
                    mode="read"
                    label={`${SURFACE_LABELS[s.surface]} surface`}
                    value={s.mean}
                    n={s.n}
                  />
                ))}
                <ThemedText type="caption" themeColor="textSecondary" testID="court-ratings-count">
                  {ratingsLine(summary.ratings, summary.lastRatedAt)}
                </ThemedText>
                <RatingsTrust trust={trust} courtId={court.id} courtName={venue?.name ?? court.name} />
              </>
            ) : (
              <ThemedText type="caption" themeColor="textSecondary">
                Ratings for surface, nets, lights, and how busy it gets appear here after players check in. Each one
                shows how many players rated it and when.
              </ThemedText>
            )}
            {/* The overall number follows the meters: players' preference, not the court's condition (Rule 2). */}
            <View style={styles.score}>
              <ScoreFigure
                score={summary.score}
                n={summary.scorePlayers}
                isNew={summary.scoreNew}
                lastRatedAt={summary.lastRatedAt}
                yourRank={summary.yourRank}
              />
              <TextButton label={HOW_SCORES_WORK} onPress={() => router.push(scoresHref)} testID="court-scores-help" />
            </View>
          </Section>

          <YourRating mine={mine} onRate={openRate} onRank={openRank} />

          {venue ? <VenueRows venue={venue} currentId={court.id} /> : null}

          <WhoCanPlay court={court} info={access.data} loaded={access.loaded}>
            <CrowdPrices reports={reports.data} onChanged={reports.reload} />
          </WhoCanPlay>

          {summary.live || summary.typical ? (
            <Section title="Busy now" gap={Spacing.two} testID="court-busy">
              {summary.live ? <BusyTicks {...summary.live} /> : null}
              {summary.typical ? (
                <BusyHistogram
                  hours={summary.typical.hours}
                  dayLabel={summary.typical.dayLabel}
                  nowHour={new Date().getHours()}
                />
              ) : null}
            </Section>
          ) : null}

          <CourtReports reports={reports.data} onChanged={reports.reload} />
          <Report311 court={court} />

          <FriendsHere friends={friends} />

          <CourtBrief brief={brief.data} />

          <View style={styles.google} testID="court-google">
            {summaryLoaded && wantsGoogle(summary) ? (
              <GooglePlaceSection place={google.place} loading={google.loading} searchUrl={googleMapsSearchUrl(court)} />
            ) : summaryLoaded ? (
              <TextButton
                label="Look it up on Google Maps"
                onPress={() => Linking.openURL(googleMapsSearchUrl(court))}
              />
            ) : null}
          </View>

          <DataCredit text={sourceCredit(court)} style={styles.credit} testID="court-source-credit" />
        </View>
      </ScrollView>

      <View
        style={[
          styles.bar,
          {
            paddingBottom: insets.bottom + Spacing.three,
            backgroundColor: theme.background,
            borderTopColor: theme.rule,
          },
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
          accessibilityHint={entrance?.directionsTo ? 'Opens directions to the park entrance nearest the courts' : undefined}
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
  missing: { gap: Spacing.four, marginTop: Spacing.three },
  loadingText: { textAlign: 'center' },
  flex: { flex: 1 },
  content: { paddingHorizontal: Spacing.gutter, paddingTop: Spacing.three, alignItems: 'center' },
  inner: { width: '100%', maxWidth: MaxContentWidth },
  hero: { alignItems: 'center', paddingVertical: Spacing.three },
  ball: { position: 'absolute' },
  header: { gap: Spacing.one, marginTop: Spacing.four },
  facts: { marginTop: Spacing.four },
  status: { marginTop: Spacing.three, fontSize: 15 },
  block: { marginTop: Spacing.four, gap: Spacing.two },
  score: { marginTop: Spacing.three, gap: Spacing.one },
  google: { marginTop: Spacing.five, gap: Spacing.two },
  credit: { marginTop: Spacing.five },
  bar: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    flexDirection: 'row',
    gap: 12,
    paddingHorizontal: Spacing.gutter,
    paddingTop: Spacing.three,
    // Content scrolls under the bar; one chalk line marks its edge, no shadow.
    borderTopWidth: StyleSheet.hairlineWidth,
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
