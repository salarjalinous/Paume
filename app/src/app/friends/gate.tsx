import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useState } from 'react';
import { Alert, Linking, StyleSheet, TextInput, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { PrimaryButton, TextButton } from '@/components/ui/button';
import { Screen } from '@/components/ui/screen';
import { Section } from '@/components/ui/section';
import { BrandFonts, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { askDeviceAgeBand, bandFromBirthYear, birthYearProblem, declaredAgeRangeSupported } from '@/lib/age/declared-range';
import { AccountDeletionHeld, deleteAccount, signOut } from '@/lib/auth/profile';
import { friendInviteHref } from '@/lib/navigation';
import { acceptTerms, setAgeBand, UNDER_13_MESSAGE, useSocialGate, type AgeBand } from '@/lib/social/api';
import { COMMUNITY_RULES } from '@/lib/social/rules';
/** Where the player was headed when the gate opened (the first follow, invite or hit). */
const NEXT: Record<string, Href> = {
  invite: friendInviteHref,
  find: '/friends/find' as Href,
};

/**
 * One gate before the first social action (docs/specs/social-safety.md section 2): the 18+
 * age check, opened by the first follow, invite or hit, never at launch. The terms are agreed
 * at sign-in (lib/legal/terms.ts), so the gate shows the community rules as a reminder and asks
 * for agreement only when the current terms version is not on the profile yet. The server
 * still enforces both (social_eligible): the age band is saved first, and the terms only when
 * the band is 18 and over. On iOS 26+ only Apple's
 * Declared Age Range can unlock it; declining offers a retry, never a self-declared "yes"
 * (threat review T2). Elsewhere the app asks a neutral birth year, worked out on the device.
 */
export default function SocialGateScreen() {
  const { next } = useLocalSearchParams<{ next?: string }>();
  const { gate, termsAccepted, reload } = useSocialGate();
  const theme = useTheme();
  const apple = declaredAgeRangeSupported();
  const [busy, setBusy] = useState(false);
  const [declined, setDeclined] = useState(false);
  const [year, setYear] = useState('');
  const [askBirthday, setAskBirthday] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [minor, setMinor] = useState(false);

  // The age step shows until a band is saved; a player whose terms lapsed sees the terms only.
  const needAge = gate === undefined || gate === 'needs_age';
  // Agreed at sign-in in the normal case; asked here only when the current version is missing.
  const askTerms = termsAccepted !== true;

  function done() {
    const to = next ? NEXT[next] : undefined;
    if (to) router.replace(to);
    else router.back();
  }

  /**
   * Under 13: the server already queued the account for deletion (set_age_band); the app asks
   * for it now and signs out. If the call fails, the queue finishes it within minutes.
   */
  async function deleteUnder13() {
    let message = UNDER_13_MESSAGE;
    try {
      await deleteAccount();
    } catch (e) {
      if (e instanceof AccountDeletionHeld) message = e.message;
      await signOut().catch(() => undefined);
    }
    Alert.alert('Paume is for people 13 and over', message);
    router.dismissAll();
  }

  async function finish(band: AgeBand | null) {
    try {
      if (band === 'under_13') {
        await setAgeBand(band);
        await deleteUnder13();
        return;
      }
      if (band) {
        await setAgeBand(band);
        if (band !== '18_plus') {
          setMinor(true);
          await reload();
          return;
        }
      }
      if (askTerms) await acceptTerms();
      done();
    } catch (e) {
      Alert.alert('That did not save', e instanceof Error ? e.message : undefined);
    }
  }

  async function submit(hadBirthday: boolean | null = null) {
    if (busy) return;
    if (!needAge) {
      setBusy(true);
      await finish(null);
      setBusy(false);
      return;
    }
    if (apple) {
      setBusy(true);
      const band = await askDeviceAgeBand();
      if (band === 'unavailable') {
        setDeclined(true);
        setBusy(false);
        return;
      }
      await finish(band);
      setBusy(false);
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
    setBusy(true);
    await finish(result);
    setBusy(false);
  }

  if (minor || gate === 'under_18') {
    return (
      <Screen underHeader testID="gate-under-18">
        <ThemedText type="title" accessibilityRole="header">
          Friends is for adults
        </ThemedText>
        <ThemedText type="default" style={styles.body}>
          Friends shares where people have played, so it is for people 18 and over for now. Everything else in Paume is
          yours: check-ins, your record, streaks, and Stadium.
        </ThemedText>
        <View style={styles.actions}>
          <TextButton label="Back" onPress={() => router.back()} />
        </View>
      </Screen>
    );
  }

  if (gate === 'needs_username' || gate === 'suspended') {
    return (
      <Screen underHeader testID="gate-other">
        <ThemedText type="default">
          {gate === 'suspended'
            ? 'Friends is paused on your account after a report. To ask for a review, email hello@playpaume.com.'
            : 'Choose a username first. It is the only name friends see.'}
        </ThemedText>
        {gate === 'needs_username' ? (
          <View style={styles.actions}>
            <PrimaryButton label="Choose a username" onPress={() => router.replace('/choose-username')} />
          </View>
        ) : null}
      </Screen>
    );
  }

  const label = busy
    ? 'Saving'
    : !needAge
      ? 'I agree'
      : apple
        ? declined
          ? 'Try again'
          : askTerms
            ? 'Share my age range and agree'
            : 'Share my age range'
        : askTerms
          ? 'Agree and continue'
          : 'Continue';

  return (
    <Screen underHeader testID="gate-screen">
      <ThemedText type="title" accessibilityRole="header">
        Before you add friends
      </ThemedText>
      <ThemedText type="default" style={styles.body}>
        Friends you approve see where you played two days later, by court and day. So Friends is for people 18 and over,
        and everyone {askTerms ? 'agrees to' : 'follows'} the same few rules.
      </ThemedText>

      {needAge ? (
        <Section title="Your age" testID="gate-age">
          {apple ? (
            <ThemedText type="caption" themeColor="textSecondary">
              {declined
                ? 'Friends needs your iPhone to share an age range. You can try again whenever you like.'
                : 'Your iPhone shares an age range only, never your birthday.'}
            </ThemedText>
          ) : (
            <>
              <ThemedText type="default">What year were you born?</ThemedText>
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
              <ThemedText type="caption" themeColor="textSecondary">
                Only the age range is saved, never the year. You cannot raise it later from the app.
              </ThemedText>
              {problem ? (
                <ThemedText type="small" style={{ color: theme.accent }} testID="age-problem">
                  {problem}
                </ThemedText>
              ) : null}
            </>
          )}
        </Section>
      ) : null}

      <Section title={askTerms ? 'Community terms' : 'Community rules'} testID={askTerms ? 'gate-terms' : 'gate-rules'}>
        <View style={styles.rules}>
          {COMMUNITY_RULES.map((r) => (
            <ThemedText key={r} type="default">
              {r}
            </ThemedText>
          ))}
        </View>
        <TextButton label="Read the full terms" onPress={() => Linking.openURL('https://playpaume.com/terms')} />
      </Section>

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
          <PrimaryButton label={label} testID="gate-continue" onPress={() => submit()} />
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
    width: 140,
  },
  rules: { gap: Spacing.three },
  actions: { marginTop: Spacing.five, gap: Spacing.two, alignItems: 'flex-start' },
  row: { flexDirection: 'row', gap: Spacing.four },
});
