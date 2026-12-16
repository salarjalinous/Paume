import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Alert, StyleSheet, View } from 'react-native';

import { CourtPair } from '@/components/illustrations/drawings';
import { Sketch } from '@/components/illustrations/sketch';
import { EditableRankRow, TopCourtRow } from '@/components/ranking/ranked-rows';
import { ThemedText } from '@/components/themed-text';
import { TextButton } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { LinkRow } from '@/components/ui/link-row';
import { Screen } from '@/components/ui/screen';
import { Section } from '@/components/ui/section';
import { Spacing } from '@/constants/theme';
import { useCourts } from '@/hooks/use-courts';
import { markerSurface } from '@/lib/courts/geojson';
import { isVisibleCourt } from '@/lib/courts/types';
import { courtHref, openRank, scoresHref } from '@/lib/navigation';
import { useRefreshOnFocus } from '@/lib/data/use-refresh';
import { moveRankedCourt, removeRankedCourt, type ListEdit } from '@/lib/ranking/store';
import { loadTopCourts, type TopCourt } from '@/lib/ranking/top';
import { useMyRanking } from '@/lib/ranking/use-my-ranking';
import { HOW_SCORES_WORK } from '@/lib/ratings/score-copy';

/**
 * Ranked: your own list of courts, best first, and the players' top courts
 * (docs/specs/ranking.md). Scores show only with 10 players or more, always beside
 * that count (Rule 2). Your list is private to you.
 *
 * Edit your list: move a court up or down, place it again with head-to-head picks, or take
 * it off. The server applies each edit (`move_ranked_court`, `remove_ranked_court`), keeps
 * the list contiguous and stores or withdraws the picks; scores stay server side (Rule 3).
 * In winter the top list grays out courts closed or out of season today and says so.
 */
export default function RankedScreen() {
  // Your list follows saves and sign-out (topic `ranking`); signed out it is empty.
  useRefreshOnFocus(['ranking']);
  const mine = useMyRanking();
  const [top, setTop] = useState<TopCourt[] | null>(null);
  const courts = useCourts([...(mine ?? []), ...(top ?? []).map((t) => t.courtId)]);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const nameOf = (id: string) => courts.get(id)?.name ?? 'A court you played';

  async function run(edit: () => Promise<ListEdit>) {
    setBusy(true);
    setMessage(null);
    const r = await edit();
    setBusy(false);
    if (!r.ok) setMessage(r.message);
  }
  const confirmRemove = (id: string) =>
    Alert.alert(
      `Take ${nameOf(id)} off your list?`,
      'Your head-to-head picks for it are withdrawn too. You can rank it again later.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Take it off', style: 'destructive', onPress: () => void run(() => removeRankedCourt(id)) },
      ],
    );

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
              const surface = court ? markerSurface(court.surfaces) : null;
              return editing ? (
                <EditableRankRow
                  key={id}
                  testID={`ranked-edit-${id}`}
                  rank={i + 1}
                  name={nameOf(id)}
                  surface={surface}
                  first={i === 0}
                  last={i === mine.length - 1}
                  busy={busy}
                  onMove={(steps) => void run(() => moveRankedCourt(id, steps))}
                  onRerank={() => openRank(id)}
                  onRemove={() => confirmRemove(id)}
                />
              ) : (
                <LinkRow
                  key={id}
                  href={courtHref(id)}
                  surface={surface}
                  title={`${i + 1}. ${court?.name ?? 'A court you played'}`}
                  subtitle={court?.borough ?? null}
                />
              );
            })}
            {message ? (
              <ThemedText type="caption" themeColor="textSecondary" accessibilityLiveRegion="polite" testID="ranked-edit-message">
                {message}
              </ThemedText>
            ) : null}
            <TextButton
              label={editing ? 'Done' : 'Edit your list'}
              onPress={() => {
                setEditing((e) => !e);
                setMessage(null);
              }}
              testID="ranked-edit-toggle"
            />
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
            {top
              // RLS already keeps private courts out of top_courts; the app filters again.
              .filter((c) => {
                const k = courts.get(c.courtId);
                return !k || isVisibleCourt(k);
              })
              .map((c, i) => (
                <TopCourtRow key={c.courtId} rank={i + 1} top={c} court={courts.get(c.courtId)} />
              ))}
            <TextButton label={HOW_SCORES_WORK} onPress={() => router.push(scoresHref)} testID="ranked-scores-help" />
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
