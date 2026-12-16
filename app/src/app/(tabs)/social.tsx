import { router } from 'expo-router';
import { useMemo } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { NetDrawing } from '@/components/illustrations/drawings';
import { ThemedText } from '@/components/themed-text';
import { TextButton } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Icon } from '@/components/ui/icon';
import { Screen } from '@/components/ui/screen';
import { Section } from '@/components/ui/section';
import { LinkRow } from '@/components/ui/link-row';
import { Spacing } from '@/constants/theme';
import { markerSurface } from '@/lib/courts/geojson';
import { useSession } from '@/lib/auth/session';
import { courtHref, friendInviteHref } from '@/lib/navigation';
import { groupConnections, openSafetySheet, useSocialData, useSocialGate, type SocialGate } from '@/lib/social/api';
import { activityDay, activityLine, visibleActivity, type ActivityItem } from '@/lib/social/activity';

/**
 * Social (docs/specs/social-safety.md): friends only. Approved followers see a
 * check-in after a delay, by court and day, never the time. Members clubs,
 * schools, muted courts, and hidden check-ins never appear (Rule 1). Every item
 * and profile can be reported or blocked.
 */
export default function SocialScreen() {
  const now = useMemo(() => new Date(), []);
  const session = useSession();
  const { gate } = useSocialGate();
  const ready = gate === 'ready';
  const { activity, connections, reload } = useSocialData(ready);
  const groups = groupConnections(connections);
  const feed = useMemo(() => visibleActivity(activity ?? [], now), [activity, now]);

  if (session === null) {
    return (
      <Screen title="Friends" testID="social-screen">
        <View style={styles.signedOut}>
          <EmptyState
            testID="social-signed-out"
            art={<NetDrawing />}
            title="See where friends play"
            body="Only people you approve see your check-ins, two days later, by court and day. Never the time."
            action={{
              label: 'Sign in',
              testID: 'social-sign-in',
              onPress: () => router.push({ pathname: '/sign-in', params: { next: 'social' } }),
            }}
          />
        </View>
      </Screen>
    );
  }

  if (gate && gate !== 'ready') {
    return (
      <Screen title="Friends" testID="social-screen">
        <GateNotice gate={gate} />
      </Screen>
    );
  }

  return (
    <Screen title="Friends" testID="social-screen">
      <ThemedText type="caption" themeColor="textSecondary" style={styles.rule}>
        Only people you approve see your check-ins, two days later, by court and day. Club and school courts, and courts
        you mute from your check-ins list in Stadium, never show.
      </ThemedText>

      <View style={styles.actions}>
        <ActionRow label="Invite a friend" testID="social-invite" onPress={() => router.push(friendInviteHref)} />
        <ActionRow label="Find friends by username" testID="social-find" onPress={() => router.push('/friends/find')} />
        <ActionRow
          label="Follow requests and friends"
          detail={groups.requests.length ? `${groups.requests.length} waiting` : undefined}
          testID="social-connections"
          onPress={() => router.push('/friends')}
        />
      </View>

      <Section title="Where friends played" testID="social-feed">
        {activity === undefined ? (
          <ThemedText type="caption" themeColor="textSecondary">
            Opening
          </ThemedText>
        ) : feed.length === 0 ? (
          <EmptyState
            testID="social-empty"
            art={<NetDrawing width={220} />}
            body={
              groups.following.length
                ? 'Nothing from your friends yet. Check-ins show up here two days after they happen.'
                : 'Invite a friend, or find one by username, to see where they play.'
            }
          />
        ) : (
          <View style={styles.feed}>
            {feed.map((item) => (
              <FeedItem
                key={item.id}
                item={item}
                now={now}
                onMore={() => openSafetySheet({ username: item.username, checkinId: item.id }, reload)}
              />
            ))}
          </View>
        )}
      </Section>
    </Screen>
  );
}

