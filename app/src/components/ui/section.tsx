import type { Href } from 'expo-router';
import { Link } from 'expo-router';
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Spacing } from '@/constants/theme';

/** A page section: heading with an optional "See all", then content. Spacing groups it; no dividers. */
export function Section({
  title,
  seeAll,
  note,
  children,
  testID,
}: {
  title: string;
  seeAll?: Href;
  /** Quiet line under the content, e.g. "Sample" while accounts are not live. */
  note?: string;
  children: ReactNode;
  testID?: string;
}) {
  return (
    <View style={styles.section} testID={testID}>
      <View style={styles.header}>
        <ThemedText type="heading" accessibilityRole="header">
          {title}
        </ThemedText>
        {seeAll ? (
          <Link href={seeAll} style={styles.seeAll}>
            <ThemedText type="small" themeColor="textSecondary">
              See all
            </ThemedText>
          </Link>
        ) : null}
      </View>
      <View style={styles.body}>{children}</View>
      {note ? (
        <ThemedText type="caption" themeColor="textSecondary" style={styles.note}>
          {note}
        </ThemedText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { marginTop: 52 },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' },
  seeAll: { paddingVertical: Spacing.one, paddingLeft: Spacing.three },
  body: { marginTop: Spacing.three },
  note: { marginTop: Spacing.two },
});
