import { router } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { LusiHicStamp } from '@/components/checkin/stamp';
import { SurfaceQuestion } from '@/components/checkin/surface-question';
import { PlayedWithNote } from '@/components/hits/played-with-note';
import { CheckinPhotos } from '@/components/photos/checkin-photos';
import { ThemedText } from '@/components/themed-text';
import { TextButton } from '@/components/ui/button';
import { ChoiceRow } from '@/components/ui/choice-row';
import { BrandFonts, Radius, Spacing } from '@/constants/theme';
import { useMyPhotos } from '@/hooks/use-photos';
import { useTheme } from '@/hooks/use-theme';
import { pointsLine, rejectCopy, statusLine } from '@/lib/checkin/copy';
import type { VerifyResponse } from '@/lib/checkin/types';
import type { CourtSurface } from '@/lib/courts/types';
import { hitLogHref, pointsHref, shareStampHref } from '@/lib/navigation';
import { stampShareParams, stampShareProps } from '@/lib/share/stamp';
import { recordedElsewhereLine } from '@/lib/venues/venues';

export type ResultState =
  | { kind: 'verifying' }
  | { kind: 'done'; result: VerifyResponse }
  | { kind: 'error'; message: string; offline: boolean };

export type FreeCourts = 'none' | 'some' | 'many';
const FREE_OPTIONS: { id: FreeCourts; label: string }[] = [
  { id: 'none', label: 'None' },
  { id: 'some', label: '1 to 3' },
  { id: 'many', label: '4 or more' },
];

type Props = {
  state: ResultState;
  username: string | null;
  /** One line in the stamp's voice when this check-in completed an NYC goal (lib/goals/goals.ts). */
  goalLine?: string | null;
  /** Name of the court the player tapped, if any, for "Recorded at X, not Y". */
  tappedName?: string | null;
  onDone(): void;
  onRetry(): void;
  /** Opens the rating sheet for a verified check-in, with the surface picked here, if any. */
  onRate?(checkinId: string, courtId: string, surface?: CourtSurface | null): void;
  /** Quick busyness report; shown only when the reporting endpoint is live (docs/specs/busyness.md). */
  onReportFree?(choice: FreeCourts): void;
};

