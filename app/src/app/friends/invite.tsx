import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Alert, Share, StyleSheet, View } from 'react-native';

import { NotificationPrimer } from '@/components/notifications/notification-primer';
import { ThemedText } from '@/components/themed-text';
import { PrimaryButton, TextButton } from '@/components/ui/button';
import { Screen } from '@/components/ui/screen';
import { Spacing } from '@/constants/theme';
import { track } from '@/lib/analytics';
import { useProfile } from '@/lib/auth/profile';
import { inviteShareMessage, loadMyInviteLink, rotateInviteLink } from '@/lib/share/invites';
import { useSocialGate } from '@/lib/social/api';

/**
 * Your friend invite (docs/specs/social-safety.md, "Invite links"): one link, shared from
 * the share sheet or shown as a QR code in person. Whoever opens it asks to follow you;
 * you still approve. A new link stops the old one and its QR code at once.
 */
export default function FriendInviteScreen() {
  const { gate } = useSocialGate();
  const { profile } = useProfile();
  const [link, setLink] = useState<string | null | undefined>(undefined);
  const [shared, setShared] = useState(false);
  const ready = gate === 'ready';

  useEffect(() => {
    if (!ready) return;
    let alive = true;
    loadMyInviteLink().then(
      (l) => alive && setLink(l),
      () => alive && setLink(null),
    );
    return () => {
      alive = false;
    };
  }, [ready]);

  if (gate !== undefined && !ready) {
    const oneStep = gate === 'needs_age' || gate === 'needs_terms';
    return (
      <Screen underHeader testID="friend-invite-screen">
        <View style={styles.block} testID="friend-invite-gate">
          <ThemedText type="default">
            {oneStep
              ? 'Friends is for people 18 and over who agree to the community terms. One step and your link is ready.'
              : 'Set up Friends first: a username, your age, and the community terms.'}
          </ThemedText>
          {oneStep ? (
            <TextButton
              label="Continue"
              testID="friend-invite-gate-continue"
              onPress={() => router.replace({ pathname: '/friends/gate', params: { next: 'invite' } } as never)}
            />
          ) : (
            <TextButton label="Open Friends" onPress={() => router.replace('/social')} />
          )}
        </View>
      </Screen>
    );
  }

  function share() {
    if (!link) return;
    Share.share({ message: inviteShareMessage(profile?.username ?? null, link) }).then(
      (r) => {
        track('invite_shared', { method: 'link', completed: r.action === Share.sharedAction });
        setShared(true);
      },
      () => undefined,
    );
  }

  function rotate() {
    Alert.alert('Make a new link?', 'Your current link and QR code stop working. People who already asked stay in your requests.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'New link',
        style: 'destructive',
        onPress: () =>
          rotateInviteLink().then(setLink, (e) =>
            Alert.alert('That did not go through', e instanceof Error ? e.message : undefined),
          ),
      },
    ]);
  }

  return (
    <Screen underHeader testID="friend-invite-screen">
      <ThemedText type="default">
        Send your link or show your code. Whoever opens it asks to follow you, and you approve each request. Friends see
        your check-ins two days later, by court and day.
      </ThemedText>
      {link === undefined ? (
        <ThemedText type="caption" themeColor="textSecondary" style={styles.block}>
          Opening
        </ThemedText>
      ) : link === null ? (
        <ThemedText type="default" style={styles.block} testID="friend-invite-error">
          Your link did not load. Check your connection and try again.
        </ThemedText>
      ) : (
        <View style={styles.block}>
          <ThemedText type="smallBold" selectable testID="friend-invite-link">
            {link}
          </ThemedText>
          <View style={styles.actions}>
            <PrimaryButton label="Share link" testID="friend-invite-share" onPress={share} />
            <TextButton label="Show QR code" testID="friend-invite-qr" onPress={() => router.push('/friends/qr')} />
            <TextButton label="Make a new link" testID="friend-invite-rotate" onPress={rotate} />
          </View>
        </View>
      )}
      {shared ? <NotificationPrimer reason="invite_sent" /> : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  block: { marginTop: Spacing.four, gap: Spacing.two },
  actions: { marginTop: Spacing.three, gap: Spacing.one },
});
