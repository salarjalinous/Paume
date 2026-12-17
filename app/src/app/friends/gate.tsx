import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useState } from 'react';
import { Alert, Linking, StyleSheet, View } from 'react-native';

import { AgeFields, BirthdayQuestion, useAgeQuestion } from '@/components/age/age-question';
import { ThemedText } from '@/components/themed-text';
import { PrimaryButton, TextButton } from '@/components/ui/button';
import { Screen } from '@/components/ui/screen';
import { Section } from '@/components/ui/section';
import { Spacing } from '@/constants/theme';
import { deleteUnder13Account } from '@/lib/age/under-13';
import { friendInviteHref } from '@/lib/navigation';
import { acceptTerms, setAgeBand, useSocialGate, type AgeBand } from '@/lib/social/api';
import { COMMUNITY_RULES } from '@/lib/social/rules';
/** Where the player was headed when the gate opened (the first follow, invite or hit). */
const NEXT: Record<string, Href> = {
  invite: friendInviteHref,
  find: '/friends/find' as Href,
};

/**
 * One gate before the first social action (docs/specs/social-safety.md section 2): the 18+
 * age check, opened by the first follow, invite or hit, never at launch. Since 2026-12-17 the
 * age is asked once at sign-up (app/age.tsx), so this asks it only for an account that has not
 * answered yet (iOS 26+ users who declined Apple's prompt there). The terms are agreed at
 * sign-in (lib/legal/terms.ts), so the gate shows the community rules as a reminder and asks
 * for agreement only when the current terms version is not on the profile yet. The server
 * still enforces both (social_eligible): the age band is saved first, and the terms only when
 * the band is 18 and over. The age question itself is shared (components/age/age-question.tsx).
 */
export default function SocialGateScreen() {
  const { next } = useLocalSearchParams<{ next?: string }>();
  const { gate, termsAccepted, reload } = useSocialGate();
  const [minor, setMinor] = useState(false);
  const q = useAgeQuestion((band) => finish(band));

  // The age step shows until a band is saved; a player whose terms lapsed sees the terms only.
  const needAge = gate === undefined || gate === 'needs_age';
  // Agreed at sign-in in the normal case; asked here only when the current version is missing.
  const askTerms = termsAccepted !== true;

  function done() {
    const to = next ? NEXT[next] : undefined;
    if (to) router.replace(to);
    else router.back();
  }

  async function finish(band: AgeBand | null) {
    try {
      if (band === 'under_13') {
        await setAgeBand(band);
        await deleteUnder13Account();
        router.dismissAll();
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

  async function submit() {
    if (!needAge) await q.run(() => finish(null));
    else await q.submit();
  }

  if (minor || gate === 'under_18') {
    return (
      <Screen underHeader testID="gate-under-18">
        <ThemedText type="title" accessibilityRole="header">
          Friends is for adults
        </ThemedText>
        <ThemedText type="default" style={styles.body}>
          Friends shares where people have played, so it is for people 18 and over. Everything else in Paume is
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

  const label = q.busy
    ? 'Saving'
    : !needAge
      ? 'I agree'
      : q.apple
        ? q.declined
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
          <AgeFields
            q={q}
            appleNote="Your iPhone shares an age range only, never your birthday."
            appleDeclinedNote="Friends needs your iPhone to share an age range. You can try again whenever you like."
          />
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
        {q.askBirthday ? (
          <BirthdayQuestion q={q} />
        ) : (
          <PrimaryButton label={label} testID="gate-continue" onPress={submit} />
        )}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  body: { marginTop: Spacing.three },
  rules: { gap: Spacing.three },
  actions: { marginTop: Spacing.five, gap: Spacing.two, alignItems: 'flex-start' },
});
