import * as AppleAuthentication from 'expo-apple-authentication';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Linking, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { BallDrawing } from '@/components/illustrations/drawings';
import { ThemedText } from '@/components/themed-text';
import { BrandFonts, Radius, Spacing } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { useTheme } from '@/hooks/use-theme';
import { ageSkipped } from '@/lib/age/asked';
import { signInWithApple, type SignInResult } from '@/lib/auth/apple';
import { signInWithGoogle } from '@/lib/auth/google';
import { PRIVACY_URL, TERMS_URL } from '@/lib/legal/links';
import { recordTermsAtSignIn } from '@/lib/legal/terms';
import { accountStepParams, resumeAfterAccountStep } from '@/lib/navigation';
import { getSupabase } from '@/lib/supabase';

/**
 * Sign in with Apple (iPhone) or Google (iPhone and Android). Decided
 * 2026-12-13 (Apple and Google only) and 2026-12-14 (Google on iPhone too).
 * After sign-in, an account with no age band answers its age once (app/age.tsx, founder decision
 * 2026-12-17), then a new user picks a username for the stamp. The line under the buttons links
 * the terms and privacy policy; after a successful sign-in the app records agreement to the
 * current terms version on the profile (recordTermsAtSignIn, founder approval 2026-12-16).
 */
export default function SignInScreen() {
  const { next, courtId, code } = useLocalSearchParams<{ next?: string; courtId?: string; code?: string }>();
  const theme = useTheme();
  const scheme = useColorScheme();
  const insets = useSafeAreaInsets();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function run(signIn: () => Promise<SignInResult>) {
    setError(null);
    setBusy(true);
    try {
      if ((await signIn()) === 'canceled') return;
      const user = (await getSupabase()!.auth.getUser()).data.user;
      // The person just tapped Continue under "By continuing, you agree to...".
      await recordTermsAtSignIn(user!.id);
      const { data } = await getSupabase()!.from('profiles').select('username, age_band').eq('id', user!.id).maybeSingle();
      const step = accountStepParams({ next, courtId, code });
      // The age comes first, once (app/age.tsx): an under-13 account goes before it picks a name.
      if (data && !data.age_band && !(await ageSkipped(user!.id)))
        router.replace({ pathname: '/age', params: { ...step, ...(data.username ? {} : { username: '1' }) } } as never);
      else if (!data?.username) router.replace({ pathname: '/choose-username', params: step });
      else if (!resumeAfterAccountStep({ next, courtId, code })) router.back();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Sign-in failed. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <View
      style={[
        styles.fill,
        {
          backgroundColor: theme.background,
          paddingTop: insets.top + Spacing.six,
          paddingBottom: insets.bottom + Spacing.four,
        },
      ]}>
      <View style={styles.top}>
        <BallDrawing size={44} />
        <Text style={[styles.word, { color: theme.text }]} accessibilityRole="header">
          Paume
        </Text>
        <ThemedText themeColor="textSecondary" style={styles.lede}>
          Sign in to keep every court you play. Other people see your username and only what you choose to share.
        </ThemedText>
      </View>
      <View style={styles.bottom}>
        {Platform.OS === 'ios' ? (
          <AppleAuthentication.AppleAuthenticationButton
            buttonType={AppleAuthentication.AppleAuthenticationButtonType.CONTINUE}
            buttonStyle={
              scheme === 'dark'
                ? AppleAuthentication.AppleAuthenticationButtonStyle.WHITE
                : AppleAuthentication.AppleAuthenticationButtonStyle.BLACK
            }
            cornerRadius={Radius.control}
            style={[styles.apple, busy && { opacity: 0.5 }]}
            onPress={busy ? () => {} : () => run(signInWithApple)}
          />
        ) : null}
        <Pressable
          onPress={() => run(signInWithGoogle)}
          disabled={busy}
          accessibilityRole="button"
          accessibilityLabel="Continue with Google"
          style={({ pressed }) => [
            styles.google,
            { backgroundColor: theme.backgroundElement, opacity: busy ? 0.5 : pressed ? 0.8 : 1 },
          ]}>
          <Text style={[styles.googleText, { color: theme.text }]}>Continue with Google</Text>
        </Pressable>
        {error ? <ThemedText style={{ color: theme.accent }}>{error}</ThemedText> : null}
        <ThemedText type="caption" themeColor="textSecondary" style={styles.agree} testID="sign-in-agree">
          By continuing, you agree to the{' '}
          <Text
            accessibilityRole="link"
            onPress={() => Linking.openURL(TERMS_URL)}
            style={styles.link}
            testID="sign-in-terms">
            Terms of use
          </Text>{' '}
          and the{' '}
          <Text
            accessibilityRole="link"
            onPress={() => Linking.openURL(PRIVACY_URL)}
            style={styles.link}
            testID="sign-in-privacy">
            Privacy policy
          </Text>
          .
        </ThemedText>
        <Pressable onPress={() => router.back()} accessibilityRole="button" style={styles.later}>
          <ThemedText type="link" themeColor="textSecondary">
            Not now
          </ThemedText>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, paddingHorizontal: Spacing.gutter, justifyContent: 'space-between' },
  top: { gap: Spacing.three },
  word: { fontFamily: BrandFonts.display, fontSize: 56, lineHeight: 64, marginTop: Spacing.two },
  lede: { fontSize: 17, lineHeight: 25, maxWidth: 320 },
  bottom: { gap: Spacing.three, alignItems: 'stretch' },
  apple: { height: 50, width: '100%' },
  google: { height: 50, borderRadius: Radius.control, alignItems: 'center', justifyContent: 'center' },
  googleText: { fontFamily: BrandFonts.uiSemiBold, fontSize: 17 },
  later: { alignSelf: 'center' },
  agree: { textAlign: 'center' },
  link: { textDecorationLine: 'underline' },
});
