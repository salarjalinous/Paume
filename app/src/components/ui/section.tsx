import type { Href } from 'expo-router';
import { Link } from 'expo-router';
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Spacing } from '@/constants/theme';

import { ChalkLine } from './chalk-line';

/**
 * A page section: a chalk court line (founder ask 2026-12-16: section the page, not just
 * space it), the heading with an optional "See all", then content. `gap` spaces the
 * content's own children. The first section right under a page title leaves the line out
 * (`rule={false}`): the title already opens the page.
 */
export function Section({
  title,
  seeAll,
  note,
  gap,
  rule = true,
  children,
  testID,
}: {
  title: string;
  seeAll?: Href;
  /** Quiet line under the content, e.g. "Sample" while accounts are not live. */
  note?: string;
  gap?: number;
  rule?: boolean;
  children: ReactNode;
  testID?: string;
}) {
  return (
    <View style={rule ? styles.section : styles.first} testID={testID}>
      {rule ? <ChalkLine testID={testID ? `${testID}-chalk` : undefined} /> : null}
      <View style={[styles.header, !rule && styles.headerFirst]}>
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
      <View style={[styles.body, gap ? { gap } : null]}>{children}</View>
      {note ? (
        <ThemedText type="caption" themeColor="textSecondary" style={styles.note}>
          {note}
        </ThemedText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { marginTop: Spacing.five + Spacing.two },
  first: { marginTop: 48 },
  header: { marginTop: Spacing.four, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' },
  headerFirst: { marginTop: 0 },
  seeAll: { paddingVertical: Spacing.one, paddingLeft: Spacing.three },
  body: { marginTop: Spacing.three },
  note: { marginTop: Spacing.two },
});
