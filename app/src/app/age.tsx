import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useState } from 'react';
import { Alert, StyleSheet, View } from 'react-native';

import { AgeFields, BirthdayQuestion, useAgeQuestion } from '@/components/age/age-question';
import { ThemedText } from '@/components/themed-text';
import { PrimaryButton, TextButton } from '@/components/ui/button';
import { Screen } from '@/components/ui/screen';
import { Section } from '@/components/ui/section';
import { Spacing } from '@/constants/theme';
import { noteAgeSkipped } from '@/lib/age/asked';
import { deleteUnder13Account } from '@/lib/age/under-13';
import { signOut } from '@/lib/auth/profile';
import { useSession } from '@/lib/auth/session';
import { accountStepParams, resumeAfterAccountStep } from '@/lib/navigation';
import { setAgeBand, type AgeBand } from '@/lib/social/api';

/**
 * The age, asked once (founder decision 2026-12-17: 13+ app, 18+ for Friends, hits and tips;
 * docs/specs/auth.md, Age). Opened right after the first sign-in, before the username, and on
 * the next launch for an account that has not answered (components/legal/terms-check.tsx). The
 * question is shared with the Friends gate (components/age/age-question.tsx) and saved with
 * set_age_band, so it can only go down later.
 *
 * - Under 13: the account is deleted and the phone signs out (the server queued it already).
 * - 13 to 17: the account stays; Friends, hits and tips stay closed, with no analytics and no
 *   streak reminders. A short note says so.
 * - 18 and over: on to the username, the terms update, or wherever the person was going.
 *
 * Params: `username=1` when the username step comes next, `then=terms` when the launch check
 * also found a newer terms version, plus the account step params (next, courtId, code).
 */
export default function AgeScreen() {
  const params = useLocalSearchParams<{ next?: string; courtId?: string; code?: string; username?: string; then?: string }>();
  const session = useSession();
  const [teen, setTeen] = useState(false);
  const q = useAgeQuestion(save);

  function proceed() {
    const step = { next: params.next, courtId: params.courtId, code: params.code };
    if (params.username === '1') {
      router.replace({ pathname: '/choose-username', params: accountStepParams(step) } as unknown as Href);
    } else if (params.then === 'terms') {
      router.replace('/terms-update' as Href);
    } else if (!resumeAfterAccountStep(step)) {
      router.back();
    }
  }

  async function save(band: AgeBand) {
    try {
      await setAgeBand(band);
    } catch (e) {
      Alert.alert('That did not save', e instanceof Error ? e.message : 'Check your connection and try again.');
      return;
    }
    if (band === 'under_13') {
      await deleteUnder13Account();
      router.dismissAll();
      return;
    }
    if (band === '13_17') {
      setTeen(true);
      return;
    }
    proceed();
  }

  async function notNow() {
    if (session) await noteAgeSkipped(session.user.id);
    proceed();
  }

  async function leave() {
    await signOut().catch(() => undefined);
    router.dismissAll();
  }

  if (teen) {
    return (
      <Screen underHeader testID="age-teen">
        <ThemedText type="title" accessibilityRole="header">
          You are all set
        </ThemedText>
        <ThemedText type="default" style={styles.body}>
          Check in, rate and rank courts, keep your Stadium and your passport. Friends, hits and tips are for people 18
          and over. For players under 18, Paume runs no analytics and sends no streak reminders.
        </ThemedText>
        <View style={styles.actions}>
          <PrimaryButton label="Continue" testID="age-teen-continue" onPress={proceed} />
        </View>
      </Screen>
    );
  }

  const label = q.busy ? 'Saving' : q.apple ? (q.declined ? 'Try again' : 'Share my age range') : 'Continue';

  return (
    <Screen underHeader testID="age-screen">
      <ThemedText type="title" accessibilityRole="header">
        Your age
      </ThemedText>
      <ThemedText type="default" style={styles.body}>
        Paume is for people 13 and over. Friends, hits and tips are for people 18 and over. We keep an age range, never
        your birthday.
      </ThemedText>

      <Section title="How old are you?" testID="age-question">
        <AgeFields
          q={q}
          appleNote="Your iPhone shares an age range only, never your birthday."
          appleDeclinedNote="Your iPhone did not share an age range. Try again, or skip for now: Friends, hits and tips then stay closed until it does."
        />
      </Section>

      <View style={styles.actions}>
        {q.askBirthday ? (
          <BirthdayQuestion q={q} />
        ) : (
          <PrimaryButton label={label} testID="age-continue" onPress={() => q.submit()} />
        )}
        {q.apple && q.declined ? <TextButton label="Not now" testID="age-not-now" onPress={notNow} /> : null}
        <TextButton label="Sign out" testID="age-sign-out" onPress={leave} />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  body: { marginTop: Spacing.three },
  actions: { marginTop: Spacing.five, gap: Spacing.two, alignItems: 'flex-start' },
});
