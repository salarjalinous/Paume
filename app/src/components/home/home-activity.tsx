import { Link, router } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { LusiHicStamp } from '@/components/checkin/stamp';
import { Sketch } from '@/components/illustrations/sketch';
import { ThemedText } from '@/components/themed-text';
import { TextButton } from '@/components/ui/button';
import { Section } from '@/components/ui/section';
import { Spacing } from '@/constants/theme';
import { useFriendsPreview } from '@/hooks/use-home';
import { useProfile } from '@/lib/auth/profile';
import { formatStampDate } from '@/lib/checkin/stamp';
import type { MyRecord } from '@/lib/checkin/mine';
import { onSocialFlagChange, readSocialTabVisible } from '@/lib/flags/social';
import { checkinsHref, courtHref } from '@/lib/navigation';
import { activityDay, activityLine, visibleActivity } from '@/lib/social/activity';
import { useSocialGate } from '@/lib/social/api';

/** Friends' check-ins Home shows; the Friends tab has the rest. */
export const HOME_FRIENDS_SHOWN = 3;

/**
 * Activity on Home. Signed in: the latest friends' check-ins exactly as the Friends tab
 * gets them (two days later, court and day only, Rule 1), but only when the Friends tab
 * is switched on and the player passed its age and terms gate; then the player's own last
 * stamp. Signed out: an invitation to keep a record.
 */
export function HomeActivity({
  signedIn,
  record,
  now,
}: {
  signedIn: boolean | undefined;
  record: MyRecord;
  now: Date;
}) {
  const { profile } = useProfile();
  const { gate } = useSocialGate();
  const [socialVisible, setSocialVisible] = useState(readSocialTabVisible);
  useEffect(() => onSocialFlagChange(setSocialVisible), []);
  const friendsOn = signedIn === true && socialVisible && gate === 'ready';
  const items = useFriendsPreview(friendsOn);
  const feed = useMemo(() => visibleActivity(items ?? [], now).slice(0, HOME_FRIENDS_SHOWN), [items, now]);

  if (signedIn === undefined) return null;

  if (!signedIn) {
    return (
      <Section title="Activity" testID="home-activity-signed-out">
        <View style={styles.art}>
          <Sketch name="tennis-bag" size="small" testID="home-activity-bag" />
        </View>
        <ThemedText type="default" themeColor="textSecondary" style={styles.body}>
          Sign in to keep a record of where you play: a stamp for every check-in, your weekly streak, and the courts
          your friends played, two days later.
        </ThemedText>
        <TextButton
          label="Sign in"
          testID="home-sign-in"
          onPress={() => router.push({ pathname: '/sign-in', params: { next: 'home' } })}
        />
      </Section>
    );
  }

  const last = record.mode === 'mine' ? record.checkins[0] : undefined;

  return (
    <Section title="Activity" testID="home-activity">
      {friendsOn ? (
        <View style={styles.block} testID="home-friends">
          {items === undefined ? (
            <ThemedText type="caption" themeColor="textSecondary">
              Opening
            </ThemedText>
          ) : feed.length === 0 ? (
            <ThemedText type="small" themeColor="textSecondary" testID="home-friends-empty">
              Nothing from friends yet. Their check-ins show up here two days after they play.
            </ThemedText>
          ) : (
            feed.map((item) => {
              const day = activityDay(item.happenedAt, now);
              const line = `${activityLine(item)}, ${day}`;
              return (
                <Link key={item.id} href={courtHref(item.courtId!)} asChild>
                  <Pressable
                    accessibilityRole="link"
                    accessibilityLabel={`${item.username} ${line}. Opens the court page`}
                    style={styles.friendRow}
                    testID={`home-friend-${item.id}`}>
                    <ThemedText type="smallBold">{item.username}</ThemedText>
                    <ThemedText type="small" themeColor="textSecondary">
                      {line}
                    </ThemedText>
                  </Pressable>
                </Link>
              );
            })
          )}
          <TextButton label="See friends" testID="home-see-friends" onPress={() => router.navigate('/social')} />
        </View>
      ) : null}

      {record.mode === 'mine' ? (
        last ? (
          <Link href={checkinsHref} asChild>
            <Pressable
              accessibilityRole="link"
              accessibilityLabel={`Your last check-in: ${profile?.username ? `${profile.username} ` : ''}lusi hic, ${formatStampDate(last.playedOn)}, ${last.courtName}${last.status === 'pending' ? ', waiting to confirm' : ''}. Opens your check-ins`}
              style={styles.stamp}
              testID="home-last-checkin">
              <ThemedText type="smallBold">Your last check-in</ThemedText>
              <View style={styles.stampArt}>
                <LusiHicStamp
                  username={profile?.username ?? null}
                  isoDate={last.playedOn}
                  court={last.courtName}
                  pencil={last.status === 'pending'}
                  animate={false}
                />
              </View>
            </Pressable>
          </Link>
        ) : record.error ? null : (
          <View style={styles.firstCheckin}>
            <Sketch name="ball-can" size="small" testID="home-no-checkins-can" />
            <ThemedText type="small" themeColor="textSecondary" testID="home-no-checkins">
              No check-ins yet. Your first one starts your record and your streak.
            </ThemedText>
          </View>
        )
      ) : null}
    </Section>
  );
}

const styles = StyleSheet.create({
  body: { maxWidth: 360 },
  art: { marginBottom: Spacing.three },
  firstCheckin: { gap: Spacing.three },
  block: { gap: Spacing.three, marginBottom: Spacing.four },
  friendRow: { minHeight: 44, justifyContent: 'center' },
  stamp: { gap: Spacing.three },
  stampArt: { paddingVertical: Spacing.two },
});
