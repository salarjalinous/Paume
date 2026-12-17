import { useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { TextButton } from '@/components/ui/button';
import { BrandFonts, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { askDeviceAgeBand, bandFromBirthYear, birthYearProblem, declaredAgeRangeSupported } from '@/lib/age/declared-range';
import type { AgeBand } from '@/lib/social/api';

/**
 * The one age question, shared by the sign-up age step (app/age.tsx) and the Friends gate
 * (app/friends/gate.tsx). On iOS 26+ only Apple's Declared Age Range answers it: declining
 * offers a retry, never a self-declared answer (threat review T2). Elsewhere a neutral birth
 * year, worked out on the device; only the band is saved, never the year.
 */
export type AgeQuestion = {
  /** Apple's Declared Age Range answers (iOS 26+). */
  apple: boolean;
  busy: boolean;
  /** The person declined to share an age range, or the device could not. */
  declined: boolean;
  /** The typed year is the one someone turns 13 or 18: ask whether the birthday has passed. */
  askBirthday: boolean;
  year: string;
  problem: string | null;
  setYear: (typed: string) => void;
  /** Works out the band and hands it to `onBand`; `hadBirthday` answers the birthday question. */
  submit: (hadBirthday?: boolean | null) => Promise<void>;
  /** Runs `fn` with the busy flag up, for a step that is not the age (the gate's terms). */
  run: (fn: () => Promise<void>) => Promise<void>;
};

export function useAgeQuestion(onBand: (band: AgeBand) => Promise<void>): AgeQuestion {
  const apple = declaredAgeRangeSupported();
  const [busy, setBusy] = useState(false);
  const [declined, setDeclined] = useState(false);
  const [year, setYearState] = useState('');
  const [askBirthday, setAskBirthday] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function run(fn: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  }

  async function submit(hadBirthday: boolean | null = null) {
    if (busy) return;
    if (apple) {
      await run(async () => {
        const band = await askDeviceAgeBand();
        if (band === 'unavailable') {
          setDeclined(true);
          return;
        }
        await onBand(band);
      });
      return;
    }
    const result = bandFromBirthYear(Number(year), new Date(), hadBirthday);
    if (result === null) {
      setProblem(birthYearProblem(year, new Date()));
      return;
    }
    if (result === 'ask_birthday') {
      setAskBirthday(true);
      return;
    }
    await run(() => onBand(result));
  }

  function setYear(typed: string) {
    setYearState(typed.replace(/[^0-9]/g, '').slice(0, 4));
    setAskBirthday(false);
    setProblem(null);
  }

  return { apple, busy, declined, askBirthday, year, problem, setYear, submit, run };
}

/** The question itself: Apple's note, or the birth year field with its problem line. */
export function AgeFields({
  q,
  appleNote,
  appleDeclinedNote,
}: {
  q: AgeQuestion;
  appleNote: string;
  appleDeclinedNote: string;
}) {
  const theme = useTheme();
  if (q.apple) {
    return (
      <ThemedText type="caption" themeColor="textSecondary" testID="age-apple-note">
        {q.declined ? appleDeclinedNote : appleNote}
      </ThemedText>
    );
  }
  return (
    <>
      <ThemedText type="default">What year were you born?</ThemedText>
      <TextInput
        value={q.year}
        onChangeText={q.setYear}
        keyboardType="number-pad"
        placeholder="Year"
        placeholderTextColor={theme.textSecondary}
        accessibilityLabel="Birth year"
        testID="age-year"
        style={[styles.input, { color: theme.text, borderColor: theme.drawing }]}
      />
      <ThemedText type="caption" themeColor="textSecondary">
        Only the age range is saved, never the year. You cannot raise it later from the app.
      </ThemedText>
      {q.problem ? (
        <ThemedText type="small" style={{ color: theme.accent }} testID="age-problem">
          {q.problem}
        </ThemedText>
      ) : null}
    </>
  );
}

/** "Have you had your birthday this year?", shown in place of the main button when it matters. */
export function BirthdayQuestion({ q }: { q: AgeQuestion }) {
  return (
    <>
      <ThemedText type="default">Have you had your birthday this year?</ThemedText>
      <View style={styles.row}>
        <TextButton label="Yes" testID="age-birthday-yes" onPress={() => q.submit(true)} />
        <TextButton label="Not yet" testID="age-birthday-no" onPress={() => q.submit(false)} />
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  input: {
    fontFamily: BrandFonts.display,
    fontSize: 28,
    lineHeight: 36,
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingVertical: Spacing.two,
    width: 140,
  },
  row: { flexDirection: 'row', gap: Spacing.four },
});
