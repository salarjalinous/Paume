import { useMemo, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { HomeActivity } from '@/components/home/home-activity';
import { HomeCourtRow } from '@/components/home/home-court-row';
import { ThemedText } from '@/components/themed-text';
import { PrimaryButton, TextButton } from '@/components/ui/button';
import { Screen } from '@/components/ui/screen';
import { Panel, PanelRow } from '@/components/ui/panel';
import { Section } from '@/components/ui/section';
import { Spacing } from '@/constants/theme';
import { useAreaWeather, useCourtExtras, useHomeCourts } from '@/hooks/use-home';
import { useMapCenter } from '@/hooks/use-map-center';
import { useSession } from '@/lib/auth/session';
import { useMyRecord } from '@/lib/checkin/mine';
import { sourceCredit } from '@/lib/courts/describe';
import { courtsInRange } from '@/lib/courts/in-range';
import { todayTitle } from '@/lib/dates';
import { formatDistance } from '@/lib/geo/format';
import { seasonBrief, sunsetBrief, weatherArea, weatherBrief } from '@/lib/home/briefs';
import { busyNowLine, closerCourtsLine, homeCourtList, homeRatingLine } from '@/lib/home/courts';
import { openCheckin } from '@/lib/navigation';
import { streakLine } from '@/lib/streak/weekly';
import { useRefreshOnFocus } from '@/lib/data/use-refresh';
import { collapseByVenue, EMPTY_VENUES, pickInRange, venueOf, venueSeasonLine } from '@/lib/venues/venues';

/**
 * Home, the first tab (docs/decisions.md, Home replaces the Check in tab): check in, the
 * nearest open courts with what players say about them, a few briefs for today, and
 * activity. Location stays on the phone: court lists send a point rounded to 3 decimals,
 * weather is asked by borough, and nothing here sends the player's position anywhere else.
 */
export default function HomeScreen() {
  const now = useMemo(() => new Date(), []);
  // Native tabs stay mounted: coming back to Home re-reads location and the player's record.
  useRefreshOnFocus(['location', 'checkins', 'profile']);
  const location = useMapCenter();
  const located = location.origin === 'device';
  const { data, error } = useHomeCourts(location.center, !location.loading);
  const all = useMemo(() => data?.courts ?? [], [data]);
  const venues = data?.venues ?? EMPTY_VENUES;
  // One entry per venue: a Parks site and its winter bubble are one place (decision log, venues).
  const list = useMemo(() => homeCourtList(collapseByVenue(all, venues)), [all, venues]);
  const extras = useCourtExtras(list.courts, venues);
  // The court a check-in here would record: at a twin venue, the row open today.
  const here = located ? pickInRange(courtsInRange(all), venues) : null;
  // Nothing within 10 km: the player is outside New York, so the list is the city's and
  // distances, the light and the "within" counts would only say how far away it is.
  const outside = data?.scope === 'city' && located;

  const session = useSession();
  const signedIn = session === undefined ? undefined : !!session;
  const record = useMyRecord();

  const area = weatherArea(all);
  const weatherRow = useAreaWeather(area?.key ?? null);
  const weather = weatherBrief(weatherRow, area?.label ?? '', now);
  const nearest = all[0] ?? null;
  const sunset = outside ? null : sunsetBrief(nearest?.location ?? null, list.courts, now);
  const within = data ? formatDistance(Math.min(data.radiusM, Math.max(0, ...all.map((c) => c.distanceM)))) : '';
  const season = data && !outside ? seasonBrief(all, within) : null;
  const streak =
    record.mode === 'mine' && !record.error
      ? streakLine(
          record.checkins.filter((c) => c.status === 'verified').map((c) => c.checkedInAt),
          now,
        )
      : null;
  const briefRows: { label: string; testID?: string; body: ReactNode }[] = [];
  if (weather) {
    briefRows.push({
      label: 'Weather',
      testID: 'home-weather',
      body: (
        <>
          <ThemedText type="smallBold" style={styles.lead}>
            {weather.headline}
          </ThemedText>
          {weather.wind ? (
            <ThemedText type="small" testID="home-wind">
              {weather.wind}
            </ThemedText>
          ) : null}
          {weather.rain ? (
            <ThemedText type="small" themeColor="textSecondary">
              {weather.rain}
            </ThemedText>
          ) : null}
        </>
      ),
    });
  }
  if (sunset) {
    briefRows.push({
      label: 'Light',
      body: (
        <ThemedText type="small" testID="home-sunset">
          {sunset}
        </ThemedText>
      ),
    });
  }
  if (season) {
    briefRows.push({
      label: 'Season',
      body: (
        <ThemedText type="small" testID="home-season">
          {season}
        </ThemedText>
      ),
    });
  }
  if (streak) {
    briefRows.push({
      label: 'Streak',
      body: (
        <ThemedText type="small" testID="home-streak">
          {streak}
        </ThemedText>
      ),
    });
  }
  const briefs = briefRows.length > 0;
  const closer = outside ? null : closerCourtsLine(list.closer, located ? formatDistance : undefined);
  const credits = [...new Set(list.courts.filter((c) => c.sourceLicense === 'ODbL-1.0').map(sourceCredit))];

  return (
    <Screen title={todayTitle(now)} testID="home-screen">
      <View style={styles.checkin} testID="home-checkin">
        <PrimaryButton label="Check in" onPress={() => openCheckin(here?.id)} testID="home-open-checkin" />
        <ThemedText type="small" themeColor="textSecondary" testID="home-checkin-hint">
          {here ? `You're at ${here.name}` : "Check in when you're on court. No photo needed."}
        </ThemedText>
      </View>

      <Section title="Courts near you" seeAll="/" testID="home-courts">
        {!located && !location.loading ? (
          <View style={styles.primer} testID="home-location">
            <ThemedText type="small" themeColor="textSecondary">
              {location.permission === 'denied'
                ? 'Showing courts near Central Park. Location is off for Paume; turn it on in Settings to see the courts nearest you.'
                : 'Showing courts near Central Park. Paume can use your location, only while the app is open, to list the courts nearest you.'}
            </ThemedText>
            {location.permission === 'denied' ? null : (
              <TextButton label="Use my location" onPress={location.request} testID="home-use-location" />
            )}
          </View>
        ) : null}
        {outside ? (
          <View style={styles.outside} testID="home-outside-nyc">
            <ThemedText type="smallBold">Paume covers New York City for now</ThemedText>
            <ThemedText type="small" themeColor="textSecondary">
              You look to be outside the city, so these are courts in New York. Check-ins work once you are on a court
              there.
            </ThemedText>
          </View>
        ) : null}
        {data?.source === 'sample' ? (
          <ThemedText type="caption" themeColor="textSecondary" style={styles.note}>
            Example courts in this preview build, not the live catalog
          </ThemedText>
        ) : null}

        {!data ? (
          <ThemedText type="small" themeColor="textSecondary" testID="home-courts-loading">
            {error ? 'Could not load courts. Check your connection and try again.' : 'Finding courts near you'}
          </ThemedText>
        ) : list.courts.length === 0 ? (
          <ThemedText type="small" themeColor="textSecondary">
            No courts in the catalog near here yet.
          </ThemedText>
        ) : (
          <View style={styles.rows}>
            {list.courts.map((c) => {
              const extra = extras.get(c.id);
              const venue = venueOf(venues, c.id);
              return (
                <HomeCourtRow
                  key={c.id}
                  court={c}
                  name={venue?.name}
                  seasons={venueSeasonLine(venue)}
                  distance={located && !outside ? formatDistance(c.distanceM) : null}
                  rating={extra?.summary ? homeRatingLine(extra.summary, now) : null}
                  busy={busyNowLine(extra?.busyness, now)}
                  testID={`home-court-${c.id}`}
                />
              );
            })}
          </View>
        )}
        {closer ? (
          <ThemedText type="small" themeColor="textSecondary" style={styles.after} testID="home-closer">
            {closer}
          </ThemedText>
        ) : null}
        {credits.length ? (
          <ThemedText type="caption" themeColor="textSecondary" style={styles.after}>
            {credits.join('. ')}
          </ThemedText>
        ) : null}
      </Section>

      {briefs ? (
        <Section title="Before you play" testID="home-briefs">
          {/* Today's conditions as rows: what each line is about on the left, the line itself on the right. */}
          <Panel>
            {briefRows.map((row, i) => (
              <PanelRow
                key={row.label}
                first={i === 0}
                style={[styles.briefRow, i === 0 && styles.briefFirst]}
                testID={row.testID}>
                <ThemedText type="small" themeColor="textSecondary" style={styles.briefLabel}>
                  {row.label}
                </ThemedText>
                <View style={styles.briefBody}>{row.body}</View>
              </PanelRow>
            ))}
          </Panel>
        </Section>
      ) : null}

      <HomeActivity signedIn={signedIn} record={record} now={now} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  checkin: { marginTop: Spacing.four, gap: Spacing.two },
  primer: { gap: Spacing.one, marginBottom: Spacing.three },
  note: { marginBottom: Spacing.three },
  outside: { gap: Spacing.one, marginBottom: Spacing.three },
  rows: { gap: Spacing.four },
  after: { marginTop: Spacing.three },
  briefRow: { flexDirection: 'row', gap: Spacing.three },
  briefFirst: { paddingTop: 0 },
  briefLabel: { width: 64, paddingTop: 1 },
  briefBody: { flex: 1, minWidth: 0, gap: Spacing.half },
  lead: { fontSize: 15 },
});
