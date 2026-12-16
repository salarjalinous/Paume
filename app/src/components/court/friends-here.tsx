import { View } from "react-native";

import { ThemedText } from "@/components/themed-text";
import { Section } from "@/components/ui/section";
import { Spacing } from "@/constants/theme";
import {
  courtFriendLine,
  moreFriendsLine,
  type CourtFriends,
} from "@/lib/social/friends";

/**
 * "Friends who played here" on the court page (docs/specs/social-safety.md, "Friends on
 * courts"). Up to 5 friends with the latest released day, then "and N more". Never a
 * time. Rankings stay private. Renders nothing when there is nothing to say.
 */
export function FriendsHere({ friends }: { friends: CourtFriends }) {
  if (!friends.played.length) return null;
  const more = moreFriendsLine(friends.more);
  return (
    <Section
      title="Friends who played here"
      gap={Spacing.two}
      testID="court-friends"
    >
      {friends.played.map((f) => (
        <View key={f.username} testID={`court-friend-${f.username}`}>
          <ThemedText type="smallBold">{f.username}</ThemedText>
          <ThemedText type="caption" themeColor="textSecondary">
            {courtFriendLine(f)}
          </ThemedText>
        </View>
      ))}
      {more ? (
        <ThemedText
          type="caption"
          themeColor="textSecondary"
          testID="court-friends-more"
        >
          {more}
        </ThemedText>
      ) : null}
      <ThemedText type="caption" themeColor="textSecondary">
        Friends show here two days after they play, by day only.
      </ThemedText>
    </Section>
  );
}
