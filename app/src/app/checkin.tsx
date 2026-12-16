import * as Location from 'expo-location';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ResultView, type ResultState } from '@/components/checkin/result-view';
import { CourtWithPlayer } from '@/components/illustrations/drawings';
import { Sketch } from '@/components/illustrations/sketch';
import { ThemedText } from '@/components/themed-text';
import { Icon } from '@/components/ui/icon';
import { BrandFonts, Spacing } from '@/constants/theme';
import { useCourt } from '@/hooks/use-courts';
import { useTheme } from '@/hooks/use-theme';
import { useVenues } from '@/hooks/use-venues';
import { track } from '@/lib/analytics';
import { isPreciseLocation, locationPermissionProps } from '@/lib/analytics/props';
import { useProfile } from '@/lib/auth/profile';
import { checkinAttester, prepareAttestKey } from '@/lib/checkin/attest-native';
import { CheckinError, startCheckinSession, submitCheckin } from '@/lib/checkin/client';
import { LOCATION_PRIMER } from '@/lib/checkin/copy';
import { FIX_MAX_AGE_MS, freshFix } from '@/lib/checkin/fix';
import { withTimeout } from '@/lib/checkin/timeout';
import { useMyRecord } from '@/lib/checkin/mine';
import type { CheckinSignals } from '@/lib/checkin/types';
import { computeGoals, goalCelebration, type Goal } from '@/lib/goals/goals';
import { accountStepParams } from '@/lib/navigation';
import { extendedStreak } from '@/lib/streak/weekly';
import { formatDistance } from '@/lib/geo/format';
import {
  checkinSwapNotice,
  distanceFromTapped,
  expectedCheckinRow,
  notHereLine,
  venueOf,
  type Venue,
} from '@/lib/venues/venues';
import type { Court } from '@/lib/courts/types';

type Session = { id: string; nonce: string; openedAt: number };

/**
 * The check-in flow (docs/specs/checkin.md). No photo: the player taps
 * "I played here" on court, the app sends a fresh precise fix and a one-time
 * session, and the server picks the court and scores the check-in.
 * Foreground location only, watched while this screen is open.
 */
