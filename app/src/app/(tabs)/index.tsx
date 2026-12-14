import { router } from 'expo-router';
import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';

import { WeekMarks } from '@/components/home/week-marks';
import { ThemedText } from '@/components/themed-text';
import { TextButton } from '@/components/ui/button';
import { LinkRow } from '@/components/ui/link-row';
import { Screen } from '@/components/ui/screen';
import { Section } from '@/components/ui/section';
import { Spacing, SurfaceColors } from '@/constants/theme';
import { useMapCenter } from '@/hooks/use-map-center';
import { useNearbyCourts } from '@/hooks/use-nearby-courts';
import { checkinSubtitle } from '@/lib/checkin/describe';
import { useMyRecord } from '@/lib/checkin/mine';
import { courtStatusLine } from '@/lib/courts/describe';
import { markerSurface } from '@/lib/courts/geojson';
import { todayTitle } from '@/lib/dates';
import { readSocialTabVisible } from '@/lib/flags/social';
import { formatDistance } from '@/lib/geo/format';
import { courtHref } from '@/lib/navigation';
import { useSocialData, useSocialGate } from '@/lib/social/api';
import { activityDay, visibleActivity } from '@/lib/social/activity';
import { streakLine, weekMarks } from '@/lib/streak/weekly';

/**
 * Home: streak, courts near you, friends' recent courts, and your recent
 * check-ins. Location is never requested here unless the player taps
 * "Use my location".
 */
export default function HomeScreen() {
  const now = useMemo(() => new Date(), []);
  const location = useMapCenter({ ask: false });
  const { courts } = useNearbyCourts(location.center);
  const located = location.origin === 'device';
  const record = useMyRecord();
  const checkins = record.mode === 'mine' ? record.checkins : [];
  const dates = checkins.filter((c) => c.status === 'verified').map((c) => c.checkedInAt);
  const { gate } = useSocialGate();
  const social = useSocialData(gate === 'ready');
  const friends = useMemo(() => visibleActivity(social.activity ?? [], now).slice(0, 3), [now, social.activity]);
  const socialVisible = readSocialTabVisible();
  const near = courts.slice(0, 3);

  return (
    <Screen title={todayTitle(now)} testID="home-screen">
      {record.mode === 'mine' ? (
        <Section title="Streak" testID="home-streak">
          <ThemedText type="default" style={styles.streakLine}>
            {streakLine(dates, now)}
          </ThemedText>
          <WeekMarks marks={weekMarks(dates, now)} />
        </Section>
      ) : null}

      <Section title="Near you" seeAll="/explore" testID="home-near">
        {!located ? (
          <View style={styles.locate}>
            <ThemedText type="caption" themeColor="textSecondary">
              {location.permission === 'denied'
                ? 'Location is off, so these are in Manhattan. You can turn it on in Settings.'
                : 'Showing Manhattan. Share your location to see the closest courts.'}
            </ThemedText>
            {location.permission !== 'denied' ? (
              <TextButton label="Use my location" onPress={location.request} testID="home-use-location" />
            ) : null}
          </View>
        ) : null}
        <View style={styles.rows}>
          {near.map((c) => (
            <LinkRow
              key={c.id}
              href={courtHref(c.id)}
              marker={SurfaceColors[markerSurface(c.surfaces)]}
              title={c.name}
              subtitle={[courtStatusLine(c), located ? formatDistance(c.distanceM) : null].filter(Boolean).join(' · ')}
            />
          ))}
        </View>
      </Section>

      {socialVisible && friends.length ? (
        <Section title="Friends played" seeAll="/social" testID="home-friends">
          <View style={styles.rows}>
            {friends.map((a) => (
              <LinkRow
                key={a.id}
                href={courtHref(a.courtId!)}
                marker={SurfaceColors[markerSurface(a.surfaces)]}
                title={a.courtName ?? ''}
                subtitle={`${a.username} · ${activityDay(a.happenedAt, now)}`}
              />
            ))}
          </View>
        </Section>
      ) : null}

      <Section
        title="Your recent check-ins"
        seeAll={checkins.length ? '/checkins' : undefined}
        testID="home-recent">
        {record.mode === 'signed-out' ? (
          <View style={styles.locate} testID="home-recent-signed-out">
            <ThemedText type="default">Sign in and every court you play collects here, stamped with the day.</ThemedText>
            <TextButton
              label="Sign in"
              onPress={() => router.push({ pathname: '/sign-in', params: { next: 'profile' } })}
            />
          </View>
        ) : record.mode === 'mine' && !checkins.length ? (
          <View style={styles.locate} testID="home-recent-empty">
            <ThemedText type="default">Your check-ins will collect here, each one stamped with the day and court.</ThemedText>
            <TextButton label="Find a court" onPress={() => router.navigate('/explore')} />
          </View>
        ) : (
          <View style={styles.rows}>
            {checkins.slice(0, 3).map((c) => (
              <LinkRow
                key={c.id}
                href={c.courtId ? courtHref(c.courtId) : undefined}
                marker={SurfaceColors[markerSurface(c.surfaces)]}
                title={c.courtName}
                subtitle={checkinSubtitle(c)}
              />
            ))}
          </View>
        )}
      </Section>
    </Screen>
  );
}

const styles = StyleSheet.create({
  streakLine: { marginBottom: Spacing.three },
  locate: { marginBottom: Spacing.two, gap: Spacing.two },
  rows: { gap: Spacing.three },
});
