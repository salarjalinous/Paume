import { View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Section } from '@/components/ui/section';
import { Spacing } from '@/constants/theme';
import { courtFriendLine, friendsRankLine, moreFriendsLine, type CourtFriends } from '@/lib/social/friends';

/**
 * "Friends who played here" on the court page (docs/specs/social-safety.md, "Friends on
 * courts"). Up to 5 friends with the latest released day, then "and N more", and the
 * number of friends with the court in their top 10 once at least 3 do. Never a time, a
 * list or a position. Renders nothing when there is nothing to say.
 */
export function FriendsHere({ friends }: { friends: CourtFriends }) {
  const rank = friendsRankLine(friends.rankedTop10);
  if (!friends.played.length && !rank) return null;
  const more = moreFriendsLine(friends.more);
  return (
    <Section title="Friends who played here" gap={Spacing.two} testID="court-friends">
      {friends.played.map((f) => (
        <View key={f.username} testID={`court-friend-${f.username}`}>
          <ThemedText type="smallBold">{f.username}</ThemedText>
          <ThemedText type="caption" themeColor="textSecondary">
            {courtFriendLine(f)}
          </ThemedText>
        </View>
      ))}
      {more ? (
        <ThemedText type="caption" themeColor="textSecondary" testID="court-friends-more">
          {more}
        </ThemedText>
      ) : null}
      {rank ? (
        <ThemedText type="small" testID="court-friends-rank">
          {rank}
        </ThemedText>
      ) : null}
      <ThemedText type="caption" themeColor="textSecondary">
        Friends show here two days after they play, by day only.
      </ThemedText>
    </Section>
  );
}
