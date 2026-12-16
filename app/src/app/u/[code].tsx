import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { NetDrawing } from '@/components/illustrations/drawings';
import { ThemedText } from '@/components/themed-text';
import { PrimaryButton, TextButton } from '@/components/ui/button';
import { Screen } from '@/components/ui/screen';
import { Spacing } from '@/constants/theme';
import { track } from '@/lib/analytics';
import { useSession } from '@/lib/auth/session';
import { accountStepParams } from '@/lib/navigation';
import { acceptInvite, previewInvite, type InvitePreview } from '@/lib/share/invites';
import { normalizeInviteCode } from '@/lib/share/links';
import { openSafetySheet, useSocialGate } from '@/lib/social/api';

type Load = { state: 'loading' } | { state: 'dead' } | { state: 'error' } | { state: 'ok'; invite: InvitePreview };

/**
 * A friend invite, opened from playpaume.com/u/<code>, a QR code or paume://u/<code>
 * (docs/specs/social-safety.md, "Invite links"). Signed out, sign-in carries the code
 * through (next=invite) and comes back here. Social's gate (username, 18+, terms) comes
 * first. Then one tap asks to follow the inviter, marked "invite link", and agrees that
 * they may follow back: the copy says so before the tap. Once the inviter's name shows, the
 * person can report or block them from here (App Store 1.2), as on a hit link.
 */
