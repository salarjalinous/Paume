import { router } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';

import { NetDrawing } from '@/components/illustrations/drawings';
import { FriendPhotos } from '@/components/photos/friend-photos';
import { ThemedText } from '@/components/themed-text';
import { TextButton } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Icon } from '@/components/ui/icon';
import { Screen } from '@/components/ui/screen';
import { Section } from '@/components/ui/section';
import { LinkRow } from '@/components/ui/link-row';
import { Spacing } from '@/constants/theme';
import { useSession } from '@/lib/auth/session';
import { courtHref, friendInviteHref } from '@/lib/navigation';
import { groupConnections, openSafetySheet, useSocialData, useSocialGate, type SocialGate } from '@/lib/social/api';
import { useFriendsFeed } from '@/hooks/use-friends-feed';
import { useFriendPhotos } from '@/hooks/use-photos';
import type { FriendPhoto } from '@/lib/photos/types';
import { feedLine, type FeedDay } from '@/lib/social/friends';

/**
 * Social (docs/specs/social-safety.md): friends only. Approved followers see a
 * check-in after a delay, by court and day, never the time. Members clubs,
 * schools, muted courts, and hidden check-ins never appear (Rule 1). The feed
 * groups a friend's day ("ben played McCarren Park and Central Park, Dec 12"),
 * covers the last 30 days, and loads a page at a time. Every item and profile
 * can be reported or blocked. The 18+ check and the community terms come as one screen at
 * the first social action (invite, follow), not when the tab opens (friends/gate.tsx).
 */
export default function SocialScreen() {
  const session = useSession();
  const { gate } = useSocialGate();
  const ready = gate === 'ready';
  const { connections, reload } = useSocialData(ready);
  const feed = useFriendsFeed(ready);
  const photos = useFriendPhotos((feed.days ?? []).flatMap((d) => d.checkinIds));
  const groups = groupConnections(connections);
  const reloadAll = async () => {
    await Promise.all([reload(), feed.reload()]);
  };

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

  // Age and terms still to do: the tab shows what Friends is, and the first action opens the gate.
  const firstStep = gate === 'needs_age' || gate === 'needs_terms';
  if (gate && gate !== 'ready' && !firstStep) {
    return (
      <Screen title="Friends" testID="social-screen">
        <GateNotice gate={gate} />
      </Screen>
    );
  }
  const openGate = (next: 'invite' | 'find') => router.push({ pathname: '/friends/gate', params: { next } } as never);
  if (firstStep) {
    return (
      <Screen title="Friends" testID="social-screen">
        <ThemedText type="caption" themeColor="textSecondary" style={styles.rule} testID="social-first-step">
          Only people you approve see your check-ins, two days later, by court and day. Club and school courts, and
          courts you mute, never show. Friends is for people 18 and over.
        </ThemedText>
        <View style={styles.actions}>
          <ActionRow label="Invite a friend" testID="social-invite" onPress={() => openGate('invite')} />
          <ActionRow label="Find friends by username" testID="social-find" onPress={() => openGate('find')} />
        </View>
        <Section title="Where friends played" testID="social-feed-intro">
          <EmptyState
            testID="social-empty"
            art={<NetDrawing width={220} />}
            body="Invite the people you play with. When they check in, you see where, two days later."
            action={{ label: 'Invite a friend', testID: 'social-empty-invite', onPress: () => openGate('invite') }}
          />
        </Section>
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
        {feed.days === undefined ? (
          <ThemedText type="caption" themeColor="textSecondary">
            Opening
          </ThemedText>
        ) : feed.days.length === 0 ? (
          <EmptyState
            testID="social-empty"
            art={<NetDrawing width={220} />}
            body={
              groups.following.length
                ? 'Nothing from your friends in the last 30 days. Check-ins show up here two days after they happen.'
                : 'Invite the people you play with. When they check in, you see where, two days later.'
            }
            action={{
              label: groups.following.length ? 'Invite another friend' : 'Invite a friend',
              testID: 'social-empty-invite',
              onPress: () => router.push(friendInviteHref),
            }}
          />
        ) : (
          <View style={styles.feed}>
            {feed.days.map((day) => (
              <FeedItem
                key={`${day.username}|${day.playedOn}`}
                day={day}
                photos={day.checkinIds.flatMap((id) => photos.get(id) ?? [])}
                onBlocked={reloadAll}
                onMore={() =>
                  openSafetySheet(
                    // One check-in that day: report it. Several: report the person.
                    { username: day.username, checkinId: day.checkinIds.length === 1 ? day.checkinIds[0] : undefined },
                    reloadAll,
                  )
                }
              />
            ))}
            {feed.hasMore ? (
              <TextButton
                label={feed.loadingMore ? 'Loading' : 'Show earlier'}
                testID="social-feed-more"
                onPress={feed.loadMore}
              />
            ) : (
              <ThemedText type="caption" themeColor="textSecondary" testID="social-feed-end">
                That is the last 30 days.
              </ThemedText>
            )}
          </View>
        )}
      </Section>
    </Screen>
  );
}

function GateNotice({ gate }: { gate: Exclude<SocialGate, 'ready' | 'needs_age' | 'needs_terms'> }) {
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
          Social is for people 18 and over. Everything else in Paume is yours: check-ins, your record, streaks,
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
  return null;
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

function FeedItem({
  day,
  photos,
  onMore,
  onBlocked,
}: {
  day: FeedDay;
  photos: FriendPhoto[];
  onMore: () => void;
  onBlocked: () => void;
}) {
  const id = `feed-${day.username}-${day.playedOn}`;
  return (
    <View testID={id} style={{ gap: Spacing.two }}>
      <View style={styles.itemHead}>
        <ThemedText type="smallBold" style={{ flex: 1 }} testID={`${id}-line`}>
          {feedLine(day)}
        </ThemedText>
        <Pressable
          onPress={onMore}
          hitSlop={12}
          accessibilityRole="button"
          accessibilityLabel={`Report or block ${day.username}`}>
          <Icon name="ellipsis" size={16} />
        </Pressable>
      </View>
      <FriendPhotos day={day} photos={photos} onBlocked={onBlocked} />
      {day.places.map((p) => (
        <LinkRow key={p.courtId} href={courtHref(p.courtId)} title={p.name} testID={`${id}-court-${p.courtId}`} />
      ))}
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
  feed: { gap: Spacing.five },
  itemHead: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.three },
});
