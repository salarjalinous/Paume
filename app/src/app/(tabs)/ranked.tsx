import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { CourtPair } from '@/components/illustrations/drawings';
import { Sketch } from '@/components/illustrations/sketch';
import { ThemedText } from '@/components/themed-text';
import { EmptyState } from '@/components/ui/empty-state';
import { LinkRow } from '@/components/ui/link-row';
import { Screen } from '@/components/ui/screen';
import { Section } from '@/components/ui/section';
import { Spacing } from '@/constants/theme';
import { useCourts } from '@/hooks/use-courts';
import { markerSurface } from '@/lib/courts/geojson';
import { courtHref } from '@/lib/navigation';
import { useRefreshOnFocus } from '@/lib/data/use-refresh';
import { loadTopCourts, type TopCourt } from '@/lib/ranking/top';
import { useMyRanking } from '@/lib/ranking/use-my-ranking';

/**
 * Ranked: your own list of courts, best first, and the players' top courts
 * (docs/specs/ranking.md). Scores show only with 10 players or more, always beside
 * that count (Rule 2). Your list is private to you.
 */
export default function RankedScreen() {
  // Your list follows saves and sign-out (topic `ranking`); signed out it is empty.
  useRefreshOnFocus(['ranking']);
  const mine = useMyRanking();
  const [top, setTop] = useState<TopCourt[] | null>(null);
  const courts = useCourts(mine ?? []);

  useFocusEffect(
    useCallback(() => {
      let live = true;
      loadTopCourts().then((rows) => live && setTop(rows));
      return () => {
        live = false;
      };
    }, []),
  );

  return (
    <Screen title="Ranked" testID="ranked-screen">
      <Section rule={false} title="Your list" testID="ranked-mine">
        {mine && mine.length ? (
          <View style={styles.rows}>
            {mine.map((id, i) => {
              const court = courts.get(id);
              return (
                <LinkRow
                  key={id}
                  href={courtHref(id)}
                  surface={court ? markerSurface(court.surfaces) : null}
                  title={`${i + 1}. ${court?.name ?? 'A court you played'}`}
                  subtitle={court?.borough ?? null}
                />
              );
            })}
          </View>
        ) : mine ? (
          <EmptyState
            testID="ranked-mine-empty"
            art={<CourtPair />}
            body="After you check in, Paume asks which of two courts you liked more. Your answers build this list, best first."
            action={{ label: 'Find a court', onPress: () => router.navigate('/') }}
          />
        ) : null}
      </Section>

      <Section title="Players' top courts" testID="ranked-top">
        {top && top.length ? (
          <View style={styles.rows}>
            {top.map((c, i) => (
              <LinkRow
                key={c.courtId}
                href={courtHref(c.courtId)}
                surface={markerSurface(c.surfaces)}
                title={`${i + 1}. ${c.name}`}
                subtitle={[`${c.score.toFixed(1)} from ${c.players} players`, c.borough].filter(Boolean).join(', ')}
              />
            ))}
          </View>
        ) : top ? (
          <View style={styles.topEmpty}>
            {/* A hopper filling one ball at a time, as scores wait for 10 players. CourtPair carries the
                screen alone when your list is empty too. */}
            {mine && mine.length ? <Sketch name="ball-hopper" size="small" testID="ranked-top-hopper" /> : null}
            <ThemedText type="caption" themeColor="textSecondary" testID="ranked-top-empty">
              A court gets a players&apos; score once 10 players have ranked it. Scores update every night.
            </ThemedText>
          </View>
        ) : null}
      </Section>
    </Screen>
  );
}

const styles = StyleSheet.create({
  rows: { gap: Spacing.three },
  topEmpty: { gap: Spacing.three },
});
