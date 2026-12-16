import { useMemo } from 'react';
import { StyleSheet } from 'react-native';

import { GuideLinks } from '@/components/guides/guide-links';
import { ThemedText } from '@/components/themed-text';
import { TextButton } from '@/components/ui/button';
import { Screen } from '@/components/ui/screen';
import { Spacing } from '@/constants/theme';
import { useGuideCourts } from '@/hooks/use-guides';
import { buildGuides } from '@/lib/guides/guides';

/**
 * Winter guides (docs/specs/guides.md), opened from Home under "Play this week" and from
 * the map's list. Each row says what the live catalog holds right now.
 */
export default function GuidesScreen() {
  const { data, error, reload } = useGuideCourts();
  const guides = useMemo(() => (data ? buildGuides(data.courts, new Date()) : undefined), [data]);
  return (
    <Screen underHeader testID="guides-screen">
      <ThemedText type="small" themeColor="textSecondary" style={styles.intro}>
        Short lists for playing in New York this winter, built from the court catalog each time you open them.
      </ThemedText>
      <GuideLinks guides={guides} testID="guides-list" />
      {error ? (
        <>
          <ThemedText type="caption" themeColor="textSecondary" style={styles.after} testID="guides-error">
            Could not load the catalog. The guides open once it loads.
          </ThemedText>
          <TextButton label="Try again" onPress={reload} testID="guides-retry" />
        </>
      ) : null}
      {data?.source === 'sample' ? (
        <ThemedText type="caption" themeColor="textSecondary" style={styles.after}>
          Example courts in this preview build, not the live catalog
        </ThemedText>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  intro: { marginBottom: Spacing.four },
  after: { marginTop: Spacing.three },
});