function GateNotice({ gate }: { gate: Exclude<SocialGate, 'ready'> }) {
  if (gate === 'suspended') {
    return (
      <View style={styles.signedOut} testID="social-suspended">
        <ThemedText type="default">
          Social is paused on your account after a report. Check-ins, your record, and your points still work. To ask
          for a review, email hello@playpaume.com.
        </ThemedText>
      </View>
    );
  }
  if (gate === 'under_18') {
    return (
      <View style={styles.signedOut} testID="social-under-18">
        <ThemedText type="default">
          Social is for people 18 and over for now. Everything else in Paume is yours: check-ins, your record, streaks,
          and Stadium.
        </ThemedText>
      </View>
    );
  }
  if (gate === 'needs_username') {
    return (
      <View style={styles.signedOut} testID="social-needs-username">
        <View style={styles.gateNet}>
          <NetDrawing testID="social-needs-username-net" />
        </View>
        <ThemedText type="default">Choose a username first. It is the only name friends see.</ThemedText>
        <TextButton label="Choose a username" onPress={() => router.push('/choose-username')} />
      </View>
    );
  }
  if (gate === 'needs_age') {
    return (
      <View style={styles.signedOut} testID="social-needs-age">
        <View style={styles.gateNet}>
          <NetDrawing testID="social-needs-age-net" />
        </View>
        <ThemedText type="default">Social is for people 18 and over. Confirm your age to continue.</ThemedText>
        <TextButton label="Confirm age" testID="social-confirm-age" onPress={() => router.push('/friends/age')} />
      </View>
    );
  }
  return (
    <View style={styles.signedOut} testID="social-needs-terms">
      <View style={styles.gateNet}>
        <NetDrawing testID="social-needs-terms-net" />
      </View>
      <ThemedText type="default">Before you follow anyone, read and accept the community terms.</ThemedText>
      <TextButton label="Read the terms" testID="social-read-terms" onPress={() => router.push('/friends/terms')} />
    </View>
  );
}

function ActionRow({
  label,
  detail,
  onPress,
  testID,
}: {
  label: string;
  detail?: string;
  onPress: () => void;
  testID?: string;
}) {
  return (
    <Pressable style={styles.actionRow} accessibilityRole="button" onPress={onPress} testID={testID}>
      <ThemedText type="default">{label}</ThemedText>
      <View style={styles.actionRight}>
        {detail ? (
          <ThemedText type="caption" themeColor="textSecondary">
            {detail}
          </ThemedText>
        ) : null}
        <Icon name="chevron.right" size={13} />
      </View>
    </Pressable>
  );
}

function FeedItem({ item, now, onMore }: { item: ActivityItem; now: Date; onMore: () => void }) {
  return (
    <View testID={`feed-${item.id}`} style={{ gap: Spacing.three }}>
      <View style={styles.itemHead}>
        <View style={{ flex: 1 }}>
          <ThemedText type="smallBold">{item.username}</ThemedText>
          <ThemedText type="caption" themeColor="textSecondary">
            {activityLine(item)}, {activityDay(item.happenedAt, now)}
          </ThemedText>
        </View>
        <Pressable
          onPress={onMore}
          hitSlop={12}
          accessibilityRole="button"
          accessibilityLabel={`Report or block ${item.username}`}>
          <Icon name="ellipsis" size={16} />
        </Pressable>
      </View>
      {item.courtId && item.courtName ? (
        <LinkRow
          href={courtHref(item.courtId)}
          surface={markerSurface(item.surfaces)}
          title={item.courtName}
          subtitle={item.borough}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  rule: { marginTop: Spacing.two },
  signedOut: { marginTop: Spacing.five, gap: Spacing.two },
  gateNet: { marginBottom: Spacing.four },
  actions: { marginTop: Spacing.four },
  actionRow: { minHeight: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  actionRight: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  feed: { gap: 36 },
  itemHead: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.three },
});
