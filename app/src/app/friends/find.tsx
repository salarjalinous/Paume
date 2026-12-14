import { useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { TextButton } from '@/components/ui/button';
import { Screen } from '@/components/ui/screen';
import { BrandFonts, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { normalizeUsername } from '@/lib/auth/username';
import { findUser, openSafetySheet, requestFollow } from '@/lib/social/api';

const RELATION: Record<string, string> = {
  pending: 'Requested. They will see it in their requests.',
  accepted: 'You follow them.',
};

/** Find a friend by their exact username. No browsing or suggestions, by design. */
export default function FindFriendsScreen() {
  const theme = useTheme();
  const [query, setQuery] = useState('');
  const [result, setResult] = useState<{ username: string; relation: string } | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function search() {
    const name = normalizeUsername(query);
    if (!name || busy) return;
    setBusy(true);
    setError(null);
    try {
      setResult(await findUser(name));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Search failed.');
    } finally {
      setBusy(false);
    }
  }

  async function follow() {
    if (!result) return;
    try {
      const relation = await requestFollow(result.username);
      setResult({ ...result, relation });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Request failed.');
    }
  }

  return (
    <Screen underHeader testID="find-friends-screen">
      <ThemedText type="default">
        Type the exact username of a friend. Paume has no suggestions or people search.
      </ThemedText>
      <TextInput
        value={query}
        onChangeText={setQuery}
        onSubmitEditing={search}
        placeholder="username"
        placeholderTextColor={theme.textSecondary}
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="search"
        accessibilityLabel="Username"
        testID="find-input"
        style={[styles.input, { color: theme.text, borderColor: theme.drawing }]}
      />
      <TextButton label={busy ? 'Looking' : 'Find'} onPress={search} testID="find-submit" />
      {error ? (
        <ThemedText type="small" style={{ color: theme.accent }}>
          {error}
        </ThemedText>
      ) : null}
      {result === null ? (
        <ThemedText type="default" testID="find-none">
          No one by that username.
        </ThemedText>
      ) : result ? (
        <View style={styles.result} testID="find-result">
          <ThemedText type="smallBold">{result.username}</ThemedText>
          <TextButton
            label="Report or block"
            testID="find-safety"
            onPress={() => openSafetySheet({ username: result.username }, () => setResult(null))}
          />
          {result.relation === 'none' ? (
            <TextButton label="Ask to follow" onPress={follow} testID="find-follow" />
          ) : (
            <ThemedText type="caption" themeColor="textSecondary">
              {RELATION[result.relation]}
            </ThemedText>
          )}
        </View>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  input: {
    fontFamily: BrandFonts.display,
    fontSize: 26,
    lineHeight: 34,
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingVertical: Spacing.two,
    marginTop: Spacing.four,
  },
  result: { marginTop: Spacing.four, gap: Spacing.one },
});
