import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { LusiHicStamp } from '@/components/checkin/stamp';
import { ThemedText } from '@/components/themed-text';
import { BrandFonts, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { pointsLine, rejectCopy, statusLine } from '@/lib/checkin/copy';
import type { VerifyResponse } from '@/lib/checkin/types';

export type ResultState =
  | { kind: 'verifying' }
  | { kind: 'done'; result: VerifyResponse }
  | { kind: 'error'; message: string; offline: boolean };

type Props = {
  state: ResultState;
  username: string | null;
  onDone(): void;
  onRetry(): void;
};

/** Verifying, verified, pending, rejected, and error states after "I played here". */
export function ResultView({ state, username, onDone, onRetry }: Props) {
  const theme = useTheme();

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
        <ThemedText type="subtitle">{state.offline ? 'No connection' : 'Something went wrong'}</ThemedText>
        <ThemedText themeColor="textSecondary" style={styles.centerText}>
          {state.offline ? 'Your check-in was not sent. Try again when you have signal.' : state.message}
        </ThemedText>
        <View style={styles.actions}>
          <Button label="Try again" onPress={onRetry} primary />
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

  const status = statusLine(r.status, r.repeat);
  const points = pointsLine(r);
  return (
    <ScrollView style={{ backgroundColor: theme.background }} contentContainerStyle={styles.scroll} testID="checkin-done">
      <View style={styles.stamp}>
        <LusiHicStamp username={username} isoDate={r.played_on} court={r.court.name} pencil={r.status === 'pending'} />
      </View>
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
      <View style={styles.actions}>
        <Button label="Done" onPress={onDone} primary />
      </View>
    </ScrollView>
  );
}

function Button({ label, onPress, primary = false }: { label: string; onPress(): void; primary?: boolean }) {
  const theme = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      style={[styles.button, primary ? { backgroundColor: theme.text } : { borderColor: theme.drawing, borderWidth: 1 }]}>
      <Text style={[styles.buttonText, { color: primary ? theme.background : theme.text }]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: Spacing.four, gap: Spacing.three },
  centerText: { textAlign: 'center' },
  scroll: { padding: Spacing.four, paddingTop: Spacing.six, gap: Spacing.three, alignItems: 'stretch' },
  row: { flexDirection: 'row', gap: Spacing.two, alignItems: 'center' },
  stamp: { paddingVertical: Spacing.five },
  actions: { flexDirection: 'row', gap: Spacing.two, justifyContent: 'center', marginTop: Spacing.two },
  button: { paddingHorizontal: Spacing.four, paddingVertical: Spacing.two + 4, borderRadius: 6 },
  buttonText: { fontFamily: BrandFonts.uiSemiBold, fontSize: 15 },
});
