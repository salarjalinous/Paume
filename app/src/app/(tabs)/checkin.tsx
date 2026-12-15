import { StyleSheet, View } from 'react-native';

import { CourtWithPlayer } from '@/components/illustrations/drawings';
import { ThemedText } from '@/components/themed-text';
import { LinkRow } from '@/components/ui/link-row';
import { PrimaryButton, TextButton } from '@/components/ui/button';
import { Screen } from '@/components/ui/screen';
import { Section } from '@/components/ui/section';
import { Spacing } from '@/constants/theme';
import { useMapCenter } from '@/hooks/use-map-center';
import { useNearbyCourts } from '@/hooks/use-nearby-courts';
import { courtStatusLine } from '@/lib/courts/describe';
import { markerSurface } from '@/lib/courts/geojson';
import { courtsInRange } from '@/lib/courts/in-range';
import { formatDistance } from '@/lib/geo/format';
import { courtHref, openCheckin } from '@/lib/navigation';

/**
 * Check in tab: courts in range of the coarse fix, then the check-in button.
 * The list is a hint; the server decides which court you are on.
 */
export default function CheckinTab() {
  const location = useMapCenter();
  const { courts } = useNearbyCourts(location.center);
  const located = location.origin === 'device';
  const inRange = located ? courtsInRange(courts) : [];
  const nearest = courts.slice(0, 3);

  return (
    <Screen title="Check in" testID="checkin-tab">
      {!located ? (
        <View style={styles.block}>
          <View style={styles.art}>
            <CourtWithPlayer />
          </View>
          <ThemedText type="default">
            Check in when you are on court. Paume confirms you are there with your location, only while the app is open.
          </ThemedText>
          {location.permission === 'denied' ? (
            <ThemedText type="caption" themeColor="textSecondary">
              Location is off for Paume. Turn it on in Settings to check in. Explore still works without it.
            </ThemedText>
          ) : (
            <TextButton label="Use my location" onPress={location.request} testID="checkin-use-location" />
          )}
        </View>
      ) : inRange.length ? (
        <Section title="You're at" testID="checkin-in-range">
          <View style={styles.rows}>
            {inRange.map((c) => (
              <LinkRow
                key={c.id}
                href={courtHref(c.id)}
                surface={markerSurface(c.surfaces)}
                title={c.name}
                subtitle={courtStatusLine(c)}
              />
            ))}
          </View>
        </Section>
      ) : (
        <View style={styles.block} testID="checkin-out-of-range">
          <ThemedText type="default">No court right here. The nearest:</ThemedText>
          <View style={styles.rows}>
            {nearest.map((c) => (
              <LinkRow
                key={c.id}
                href={courtHref(c.id)}
                surface={markerSurface(c.surfaces)}
                title={c.name}
                subtitle={formatDistance(c.distanceM)}
              />
            ))}
          </View>
        </View>
      )}

      <View style={styles.cta}>
        <PrimaryButton label="I played here" onPress={() => openCheckin(inRange[0]?.id)} testID="open-checkin" />
        <ThemedText type="caption" themeColor="textSecondary">
          No photo needed. One check-in per court per day.
        </ThemedText>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  block: { marginTop: Spacing.five, gap: Spacing.three },
  art: { marginBottom: Spacing.two },
  rows: { gap: Spacing.three },
  cta: { marginTop: Spacing.five, gap: Spacing.two },
});
