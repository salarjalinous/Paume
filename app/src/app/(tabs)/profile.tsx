import { router } from 'expo-router';
import { useMemo } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { TextButton } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { LinkRow } from '@/components/ui/link-row';
import { Screen } from '@/components/ui/screen';
import { Section } from '@/components/ui/section';
import { Spacing, SurfaceColors } from '@/constants/theme';
import { useProfile } from '@/lib/auth/profile';
import { stadiumLine, surfacesLine } from '@/lib/checkin/describe';
import { buildStadium, useMyRecord } from '@/lib/checkin/mine';
import { markerSurface } from '@/lib/courts/geojson';
import { memberSinceLabel } from '@/lib/dates';
import { checkinsHref, courtHref } from '@/lib/navigation';
import { streakWeeks } from '@/lib/streak/weekly';

/**
 * Profile: header, Stadium (courts, boroughs, surfaces played), your courts by
 * how often you play them, and a link to every check-in. Only you see this page.
 */
export default function ProfileScreen() {
  const now = useMemo(() => new Date(), []);
  const record = useMyRecord();
  const { profile } = useProfile();
  const signedIn = !!profile;
  const checkins = record.mode === 'mine' ? record.checkins : [];
  const verified = checkins.filter((c) => c.status === 'verified');
  const stadium = buildStadium(checkins);
  const weeks = streakWeeks(
    verified.map((c) => c.checkedInAt),
    now,
  );
  const points = record.mode === 'mine' ? record.points : 0;

  return (
    <Screen
      testID="profile-screen"
      right={
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Account and settings"
          hitSlop={12}
          style={styles.gear}
          testID="profile-settings"
          onPress={() => router.push(signedIn ? '/account' : { pathname: '/sign-in', params: { next: 'profile' } })}>
          <Icon name="gearshape" size={20} />
        </Pressable>
      }>
      {profile ? (
        <View testID="profile-header">
          <ThemedText type="title" accessibilityRole="header" style={styles.name}>
            {profile.username ?? 'Choose a username'}
          </ThemedText>
          <ThemedText type="small" themeColor="textSecondary">
            lusi hic since {memberSinceLabel(profile.memberSince)}
          </ThemedText>
        </View>
      ) : (
        <View testID="profile-signed-out">
          <ThemedText type="title" accessibilityRole="header" style={styles.name}>
            Your record
          </ThemedText>
          <ThemedText type="default">Sign in to keep every court you play, your streak, and your points.</ThemedText>
          <TextButton
            label="Sign in"
            testID="profile-sign-in"
            onPress={() => router.push({ pathname: '/sign-in', params: { next: 'profile' } })}
          />
        </View>
      )}

      {signedIn ? (
        <ThemedText type="caption" themeColor="textSecondary" style={styles.stats} testID="profile-stats">
          {weeks}-week streak · {verified.length} {verified.length === 1 ? 'check-in' : 'check-ins'} ·{' '}
          {points.toLocaleString('en-US')} points
        </ThemedText>
      ) : null}
      {record.mode === 'mine' && record.error ? (
        <ThemedText type="caption" themeColor="textSecondary">
          Could not load your record: {record.error}
        </ThemedText>
      ) : null}
      {record.mode === 'mine' && !checkins.length && !record.error ? (
        <ThemedText type="default" style={styles.stats} testID="profile-empty">
          No check-ins yet. Your first one starts your Stadium, your streak, and your list of courts.
        </ThemedText>
      ) : null}

      {stadium.courts ? (
        <Section title="Stadium" testID="profile-stadium">
          <ThemedText type="default">{stadiumLine(stadium)}</ThemedText>
          <ThemedText type="default" themeColor="textSecondary" style={{ marginTop: Spacing.one }}>
            {surfacesLine(stadium.surfaces)}
          </ThemedText>
        </Section>
      ) : null}

      {stadium.favorites.length ? (
        <Section
          title="Your courts"
          seeAll={checkinsHref}
          note="Only you see where you play. Friends see a court only after a delay, and never one you mute."
          testID="profile-courts">
          <View style={styles.rows}>
            {stadium.favorites.slice(0, 5).map((f) => (
              <LinkRow
                key={f.courtId}
                href={courtHref(f.courtId)}
                marker={SurfaceColors[markerSurface(f.surfaces)]}
                title={f.courtName}
                subtitle={`${f.times} ${f.times === 1 ? 'time' : 'times'}`}
              />
            ))}
          </View>
        </Section>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  gear: { padding: Spacing.one },
  name: { fontSize: 32, lineHeight: 38 },
  stats: { marginTop: Spacing.two },
  rows: { gap: Spacing.three },
});
