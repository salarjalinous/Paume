import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Alert, Pressable, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { TextButton } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { Screen } from '@/components/ui/screen';
import { Section } from '@/components/ui/section';
import { Spacing } from '@/constants/theme';
import { friendInviteHref } from '@/lib/navigation';
import { approveAndFollowBack } from '@/lib/share/invites';
import {
  endFollow,
  groupConnections,
  loadConnections,
  openSafetySheet,
  respondFollow,
  unblockUser,
  type Connection,
} from '@/lib/social/api';
import { loadRequestContext, requestContextLine, type RequestContext } from '@/lib/social/requests';

/**
 * Follow requests, who you follow, who follows you, and who you blocked. Each request says
 * who is asking in counts only: friends in common, the month they joined, and their check-ins.
 */
export default function ConnectionsScreen() {
  const [rows, setRows] = useState<Connection[] | undefined>(undefined);
  const [context, setContext] = useState<Record<string, RequestContext>>({});
  const reload = useCallback(() => {
    loadConnections().then(setRows, () => setRows([]));
    // Without it a request shows the name alone.
    loadRequestContext().then(setContext, () => undefined);
  }, []);
  useFocusEffect(reload);

  async function run(step: () => Promise<void>) {
    try {
      await step();
    } catch (e) {
      Alert.alert('That did not go through', e instanceof Error ? e.message : undefined);
    }
    reload();
  }

  if (!rows) {
    return (
      <Screen underHeader testID="connections-screen">
        <ThemedText type="caption" themeColor="textSecondary">
          Opening
        </ThemedText>
      </Screen>
    );
  }
  const g = groupConnections(rows);
  const confirmEnd = (username: string, title: string) =>
    Alert.alert(title, undefined, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Remove', style: 'destructive', onPress: () => run(() => endFollow(username)) },
    ]);

  return (
    <Screen underHeader testID="connections-screen">
      <Section rule={false} title="Requests" testID="connections-requests">
        {g.requests.length ? (
          g.requests.map((u) =>
            g.invited.includes(u) ? (
              // They opened your invite link and agreed you can follow back: one tap does both.
              <Row
                key={u}
                username={u}
                detail={context[u] ? `Opened your invite link · ${requestContextLine(context[u])}` : 'Opened your invite link'}
                onMore={() => openSafetySheet({ username: u }, reload)}>
                <TextButton
                  label="Approve and follow back"
                  testID={`approve-back-${u}`}
                  onPress={() => run(() => approveAndFollowBack(u))}
                />
                <TextButton label="Decline" onPress={() => run(() => respondFollow(u, false))} />
              </Row>
            ) : (
              <Row
                key={u}
                username={u}
                detail={context[u] ? requestContextLine(context[u]) : undefined}
                onMore={() => openSafetySheet({ username: u }, reload)}>
                <TextButton label="Approve" testID={`approve-${u}`} onPress={() => run(() => respondFollow(u, true))} />
                <TextButton label="Decline" onPress={() => run(() => respondFollow(u, false))} />
              </Row>
            ),
          )
        ) : (
          <ThemedText type="default">No one is waiting.</ThemedText>
        )}
        <ThemedText type="caption" themeColor="textSecondary" style={styles.note}>
          Approving lets them see your check-ins two days later, by court and day. You can remove anyone at any time.
        </ThemedText>
        <TextButton label="Invite a friend" testID="connections-invite" onPress={() => router.push(friendInviteHref)} />
      </Section>

      <Section title="Following" testID="connections-following">
        {g.following.length || g.requested.length ? (
          <>
            {g.following.map((u) => (
              <Row key={u} username={u} onMore={() => openSafetySheet({ username: u }, reload)}>
                <TextButton label="Unfollow" onPress={() => confirmEnd(u, `Stop following ${u}?`)} />
              </Row>
            ))}
            {g.requested.map((u) => (
              <Row key={u} username={u} detail="Requested" onMore={() => openSafetySheet({ username: u }, reload)}>
                <TextButton label="Cancel" onPress={() => run(() => endFollow(u))} />
              </Row>
            ))}
          </>
        ) : (
          <ThemedText type="default">You are not following anyone yet.</ThemedText>
        )}
      </Section>

      <Section title="Followers" testID="connections-followers">
        {g.followers.length ? (
          g.followers.map((u) => (
            <Row key={u} username={u} onMore={() => openSafetySheet({ username: u }, reload)}>
              <TextButton label="Remove" onPress={() => confirmEnd(u, `Remove ${u} as a follower?`)} />
            </Row>
          ))
        ) : (
          <ThemedText type="default">No followers yet.</ThemedText>
        )}
      </Section>

      {g.blocked.length ? (
        <Section title="Blocked" testID="connections-blocked">
          {g.blocked.map((u) => (
            <Row key={u} username={u}>
              <TextButton label="Unblock" onPress={() => run(() => unblockUser(u))} />
            </Row>
          ))}
        </Section>
      ) : null}
    </Screen>
  );
}

function Row({
  username,
  detail,
  onMore,
  children,
}: {
  username: string;
  detail?: string;
  onMore?: () => void;
  children: React.ReactNode;
}) {
  return (
    <View style={styles.row} testID={`connection-${username}`}>
      <View style={{ flex: 1 }}>
        <ThemedText type="smallBold">{username}</ThemedText>
        {detail ? (
          <ThemedText type="caption" themeColor="textSecondary">
            {detail}
          </ThemedText>
        ) : null}
      </View>
      <View style={styles.buttons}>{children}</View>
      {onMore ? (
        <Pressable
          onPress={onMore}
          hitSlop={12}
          accessibilityRole="button"
          accessibilityLabel={`Report or block ${username}`}
          style={styles.more}>
          <Icon name="ellipsis" size={16} />
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', minHeight: 48, gap: Spacing.two },
  buttons: { flexDirection: 'row', gap: Spacing.three },
  more: { paddingLeft: Spacing.two },
  note: { marginTop: Spacing.two },
});