/** Verifying, verified, pending, rejected, and error states after "I played here". */
export function ResultView({
  state,
  username,
  goalLine = null,
  tappedName = null,
  onDone,
  onRetry,
  onRate,
  onReportFree,
}: Props) {
  const theme = useTheme();
  const [free, setFree] = useState<FreeCourts | null>(null);
  const [surface, setSurface] = useState<CourtSurface | null>(null);

  if (state.kind === 'verifying') {
    return (
      <View style={[styles.center, { backgroundColor: theme.background }]}>
        <View style={styles.row}>
          <ActivityIndicator color={theme.textSecondary} />
          <ThemedText themeColor="textSecondary">Finding your court</ThemedText>
        </View>
      </View>
    );
  }

  if (state.kind === 'error') {
    return (
      <View style={[styles.center, { backgroundColor: theme.background }]} testID="checkin-error">
        <ThemedText type="subtitle" style={styles.centerText}>
          {state.offline ? 'No connection. Try again.' : 'Something went wrong'}
        </ThemedText>
        {state.offline ? null : (
          <ThemedText themeColor="textSecondary" style={styles.centerText}>
            {state.message}
          </ThemedText>
        )}
        <View style={styles.actions}>
          <Button label="Try again" onPress={onRetry} primary testID="checkin-retry" />
          <Button label="Done" onPress={onDone} />
        </View>
      </View>
    );
  }

  const r = state.result;
  if (r.status === 'rejected' || !r.court) {
    const copy = rejectCopy(r.reasons);
    return (
      <View style={[styles.center, { backgroundColor: theme.background }]} testID="checkin-rejected">
        <ThemedText type="subtitle" style={styles.centerText}>
          {copy.title}
        </ThemedText>
        <ThemedText themeColor="textSecondary" style={styles.centerText}>
          {copy.tip}
        </ThemedText>
        <View style={styles.actions}>
          <Button label="Try again" onPress={onRetry} primary />
          <Button label="Done" onPress={onDone} />
        </View>
      </View>
    );
  }

  const status = statusLine(r.status, r.repeat, r.reasons);
  const points = pointsLine(r);
  // Review-mode check-ins (App Review accounts) never open a rating (docs/specs/checkin.md 4.3).
  const canRate =
    r.status === 'verified' && !r.reasons.includes('review_mode') && r.checkin_id !== null && onRate !== undefined;
  const court = r.court;
  const elsewhere = recordedElsewhereLine(r, tappedName);
  const shareable = stampShareProps({ username, status: r.status, playedOn: r.played_on, courtName: court.name });
  return (
    <ScrollView
      style={{ backgroundColor: theme.background }}
      contentContainerStyle={styles.scroll}
      testID="checkin-done">
      <View style={styles.stamp}>
        <LusiHicStamp username={username} isoDate={r.played_on} court={court.name} pencil={r.status === 'pending'} />
      </View>
      {/* The first time a new player meets the phrase, so it is glossed in plain words. */}
      <ThemedText type="caption" themeColor="textSecondary" style={styles.centerText} testID="checkin-gloss">
        lusi hic is Latin: “{username ? `${username} played here` : 'played here'}”. A name, a court, a date.
      </ThemedText>
      {/* A goal just completed: one line in the stamp's voice, no badge, no points. */}
      {goalLine ? (
        <ThemedText type="smallBold" style={styles.centerText} accessibilityLiveRegion="polite" testID="checkin-goal">
          {goalLine}
        </ThemedText>
      ) : null}
      {shareable ? (
        <View style={styles.explain}>
          <TextButton
            label="Share stamp"
            onPress={() => router.push(shareStampHref(stampShareParams(shareable)))}
            testID="checkin-share-stamp"
          />
        </View>
      ) : null}
      {/* Always optional, and after the stamp: the check-in is already done (docs/specs/photos.md). */}
      {r.checkin_id ? <ResultPhotos checkinId={r.checkin_id} courtName={court.name} /> : null}
      {/* After a planned hit: who else was in. No points (docs/specs/hits.md). */}
      <PlayedWithNote checkinId={r.checkin_id} />
      {/* A private hit log: partners, singles or doubles, score, notes (docs/specs/hit-log.md). */}
      {r.checkin_id ? (
        <View style={styles.explain}>
          <TextButton
            label="Add to your hit log"
            onPress={() => router.push(hitLogHref(r.checkin_id!))}
            testID="checkin-hit-log"
          />
        </View>
      ) : null}
      {elsewhere ? (
        <ThemedText type="smallBold" style={styles.centerText} testID="checkin-recorded-elsewhere">
          {elsewhere}
        </ThemedText>
      ) : null}
      {status ? (
        <ThemedText themeColor="textSecondary" style={styles.centerText}>
          {status}
        </ThemedText>
      ) : null}
      {points ? (
        <ThemedText type="small" themeColor="textSecondary" style={styles.centerText} testID="checkin-points">
          {points}
        </ThemedText>
      ) : null}
      {points || r.status === 'pending' ? (
        <View style={styles.explain}>
          <TextButton label="How points work" onPress={() => router.push(pointsHref)} testID="checkin-points-help" />
        </View>
      ) : null}
      {/* At a venue with more than one surface: which one, so Stadium never counts both. */}
      {r.repeat ? null : <SurfaceQuestion checkinId={r.checkin_id} onAnswer={setSurface} />}
      {onReportFree ? (
        <View style={[styles.report, { borderTopColor: theme.rule }]} testID="checkin-free-report">
          <ThemedText type="smallBold">How many courts were free when you arrived?</ThemedText>
          <ChoiceRow<FreeCourts>
            label="Courts free when you arrived"
            testID="checkin-free"
            options={FREE_OPTIONS}
            value={free}
            onChange={(v) => {
              setFree(v);
              if (v) onReportFree(v);
            }}
          />
        </View>
      ) : null}
      <View style={styles.stack}>
        {canRate ? (
          <Button
            label="Rate this court"
            onPress={() => onRate!(r.checkin_id!, court.id, surface)}
            primary
            testID="checkin-rate"
          />
        ) : null}
        <Button label="Done" onPress={onDone} primary={!canRate} testID="checkin-finish" />
      </View>
    </ScrollView>
  );
}

/** Its own component, so photos are asked about only once there is a check-in to put one on. */
function ResultPhotos({ checkinId, courtName }: { checkinId: string; courtName: string }) {
  const photosFor = useMyPhotos([{ id: checkinId }]);
  return <CheckinPhotos checkinId={checkinId} courtName={courtName} data={photosFor(checkinId)} centered />;
}

function Button({
  label,
  onPress,
  primary = false,
  testID,
}: {
  label: string;
  onPress(): void;
  primary?: boolean;
  testID?: string;
}) {
  const theme = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      testID={testID}
      style={[
        styles.button,
        primary ? { backgroundColor: theme.accent } : { backgroundColor: theme.backgroundElement },
      ]}>
      <Text style={[styles.buttonText, { color: primary ? theme.onAccent : theme.text }]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: Spacing.four, gap: Spacing.three },
  centerText: { textAlign: 'center' },
  scroll: { padding: Spacing.four, paddingTop: Spacing.six, gap: Spacing.three, alignItems: 'stretch' },
  row: { flexDirection: 'row', gap: Spacing.two, alignItems: 'center' },
  stamp: { paddingVertical: Spacing.five },
  explain: { alignItems: 'center' },
  actions: { flexDirection: 'row', gap: Spacing.two, justifyContent: 'center', marginTop: Spacing.two },
  stack: { gap: Spacing.two, marginTop: Spacing.three },
  report: {
    gap: Spacing.two,
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: Spacing.three,
    marginTop: Spacing.two,
  },
  button: {
    paddingHorizontal: Spacing.four,
    minHeight: 50,
    borderRadius: Radius.control,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonText: { fontFamily: BrandFonts.uiSemiBold, fontSize: 15 },
});
