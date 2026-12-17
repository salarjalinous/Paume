import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Linking, Share, StyleSheet, View } from 'react-native';

import { HitDetails, reportableUsers } from '@/components/hits/hit-details';
import { NotificationPrimer } from '@/components/notifications/notification-primer';
import { Sketch } from '@/components/illustrations/sketch';
import { ThemedText } from '@/components/themed-text';
import { TextButton } from '@/components/ui/button';
import { Screen } from '@/components/ui/screen';
import { Spacing } from '@/constants/theme';
import { useCourt } from '@/hooks/use-courts';
import { track } from '@/lib/analytics';
import { useProfile } from '@/lib/auth/profile';
import { useSession } from '@/lib/auth/session';
import { directionsUrl, entranceFor } from '@/lib/courts/entrances';
import { answerHit, cancelHit, HitError, loadHit, removeHitPlayer, reportHit, type HitView } from '@/lib/hits/api';
import { addHitToCalendar } from '@/lib/hits/calendar';
import { shareMessage } from '@/lib/hits/planner';
import {
  alertModerators,
  openSafetySheet,
  REPORT_REASONS,
  sheet,
  useSocialGate,
  type SocialGate,
} from '@/lib/social/api';
import { REPORT_THANKS } from '@/lib/social/rules';

type State =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'dead' }
  | { kind: 'ok'; hit: HitView };

/** Where a player goes before answering, when the 18+ gate or terms are not done yet. */
const GATE_ROUTES: Partial<Record<SocialGate, string>> = {
  needs_username: '/choose-username',
  // Age and terms are one screen (friends/gate.tsx).
  needs_age: '/friends/gate',
  needs_terms: '/friends/gate',
};

/**
 * A hit's link, https://playpaume.com/h/<code> (docs/specs/hits.md section 6). Signed out,
 * the public preview; signed in, the caller's own view with I'm in and Can't make it, and
 * for the host and players, who is in and the note.
 */