export default function CheckinScreen() {
  const { courtId } = useLocalSearchParams<{ courtId?: string }>();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const [locPerm, requestLoc] = Location.useForegroundPermissions();
  const fix = useRef<Location.LocationObject | null>(null);
  const session = useRef<Session | null>(null);
  const [state, setState] = useState<ResultState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { profile } = useProfile();
  // NYC goals before this check-in, so the result can say when one completes. The record
  // reloads once the check-in lands (topic `checkins`); the line shows when it has.
  const record = useMyRecord();
  const [goalsBefore, setGoalsBefore] = useState<Goal[] | null>(null);

  // Check-ins need precise location: with iOS approximate location the geofence proves nothing.
  const precise = locPerm ? isPreciseLocation(locPerm) : true;
  const granted = !!locPerm?.granted && precise;
  const signedIn = !!profile?.username;
  // Reactive, so a hint for a court the map never loaded still gets its name once fetched.
  const { court: hinted } = useCourt(courtId);
  // At a twin venue the server records the row open today (pickCourt); say so before the tap.
  const venues = useVenues(courtId ? [courtId] : []);
  const venue = hinted ? venueOf(venues, hinted.id) : null;
  const expected = hinted ? expectedCheckinRow(hinted, venue) : null;
  const swapNotice = hinted && expected ? checkinSwapNotice(hinted, expected, venue) : null;
  // The live fix against the tapped court's place: "You're not at X" before the tap, rounded
  // to 100 m so the line does not flicker. Null while it could still be recorded there.
  const place = useRef<{ tapped: Court; venue: Venue | null } | null>(null);
  const [away, setAway] = useState<number | null>(null);
  const updateAway = useCallback((l: Location.LocationObject | null) => {
    const p = place.current;
    if (!p || !l) return;
    const d = distanceFromTapped(
      { latitude: l.coords.latitude, longitude: l.coords.longitude, accuracyM: l.coords.accuracy ?? null },
      p.tapped,
      p.venue,
    );
    setAway(d === null ? null : Math.round(d / 100) * 100);
  }, []);
  useEffect(() => {
    place.current = hinted ? { tapped: hinted, venue } : null;
    updateAway(fix.current);
  }, [hinted, venue, updateAway]);

  // Check-ins belong to an account: sign in, then pick the name for the stamp. Both steps
  // carry `next=checkin` and the court hint, and come back here when done.
  useEffect(() => {
    const params = accountStepParams({ next: 'checkin', courtId });
    if (profile === null) router.replace({ pathname: '/sign-in', params });
    else if (profile && !profile.username) router.replace({ pathname: '/choose-username', params });
  }, [profile, courtId]);

  const openSession = useCallback(async (signal: AbortSignal) => {
    const opened = await startCheckinSession(signal)
      .then((s) => ({ id: s.session_id, nonce: s.nonce, openedAt: Date.now() }))
      .catch((e: unknown) => {
        if (e instanceof CheckinError && !e.offline) setError(e.message);
        return null;
      });
    // A request that timed out must not overwrite a newer session.
    if (!signal.aborted) session.current = opened;
  }, []);

  /** Opens a session ahead of the tap, giving up after the network timeout. */
  const prepareSession = useCallback(() => {
    withTimeout(openSession).catch(() => undefined);
  }, [openSession]);

  useEffect(() => {
    if (!granted || !signedIn) return;
    let alive = true;
    prepareSession();
    // iOS App Attest: register this device's key ahead of the tap (no-op elsewhere or once registered).
    prepareAttestKey().catch(() => {});
    let sub: { remove(): void } | null = null;
    // Every update, even standing still, so a fresh fix is on hand at the tap.
    Location.watchPositionAsync({ accuracy: Location.Accuracy.BestForNavigation, distanceInterval: 0 }, (l) => {
      fix.current = l;
      updateAway(l);
    }).then((s) => (alive ? (sub = s) : s.remove()));
    return () => {
      alive = false;
      sub?.remove();
    };
  }, [granted, signedIn, prepareSession, updateAway]);

  async function checkIn() {
    if (state?.kind === 'verifying') return;
    // Only a fix from the last 30 s counts: iOS often hands back a cached fix from earlier first.
    const position =
      freshFix(fix.current) ?? freshFix(await Location.getLastKnownPositionAsync({ maxAge: FIX_MAX_AGE_MS }));
    if (!position) {
      setError('Still finding your location. Give it a moment.');
      return;
    }
    setError(null);
    setState({ kind: 'verifying' });
    track('checkin_started', {});
    const recordBefore = record.mode === 'mine' && !record.error ? record.checkins : null;
    setGoalsBefore(recordBefore ? computeGoals(recordBefore, new Date()) : null);
    const checkedInAt = new Date().toISOString();
    try {
      // The network steps share one timeout; on a weak signal they fail as offline instead of spinning.
      const result = await withTimeout(async (signal) => {
        // Sessions last 5 minutes; open a fresh one if this one is about to lapse.
        if (!session.current || Date.now() - session.current.openedAt > 4 * 60_000) await openSession(signal);
        const signals: CheckinSignals = {
          session_id: session.current?.id ?? null,
          court_id: courtId ?? null,
          checked_in_at: checkedInAt,
          fix: {
            lat: position.coords.latitude,
            lng: position.coords.longitude,
            accuracy_m: position.coords.accuracy ?? 1000,
            at: new Date(position.timestamp).toISOString(),
            // Android: a mock location provider. iOS: CLLocation.sourceInformation.isSimulatedBySoftware.
            mocked: position.mocked ?? false,
          },
        };
        return submitCheckin(signals, checkinAttester(session.current?.nonce ?? null), signal);
      });
      // The session is spent either way.
      session.current = null;
      track('checkin_result', {
        status: result.status,
        reason: result.reasons[0] ?? null,
        points: result.points,
        new_court: result.new_court,
      });
      // The first verified check-in of a week extends the streak: only the week count goes out.
      if (result.status === 'verified' && recordBefore) {
        const weeks = extendedStreak(
          recordBefore.filter((c) => c.status === 'verified').map((c) => c.checkedInAt),
          new Date(checkedInAt),
        );
        if (weeks !== null) track('streak_extended', { weeks });
      }
      setState({ kind: 'done', result });
    } catch (e) {
      // The server may have used the session before the connection dropped.
      session.current = null;
      const offline = e instanceof CheckinError && e.offline;
      setState({ kind: 'error', message: e instanceof Error ? e.message : String(e), offline });
    }
  }

  if (!locPerm || !signedIn) return <View style={[styles.fill, { backgroundColor: theme.background }]} />;

  if (state) {
    const done = state.kind === 'done' && state.result.status === 'verified' ? state.result.checkin_id : null;
    const goalLine =
      done && goalsBefore && record.mode === 'mine' && !record.error && record.checkins.some((c) => c.id === done)
        ? goalCelebration(goalsBefore, computeGoals(record.checkins, new Date()))
        : null;
    return (
      <ResultView
        state={state}
        goalLine={goalLine}
        username={profile?.username ?? null}
        tappedName={hinted?.name ?? null}
        onDone={() => router.back()}
        onRate={(checkinId, courtId, surface) =>
          router.replace({
            pathname: '/rate/[checkinId]',
            params: { checkinId, courtId, at: new Date().toISOString(), ...(surface ? { surface } : {}) },
          } as unknown as Href)
        }
        onRetry={() => {
          // Start the flow over with a fresh session.
          setState(null);
          setError(null);
          session.current = null;
          prepareSession();
        }}
      />
    );
  }

  if (!granted) {
    const needPrecise = locPerm.granted && !precise;
    const canAsk = !needPrecise && locPerm.canAskAgain;
    return (
      <View
        style={[styles.primer, { backgroundColor: theme.background, paddingTop: insets.top + Spacing.five }]}
        testID="checkin-location-primer">
        {/* The only way out besides the button: no "Not now" before the OS prompt (App Store 5.1.1(iv)). */}
        <Pressable
          onPress={() => router.back()}
          accessibilityRole="button"
          accessibilityLabel="Close"
          hitSlop={10}
          style={[styles.close, { top: insets.top + Spacing.two }]}
          testID="checkin-primer-close">
          <Icon name="xmark" size={18} color={theme.text} />
        </Pressable>
        {/* What location proves: you on a court, nothing else (the camera primer draws the same). */}
        <View style={styles.art}>
          <CourtWithPlayer testID="checkin-primer-court" />
        </View>
        <ThemedText type="title">{needPrecise ? 'Precise location' : 'Location'}</ThemedText>
        <ThemedText themeColor="textSecondary">
          {needPrecise ? LOCATION_PRIMER.precise : LOCATION_PRIMER.location}
        </ThemedText>
        <Pressable
          accessibilityRole="button"
          style={[styles.primary, { backgroundColor: theme.text }]}
          testID="checkin-primer-continue"
          onPress={() =>
            canAsk
              ? requestLoc().then(
                  (perm) => track('permission_location_result', locationPermissionProps(perm, 'checkin')),
                  () => undefined,
                )
              : Linking.openSettings()
          }>
          <Text style={[styles.primaryText, { color: theme.background }]}>
            {canAsk ? 'Continue' : 'Open Settings to allow'}
          </Text>
        </Pressable>
      </View>
    );
  }

  return (
    <View
      style={[styles.primer, { backgroundColor: theme.background, paddingTop: insets.top + Spacing.five }]}
      testID="checkin-ready">
      <View style={styles.art}>
        <Sketch name="racket" size="small" testID="checkin-ready-racket" />
      </View>
      <ThemedText type="title">Check in</ThemedText>
      {away !== null && hinted ? (
        <ThemedText type="smallBold" testID="checkin-not-here">
          {notHereLine(venue?.name ?? hinted.name, formatDistance(away))}
        </ThemedText>
      ) : (
        <ThemedText themeColor="textSecondary">
          {expected
            ? `At ${expected.name}? Tap once you are on court.`
            : 'Tap once you are on court. Paume finds the court from your location.'}
        </ThemedText>
      )}
      {swapNotice && away === null ? (
        <ThemedText type="small" testID="checkin-swap-notice">
          {swapNotice}
        </ThemedText>
      ) : null}
      <Pressable
        accessibilityRole="button"
        style={[styles.primary, { backgroundColor: theme.text }]}
        onPress={checkIn}
        testID="checkin-submit">
        <Text style={[styles.primaryText, { color: theme.background }]}>I played here</Text>
      </Pressable>
      {error ? (
        <ThemedText type="small" themeColor="textSecondary">
          {error}
        </ThemedText>
      ) : null}
      <Pressable onPress={() => router.back()} accessibilityRole="button">
        <ThemedText type="link" themeColor="textSecondary">
          Cancel
        </ThemedText>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  primer: { flex: 1, padding: Spacing.four, gap: Spacing.three },
  art: { marginBottom: Spacing.two },
  close: { position: 'absolute', right: Spacing.four, zIndex: 1, minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  primary: {
    alignSelf: 'flex-start',
    paddingHorizontal: Spacing.four,
    paddingVertical: Spacing.two + 4,
    borderRadius: 6,
    marginTop: Spacing.two,
  },
  primaryText: { fontFamily: BrandFonts.uiSemiBold, fontSize: 15 },
});
