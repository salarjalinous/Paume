import { router } from 'expo-router';
import { useState } from 'react';
import { Alert, StyleSheet, TextInput, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { PrimaryButton, TextButton } from '@/components/ui/button';
import { Screen } from '@/components/ui/screen';
import { BrandFonts, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { askDeviceAgeBand, bandFromBirthYear, birthYearProblem, declaredAgeRangeSupported } from '@/lib/age/declared-range';
import { setAgeBand, type AgeBand } from '@/lib/social/api';

/**
 * Age gate for Social (18+, decided 2026-12-13). On iOS 26+ only Apple's
 * Declared Age Range can unlock it; declining offers a retry, never a
 * self-declared "yes" (threat review T2). Elsewhere the app asks a neutral
 * birth year, worked out on the device. The band can only be lowered later.
 */
export default function AgeScreen() {
  const apple = declaredAgeRangeSupported();
  return apple ? <AppleAge /> : <BirthYear />;
}

async function save(band: AgeBand): Promise<boolean> {
  try {
    await setAgeBand(band);
    router.back();
    return true;
  } catch (e) {
    Alert.alert('That did not save', e instanceof Error ? e.message : undefined);
    return false;
  }
}

function Intro() {
  return (
    <>
      <ThemedText type="title" accessibilityRole="header">
        Social is for adults
      </ThemedText>
      <ThemedText type="default" style={styles.body}>
        Social shares where friends have been, so it is for people 18 and over for now. Under 18, you keep everything
        else: check-ins, your record, streaks, and Stadium.
      </ThemedText>
    </>
  );
}

function AppleAge() {
  const [busy, setBusy] = useState(false);
  const [declined, setDeclined] = useState(false);

  async function ask() {
    if (busy) return;
    setBusy(true);
    const band = await askDeviceAgeBand();
    if (band === 'unavailable') {
      setDeclined(true);
      setBusy(false);
      return;
    }
    if (!(await save(band))) setBusy(false);
  }

  return (
    <Screen underHeader testID="age-screen">
      <Intro />
      <ThemedText type="caption" themeColor="textSecondary" style={styles.body}>
        {declined
          ? 'Social needs your iPhone to share an age range. You can try again whenever you like.'
          : 'Your iPhone shares an age range only, never your birthday.'}
      </ThemedText>
      <View style={styles.actions}>
        <PrimaryButton
          label={busy ? 'Asking' : declined ? 'Try again' : 'Share my age range'}
          testID="age-apple"
          onPress={ask}
        />
      </View>
    </Screen>
  );
}

function BirthYear() {
  const theme = useTheme();
  const [year, setYear] = useState('');
  const [askBirthday, setAskBirthday] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function submit(hadBirthday: boolean | null) {
    if (busy) return;
    const result = bandFromBirthYear(Number(year), new Date(), hadBirthday);
    if (result === null) {
      setProblem(birthYearProblem(year, new Date()));
      return;
    }
    if (result === 'ask_birthday') {
      setAskBirthday(true);
      return;
    }
    setBusy(true);
    if (!(await save(result))) setBusy(false);
  }

  return (
    <Screen underHeader testID="age-screen">
      <Intro />
      <ThemedText type="default" style={styles.body}>
        What year were you born?
      </ThemedText>
      <TextInput
        value={year}
        onChangeText={(t) => {
          setYear(t.replace(/[^0-9]/g, '').slice(0, 4));
          setAskBirthday(false);
          setProblem(null);
        }}
        keyboardType="number-pad"
        placeholder="Year"
        placeholderTextColor={theme.textSecondary}
        accessibilityLabel="Birth year"
        testID="age-year"
        style={[styles.input, { color: theme.text, borderColor: theme.drawing }]}
      />
      <ThemedText type="caption" themeColor="textSecondary" style={styles.body}>
        Only the age range is saved, never the year. You cannot raise it later from the app.
      </ThemedText>
      {problem ? (
        <ThemedText type="small" style={{ color: theme.accent, marginTop: Spacing.two }}>
          {problem}
        </ThemedText>
      ) : null}
      <View style={styles.actions}>
        {askBirthday ? (
          <>
            <ThemedText type="default">Have you had your birthday this year?</ThemedText>
            <View style={styles.row}>
              <TextButton label="Yes" testID="age-birthday-yes" onPress={() => submit(true)} />
              <TextButton label="Not yet" testID="age-birthday-no" onPress={() => submit(false)} />
            </View>
          </>
        ) : (
          <PrimaryButton label={busy ? 'Saving' : 'Continue'} testID="age-continue" onPress={() => submit(null)} />
        )}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  body: { marginTop: Spacing.three },
  input: {
    fontFamily: BrandFonts.display,
    fontSize: 28,
    lineHeight: 36,
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingVertical: Spacing.two,
    marginTop: Spacing.two,
    width: 140,
  },
  actions: { marginTop: Spacing.five, gap: Spacing.two, alignItems: 'flex-start' },
  row: { flexDirection: 'row', gap: Spacing.four },
});