export default function InviteScreen() {
  const params = useLocalSearchParams<{ code?: string }>();
  const code = normalizeInviteCode(params.code);
  const session = useSession();
  const { gate } = useSocialGate();
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  const [sent, setSent] = useState<InvitePreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  const ready = !!session && gate === 'ready' && !!code;
  // Once per link opened, as soon as we know whether the person is signed in. Never the code.
  const signedIn = session === undefined ? undefined : !!session;
  useEffect(() => {
    if (code && signedIn !== undefined) track('invite_opened', { signed_in: signedIn });
    // Only the first answer counts: signing in later on this screen is not a second open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code, signedIn === undefined]);
  useEffect(() => {
    if (!ready || !code) return;
    let alive = true;
    previewInvite(code).then(
      (invite) => alive && setLoad(invite ? { state: 'ok', invite } : { state: 'dead' }),
      () => alive && setLoad({ state: 'error' }),
    );
    return () => {
      alive = false;
    };
  }, [ready, code, attempt]);

  /** Report or block the inviter. A block reloads the preview, which then shows the link as dead. */
  function report(username: string) {
    openSafetySheet({ username, details: 'From an invite link.' }, () => {
      setLoad({ state: 'loading' });
      setAttempt((a) => a + 1);
    });
  }

  async function accept() {
    if (!code || busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await acceptInvite(code);
      if (result) {
        setSent(result);
        track('invite_redeemed', {});
      }
      else setLoad({ state: 'dead' });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That did not go through.');
    } finally {
      setBusy(false);
    }
  }

  const step = { next: 'invite', code: code ?? undefined };
  let body: React.ReactNode;
  if (!code) {
    body = <Notice testID="invite-bad" text="This invite link does not work. Ask your friend to send it again." />;
  } else if (session === undefined) {
    body = <Notice testID="invite-opening" text="Opening" quiet />;
  } else if (session === null) {
    body = (
      <Notice
        testID="invite-signed-out"
        title="A friend invited you to Paume"
        text="Paume keeps a record of every tennis court you play. Sign in to add your friend. Friends see each other's check-ins two days later, by court and day, never the time.">
        <PrimaryButton
          label="Sign in to add your friend"
          testID="invite-sign-in"
          onPress={() => router.push({ pathname: '/sign-in', params: accountStepParams(step) })}
        />
      </Notice>
    );
  } else if (gate === undefined) {
    body = <Notice testID="invite-opening" text="Opening" quiet />;
  } else if (gate === 'needs_username') {
    body = (
      <Notice testID="invite-needs-username" text="Choose a username first. It is the only name friends see.">
        <PrimaryButton
          label="Choose a username"
          onPress={() => router.push({ pathname: '/choose-username', params: accountStepParams(step) })}
        />
      </Notice>
    );
  } else if (gate === 'needs_age' || gate === 'needs_terms') {
    // One screen for the age check and the terms (friends/gate.tsx); it comes back here.
    body = (
      <Notice
        testID={gate === 'needs_age' ? 'invite-needs-age' : 'invite-needs-terms'}
        text="Friends are for people 18 and over who agree to the community terms. One step and you can add your friend.">
        <PrimaryButton label="Continue" testID="invite-gate" onPress={() => router.push('/friends/gate')} />
      </Notice>
    );
  } else if (gate === 'under_18') {
    body = <Notice testID="invite-under-18" text="Friends are for people 18 and over for now. Everything else in Paume is yours." />;
  } else if (gate === 'suspended') {
    body = <Notice testID="invite-suspended" text="Friends are paused on your account after a report. Email hello@playpaume.com to ask for a review." />;
  } else if (sent) {
    body = (
      <Notice
        testID="invite-sent"
        title={sent.relation === 'accepted' ? `You follow ${sent.username}` : `Asked ${sent.username}`}
        text={
          sent.relation === 'accepted'
            ? `${sent.username} can follow you back without asking.`
            : `When ${sent.username} approves, you see each other's check-ins two days later, by court and day.`
        }>
        <PrimaryButton label="Done" testID="invite-done" onPress={() => router.replace('/social')} />
      </Notice>
    );
  } else if (load.state === 'loading') {
    body = <Notice testID="invite-opening" text="Opening" quiet />;
  } else if (load.state === 'error') {
    body = <Notice testID="invite-error" text="That did not open. Check your connection and try the link again." />;
  } else if (load.state === 'dead') {
    body = (
      <Notice
        testID="invite-dead"
        text="This invite link does not work anymore. Links stop working when their owner makes a new one. Ask your friend for theirs."
      />
    );
  } else {
    const { username, relation } = load.invite;
    const reportButton = (
      <TextButton
        label="Report or block"
        accessibilityLabel={`Report or block ${username}`}
        onPress={() => report(username)}
        testID="invite-report"
      />
    );
    if (relation === 'self') {
      body = (
        <Notice testID="invite-self" text="This is your own invite link. Send it to a friend, or show them the QR code.">
          <TextButton label="Your invite link" onPress={() => router.replace('/friends/invite')} />
        </Notice>
      );
    } else if (relation === 'accepted') {
      body = (
        <Notice testID="invite-already" text={`You already follow ${username}.`}>
          {reportButton}
        </Notice>
      );
    } else if (relation === 'pending') {
      body = (
        <Notice testID="invite-pending" text={`You asked ${username} already. They see it in their requests.`}>
          {reportButton}
        </Notice>
      );
    } else {
      body = (
        <Notice
          testID="invite-ready"
          title={`${username} invited you`}
          text={`You ask to follow ${username}, and ${username} can follow you back without another request. Friends see each other's check-ins two days later, by court and day. Never the time, and never courts you mute.`}>
          <PrimaryButton label={busy ? 'Asking' : `Add ${username}`} testID="invite-accept" onPress={accept} />
          {error ? (
            <ThemedText type="small" themeColor="accent">
              {error}
            </ThemedText>
          ) : null}
          {reportButton}
        </Notice>
      );
    }
  }

  return (
    <Screen underHeader testID="invite-screen">
      <View style={styles.art}>
        <NetDrawing />
      </View>
      {body}
    </Screen>
  );
}

function Notice({
  title,
  text,
  quiet = false,
  children,
  testID,
}: {
  title?: string;
  text: string;
  quiet?: boolean;
  children?: React.ReactNode;
  testID?: string;
}) {
  return (
    <View style={styles.notice} testID={testID}>
      {title ? (
        <ThemedText type="title" accessibilityRole="header">
          {title}
        </ThemedText>
      ) : null}
      <ThemedText type={quiet ? 'caption' : 'default'} themeColor={quiet ? 'textSecondary' : undefined}>
        {text}
      </ThemedText>
      {children ? <View style={styles.actions}>{children}</View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  art: { marginTop: Spacing.four, marginBottom: Spacing.four },
  notice: { gap: Spacing.three },
  actions: { gap: Spacing.two, marginTop: Spacing.two },
});