export default function HitScreen() {
  const { code } = useLocalSearchParams<{ code: string }>();
  const session = useSession();
  const signedIn = !!session;
  const { gate } = useSocialGate();
  const { profile } = useProfile();
  const [state, setState] = useState<State>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    if (session === undefined) return;
    let live = true;
    loadHit(String(code ?? ''), signedIn).then(
      (hit) => {
        if (!live) return;
        setNow(new Date());
        setState(hit ? { kind: 'ok', hit } : { kind: 'dead' });
      },
      (e: unknown) => live && setState({ kind: 'error', message: e instanceof Error ? e.message : String(e) }),
    );
    return () => {
      live = false;
    };
  }, [code, signedIn, session, attempt]);

  const hit = state.kind === 'ok' ? state.hit : null;
  const { court } = useCourt(hit?.courtId ?? null);
  const reload = useCallback(() => setAttempt((a) => a + 1), []);
  const reportable = hit ? reportableUsers(hit, profile?.username ?? null) : [];

  /**
   * Report or block from the link (App Store 1.2). The report names the hit; the server adds
   * the court, the time and the hit's own note for moderators (report_hit), so nothing the app
   * sends stands in for them.
   */
  function report() {
    if (!hit || !reportable.length) return;
    const open = (username: string) => openSafetySheet({ username, hitCode: hit.code }, reload);
    if (reportable.length === 1) open(reportable[0]);
    else sheet('Report or block', reportable, undefined, (i) => open(reportable[i]));
  }

  /**
   * A dead link can still be reported for 7 days after the hit by its host and anyone who
   * answered; the server decides and answers the same either way, so the app always thanks.
   */
  function reportDead() {
    const c = String(code ?? '');
    sheet(
      'Why are you reporting this hit?',
      REPORT_REASONS.map((r) => r.label),
      undefined,
      async (j) => {
        try {
          await reportHit(c, REPORT_REASONS[j].value);
          alertModerators();
          Alert.alert('Report sent', REPORT_THANKS);
        } catch (e) {
          Alert.alert('Report not sent', e instanceof Error ? e.message : undefined);
        }
      },
    );
  }

  /** The host takes a player out. The player is not told and cannot say they are in again. */
  function remove(username: string) {
    if (!hit) return;
    Alert.alert(`Remove ${username}?`, 'They leave this hit and cannot say they are in again. They are not told.', [
      { text: 'Keep them', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: async () => {
          try {
            await removeHitPlayer(hit.code, username);
          } catch (e) {
            Alert.alert('That did not go through', e instanceof Error ? e.message : undefined);
          }
          reload();
        },
      },
    ]);
  }

  async function answer(a: 'in' | 'out') {
    if (!hit) return;
    if (a === 'in' && gate && gate !== 'ready') {
      const to = GATE_ROUTES[gate];
      if (to) router.push(to as never);
      else Alert.alert('Hits are for players 18 and over with an account in good standing.');
      return;
    }
    setBusy(true);
    try {
      await answerHit(hit.code, a);
      reload();
    } catch (e) {
      if (e instanceof HitError && e.kind === 'gate' && gate && GATE_ROUTES[gate]) router.push(GATE_ROUTES[gate] as never);
      else Alert.alert('That did not go through', e instanceof Error ? e.message : undefined);
      reload();
    } finally {
      setBusy(false);
    }
  }

  function share() {
    if (!hit) return;
    Share.share({ message: shareMessage(hit) }).then(
      (r) => track('hit_shared', { from: 'hit_page', completed: r.action === Share.sharedAction }),
      () => undefined,
    );
  }

  function calendar() {
    if (!hit) return;
    addHitToCalendar(hit).catch(() =>
      Alert.alert('Could not open your calendar', 'Try again, or add the time by hand.'),
    );
  }

  function cancel() {
    if (!hit) return;
    Alert.alert('Cancel this hit?', 'Everyone with the link sees that it is cancelled.', [
      { text: 'Keep it', style: 'cancel' },
      {
        text: 'Cancel the hit',
        style: 'destructive',
        onPress: async () => {
          try {
            await cancelHit(hit.code);
          } catch (e) {
            Alert.alert('That did not go through', e instanceof Error ? e.message : undefined);
          }
          reload();
        },
      },
    ]);
  }

  return (
    <Screen underHeader testID="hit-screen">
      <Stack.Screen options={{ title: '' }} />
      {gate === 'under_18' ? (
        // A teen never sees who plans to play where and when; the server returns nothing too (hit_view).
        <View style={styles.block} testID="hit-under-18">
          <ThemedText type="heading">Hits are for players 18 and over</ThemedText>
          <ThemedText type="default" themeColor="textSecondary">
            Everything else in Paume is yours: check-ins, ratings, your Stadium and your passport.
          </ThemedText>
        </View>
      ) : state.kind === 'loading' ? (
        <View style={styles.center}>
          <ActivityIndicator accessibilityLabel="Loading the hit" testID="hit-loading" />
        </View>
      ) : state.kind === 'error' ? (
        <View style={styles.block} testID="hit-error">
          <ThemedText type="default">{state.message}</ThemedText>
          <TextButton label="Try again" onPress={reload} testID="hit-retry" />
        </View>
      ) : state.kind === 'dead' ? (
        <View style={styles.block} testID="hit-dead">
          <Sketch name="court-corner" />
          <ThemedText type="heading">This link has expired</ThemedText>
          <ThemedText type="default" themeColor="textSecondary">
            Hit links stop working a day after the hit. Ask the host for a new one.
          </ThemedText>
          {signedIn ? <TextButton label="Report this hit" onPress={reportDead} testID="hit-dead-report" /> : null}
        </View>
      ) : (
        <HitDetails
          hit={state.hit}
          signedIn={signedIn}
          now={now}
          busy={busy}
          onAnswer={answer}
          onSignIn={() => router.push('/sign-in')}
          onShare={share}
          onCalendar={calendar}
          onCancel={cancel}
          onDirections={court ? () => Linking.openURL(directionsUrl(court, entranceFor(court))) : undefined}
          reportable={reportable}
          onReport={report}
          onRemove={remove}
        />
      )}
      {/* Right after planning or joining: the moment a notification is worth it. */}
      {signedIn && hit && hit.status === 'open' && (hit.role === 'host' || hit.role === 'in') ? (
        <NotificationPrimer reason={hit.role === 'host' ? 'hit_planned' : 'hit_joined'} />
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  center: { paddingVertical: Spacing.six, alignItems: 'center' },
  block: { gap: Spacing.three, marginTop: Spacing.three },
});
