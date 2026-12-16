import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { TextButton } from '@/components/ui/button';
import { LinkRow } from '@/components/ui/link-row';
import { Section } from '@/components/ui/section';
import { Spacing } from '@/constants/theme';
import { useHomeCourts } from '@/hooks/use-home';
import { useMapCenter } from '@/hooks/use-map-center';
import { courtListOpenLine, sourceCredit } from '@/lib/courts/describe';
import { markerSurface } from '@/lib/courts/geojson';
import { formatDistance } from '@/lib/geo/format';
import { courtFactsLine, playThisWeek } from '@/lib/home/courts';
import { courtHref, openOpenTodayList } from '@/lib/navigation';
import { collapseByVenue, EMPTY_VENUES, venueOf } from '@/lib/venues/venues';

/** How a check-in works, in one breath, for a player who has never made one. */
export const HOW_CHECKIN_WORKS =
  'On the court, open Paume and tap Check in. Paume uses your location, only while the check-in screen is open, to place you on that court. No photo needed. Each check-in stamps the court here.';

/**
 * Stadium's "Next up" for a player with no check-ins yet: the nearest venue they can play
 * this week (Home's order: open to anyone before members clubs, indoor and bubbles first
 * in winter) and how a check-in works, so the first step is plain. Reads location only if
 * it was already allowed (never prompts here) and sends the point rounded to 3 decimals,
 * like Home; without location it suggests a court near Central Park and says so.
 */
export function NextUp() {
  const now = useMemo(() => new Date(), []);
  const location = useMapCenter();
  const located = location.origin === 'device';
  const { data, error } = useHomeCourts(location.center, !location.loading);
  const venues = data?.venues ?? EMPTY_VENUES;
  const first = useMemo(
    () => (data ? (playThisWeek(collapseByVenue(data.courts, venues), now, 1).courts[0] ?? null) : null),
    [data, venues, now],
  );
  const nearMe = located && data?.scope === 'near';

  return (
    <Section title="Next up" testID="profile-next-up">
      {first ? (
        <LinkRow
          href={courtHref(first.id)}
          surface={markerSurface(first.surfaces)}
          title={venueOf(venues, first.id)?.name ?? first.name}
          subtitle={[nearMe ? formatDistance(first.distanceM) : 'Near Central Park', courtFactsLine(first)].join(', ')}
          detail={courtListOpenLine(first)}
          note={first.sourceLicense === 'ODbL-1.0' ? sourceCredit(first) : null}
          testID="profile-next-up-court"
        />
      ) : (
        <ThemedText type="small" themeColor="textSecondary" testID="profile-next-up-loading">
          {data
            ? 'No court near here is listed as open this week.'
            : error
              ? 'Could not load courts. Check your connection and try again.'
              : 'Finding a court you can play this week'}
        </ThemedText>
      )}
      {data && !first ? (
        <View style={styles.map}>
          <TextButton label="See courts on the map" onPress={openOpenTodayList} testID="profile-next-up-map" />
        </View>
      ) : null}
      <View style={styles.how}>
        <ThemedText type="smallBold">How check-in works</ThemedText>
        <ThemedText type="small" themeColor="textSecondary" testID="profile-next-up-how">
          {HOW_CHECKIN_WORKS}
        </ThemedText>
      </View>
    </Section>
  );
}

const styles = StyleSheet.create({
  map: { marginTop: Spacing.two, alignItems: 'flex-start' },
  how: { marginTop: Spacing.four, gap: Spacing.one },
});
