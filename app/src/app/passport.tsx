import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { PassportStamp } from '@/components/passport/passport-stamp';
import { ThemedText } from '@/components/themed-text';
import { EmptyState } from '@/components/ui/empty-state';
import { Screen } from '@/components/ui/screen';
import { Section } from '@/components/ui/section';
import { Spacing } from '@/constants/theme';
import { useMyRecord } from '@/lib/checkin/mine';
import type { Borough } from '@/lib/goals/goals';
import { loadPassportPlaces, pageCountLine, passportPages, passportSummary } from '@/lib/passport/passport';

/**
 * The NYC Court Passport (docs/specs/hit-log.md, "Court Passport"): a page per borough, a
 * stamp for each public, permit or pay and play place the player has played while it was open
 * and in season. Only the player sees it, and it earns no points.
 */
export default function PassportScreen() {
  const record = useMyRecord();
  const [places, setPlaces] = useState<Partial<Record<Borough, number>> | null>(null);

  useEffect(() => {
    let live = true;
    loadPassportPlaces()
      .then((p) => live && setPlaces(p))
      // Without the sizes, pages show the stamps alone.
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);

  if (record.mode === 'loading') {
    return (
      <Screen underHeader>
        <ActivityIndicator accessibilityLabel="Loading" />
      </Screen>
    );
  }
  if (record.mode === 'signed-out') {
    return (
      <Screen underHeader testID="passport-signed-out">
        <EmptyState
          title="NYC Court Passport"
          body="Sign in and check in where you play. Every public court in the five boroughs has a stamp."
          action={{ label: 'Sign in', onPress: () => router.push('/sign-in'), testID: 'passport-sign-in' }}
        />
      </Screen>
    );
  }

  const pages = passportPages(record.checkins, places);
  return (
    <Screen underHeader testID="passport-screen">
      <ThemedText type="title" accessibilityRole="header">
        NYC Court Passport
      </ThemedText>
      <ThemedText type="small" style={styles.summary} testID="passport-summary">
        {passportSummary(pages)}
      </ThemedText>
      <ThemedText type="caption" themeColor="textSecondary" style={styles.rules} testID="passport-rules">
        One stamp per place, from the first day you checked in there. Public, permit and pay and play courts count
        when they are open and in season. Members clubs and schools do not. Only you see it, and it earns no points.
      </ThemedText>
      {pages.map((p) => (
        <Section key={p.borough} title={p.borough} testID={`passport-page-${p.borough}`}>
          <ThemedText type="caption" themeColor="textSecondary" testID={`passport-count-${p.borough}`}>
            {pageCountLine(p)}
          </ThemedText>
          {p.stamps.length ? (
            <View style={styles.grid}>
              {p.stamps.map((s, i) => (
                <PassportStamp key={s.key} stamp={s} index={i} />
              ))}
            </View>
          ) : (
            <ThemedText type="small" themeColor="textSecondary" style={styles.empty}>
              No stamp here yet.
            </ThemedText>
          )}
        </Section>
      ))}
    </Screen>
  );
}

const styles = StyleSheet.create({
  summary: { marginTop: Spacing.two },
  rules: { marginTop: Spacing.two },
  grid: { flexDirection: 'row', flexWrap: 'wrap', marginTop: Spacing.two, marginHorizontal: -Spacing.two },
  empty: { marginTop: Spacing.two },
});
