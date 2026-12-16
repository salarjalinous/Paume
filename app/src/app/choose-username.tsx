import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ThemedText } from '@/components/themed-text';
import { BrandFonts, Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { track } from '@/lib/analytics';
import { saveUsername, usernameAvailable } from '@/lib/auth/profile';
import { useSession } from '@/lib/auth/session';
import { normalizeUsername, usernameProblem } from '@/lib/auth/username';
import { formatStamp } from '@/lib/checkin/stamp';
import { resumeAfterAccountStep } from '@/lib/navigation';

/** First-run username. It signs every stamp, so the preview shows exactly that. */
export default function ChooseUsernameScreen() {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const session = useSession();
  const { next, courtId, code } = useLocalSearchParams<{ next?: string; courtId?: string; code?: string }>();
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const clean = normalizeUsername(name);
  const problem = name ? usernameProblem(name) : null;

  async function save() {
    if (!session || usernameProblem(name)) return;
    setBusy(true);
    setError(null);
    try {
      if (!(await usernameAvailable(clean)) || (await saveUsername(session.user.id, clean)) === 'taken') {
        setError('That name is taken. Try another.');
        return;
      }
      // Signed in and named: onboarding is done. No name, no account id (docs/analytics.md).
      track('onboarding_completed', {});
      // From the check-in flow: straight back to it. Otherwise close, as before.
      if (!resumeAfterAccountStep({ next, courtId, code })) router.dismissAll();
    } catch {
      setError('Could not save. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={[styles.fill, { backgroundColor: theme.background, paddingTop: insets.top + Spacing.five }]}>
      <ThemedText type="title">Your name on the stamp</ThemedText>
      <TextInput
        value={name}
        onChangeText={setName}
        autoCapitalize="none"
        autoCorrect={false}
        autoFocus
        maxLength={20}
        placeholder="username"
        placeholderTextColor={theme.textSecondary}
        style={[styles.input, { color: theme.text, borderColor: theme.drawing }]}
        onSubmitEditing={save}
      />
      <ThemedText
        type="small"
        themeColor={problem || error ? undefined : 'textSecondary'}
        style={problem || error ? { color: theme.accent } : undefined}>
        {error ?? problem ?? 'Letters, numbers, and underscores. Shown on your check-ins.'}
      </ThemedText>
      {clean && !problem ? (
        <ThemedText themeColor="textSecondary" style={styles.preview}>
          {formatStamp(clean, '2027-01-14', 'Central Park Tennis Center')}
        </ThemedText>
      ) : null}
      <Pressable
        onPress={save}
        disabled={busy || !!usernameProblem(name)}
        accessibilityRole="button"
        style={[styles.button, { backgroundColor: theme.accent, opacity: busy || usernameProblem(name) ? 0.35 : 1 }]}>
        <Text style={[styles.buttonText, { color: theme.onAccent }]}>{busy ? 'Saving' : 'Continue'}</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, paddingHorizontal: Spacing.gutter, gap: Spacing.three },
  input: {
    fontFamily: BrandFonts.display,
    fontSize: 28,
    lineHeight: 36,
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingVertical: Spacing.two,
  },
  preview: { fontFamily: BrandFonts.displayRegular, fontSize: 17 },
  button: {
    alignSelf: 'flex-start',
    paddingHorizontal: Spacing.four,
    paddingVertical: Spacing.two + 4,
    borderRadius: Radius.control,
    marginTop: Spacing.two,
  },
  buttonText: { fontFamily: BrandFonts.uiSemiBold, fontSize: 15 },
});
