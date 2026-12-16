import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { CourtGlyph } from '@/components/court/court-glyph';
import { Sketch } from '@/components/illustrations/sketch';
import { ThemedText } from '@/components/themed-text';
import { TextButton } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { BrandFonts, Radius, Spacing } from '@/constants/theme';
import { useCourts } from '@/hooks/use-courts';
import { useTheme } from '@/hooks/use-theme';
import { track } from '@/lib/analytics';
import { ensureCourts, findCourt } from '@/lib/courts/cache';
import { markerSurface } from '@/lib/courts/geojson';
import { courtSummary, type Court } from '@/lib/courts/types';
import {
  answer,
  comparisons,
  isDone,
  nextOpponent,
  placedAt,
  progress,
  resultList,
  skip,
  startInsertion,
  type Insertion,
  type Verdict,
} from '@/lib/ranking/insertion';
import { questionLine } from '@/lib/ranking/progress';
import { loadRanking, saveRanking } from '@/lib/ranking/store';

const UNNAMED = 'A court you played';

/**
 * Place a court in your personal list (docs/specs/ranking.md): "which did you like
 * more?" a few times, binary insertion, ties and skip allowed. Courts in the list are
 * loaded by id first; a court with no known name is never offered as a comparison.
 */
export default function RankScreen() {
  const { courtId } = useLocalSearchParams<{ courtId: string }>();
  const router = useRouter();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const [state, setState] = useState<Insertion | null>(null);
  const [offline, setOffline] = useState(false);
  const courts = useCourts(state ? [state.candidate, ...state.all] : [courtId]);
  const nameOf = (id: string) => courts.get(id)?.name ?? UNNAMED;

  useEffect(() => {
    let live = true;
    loadRanking().then(async (list) => {
      if (!courtId) return;
      try {
        await ensureCourts([...list, courtId]);
      } catch {
        // Without names nothing can be asked; do not place the court blind.
        if (live) setOffline(true);
        return;
      }
      // Only courts with a known name can be asked about (findCourt returns public courts only).
      if (live) setState(startInsertion(list, courtId, (id) => findCourt(id) !== null));
    });
    return () => {
      live = false;
    };
  }, [courtId]);

  useEffect(() => {
    if (state && state.position !== null) saveRanking(resultList(state), comparisons(state));
  }, [state]);

  if (!state || !courtId) {
    return (
      <View style={[styles.center, { backgroundColor: theme.background }]}>
        {offline ? (
          <>
            <ThemedText type="default" testID="rank-offline">
              Could not load your list. Check your connection and try again.
            </ThemedText>
            <TextButton label="Close" onPress={() => router.back()} testID="rank-offline-close" />
          </>
        ) : (
          <ActivityIndicator />
        )}
      </View>
    );
  }

  const opponentId = nextOpponent(state);
  const done = isDone(state);
  const { asked, about } = progress(state);
  const choose = (v: Verdict) => {
    // The verdict and how far into this ranking, never the two courts compared.
    track('rank_compared', { verdict: v, asked: asked + 1 });
    setState((s) => (s ? answer(s, v) : s));
  };
  const list = resultList(state);

  return (
    <ScrollView
      style={{ backgroundColor: theme.background }}
      contentContainerStyle={[
        styles.content,
        { paddingTop: insets.top + Spacing.two, paddingBottom: insets.bottom + 40 },
      ]}
      testID="rank-screen">
      <View style={styles.topRow}>
        <ThemedText type="caption" themeColor="textSecondary" style={styles.flex} numberOfLines={1}>
          {done ? '' : questionLine(asked, about)}
        </ThemedText>
        <Pressable
          onPress={() => router.back()}
          accessibilityRole="button"
          accessibilityLabel="Close"
          hitSlop={10}
          style={styles.close}
          testID="rank-close">
          <Icon name="xmark" size={18} color={theme.text} />
        </Pressable>
      </View>
      {!done ? (
        <>
          <View style={styles.steps} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
            {Array.from({ length: Math.max(about, 1) }, (_, i) => (
              <View key={i} style={[styles.step, { backgroundColor: i < asked ? theme.accent : theme.meterEmpty }]} />
            ))}
          </View>
          <ThemedText type="title" accessibilityRole="header" style={styles.question}>
            Which court did you like more?
          </ThemedText>
          <CourtCard
            court={courts.get(courtId)}
            name={nameOf(courtId)}
            onPress={() => choose('better')}
            testID="rank-pick-new"
          />
          {opponentId ? (
            <CourtCard
              court={courts.get(opponentId)}
              name={nameOf(opponentId)}
              onPress={() => choose('worse')}
              testID="rank-pick-other"
            />
          ) : null}
          <View style={styles.row}>
            <TextAction label="Too close to call" onPress={() => choose('same')} testID="rank-same" />
            <TextAction label="Skip" onPress={() => setState((s) => (s ? skip(s) : s))} testID="rank-skip" />
          </View>
        </>
      ) : (
        <>
          {/* Towel over the net: the session is over. */}
          <View style={styles.doneArt}>
            <Sketch name="towel" testID="rank-done-towel" />
          </View>
          <ThemedText type="title" accessibilityRole="header" style={styles.question}>
            {state.skipped ? 'Left unranked for now' : `#${(placedAt(state) ?? 0) + 1} on your list`}
          </ThemedText>
        </>
      )}

      <View style={styles.list} testID="rank-list">
        <ThemedText type="heading" accessibilityRole="header">
          {done ? 'Your list' : 'Your list so far'}
        </ThemedText>
        {list.slice(0, 8).map((id, i) => (
          <View key={id} style={styles.listRow}>
            <ThemedText style={[styles.num, { color: theme.textSecondary }]}>{i + 1}</ThemedText>
            <ThemedText type="courtNameSmall" style={[styles.flex, id === courtId && { color: theme.accent }]}>
              {nameOf(id)}
            </ThemedText>
          </View>
        ))}
        {list.length === 0 ? (
          <ThemedText type="caption" themeColor="textSecondary">
            Your first ranked court will start the list.
          </ThemedText>
        ) : null}
      </View>

      {done ? (
        <Pressable
          onPress={() => router.back()}
          accessibilityRole="button"
          testID="rank-done"
          style={[styles.primary, { backgroundColor: theme.accent }]}>
          <ThemedText style={[styles.buttonText, { color: theme.onAccent }]}>Done</ThemedText>
        </Pressable>
      ) : null}
    </ScrollView>
  );
}

function CourtCard({
  court,
  name,
  onPress,
  testID,
}: {
  court: Court | null;
  name: string;
  onPress: () => void;
  testID: string;
}) {
  const theme = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`I liked ${name} more`}
      testID={testID}
      style={({ pressed }) => [styles.card, { backgroundColor: theme.backgroundElement, opacity: pressed ? 0.85 : 1 }]}>
      <CourtGlyph surface={court ? markerSurface(court.surfaces) : 'unknown'} size="card" />
      <View style={styles.flex}>
        <ThemedText type="courtName" style={styles.cardName}>
          {name}
        </ThemedText>
        {court ? (
          <ThemedText type="caption" themeColor="textSecondary">
            {[court.borough, courtSummary(court)].filter(Boolean).join(', ')}
          </ThemedText>
        ) : null}
      </View>
    </Pressable>
  );
}

function TextAction({ label, onPress, testID }: { label: string; onPress: () => void; testID: string }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" testID={testID} style={styles.textAction}>
      <ThemedText type="smallBold" style={{ fontSize: 15 }}>
        {label}
      </ThemedText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: Spacing.two, padding: Spacing.four },
  content: { paddingHorizontal: Spacing.gutter, gap: Spacing.three },
  topRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  doneArt: { marginTop: Spacing.four },
  close: { minHeight: 44, minWidth: 44, alignItems: 'flex-end', justifyContent: 'center' },
  steps: { flexDirection: 'row', gap: 4 },
  step: { flex: 1, height: 3 },
  question: { marginTop: Spacing.two },
  card: { flexDirection: 'row', gap: Spacing.three, alignItems: 'center', padding: 18, borderRadius: Radius.control },
  cardName: { fontSize: 21, lineHeight: 25 },
  row: { flexDirection: 'row', gap: Spacing.two },
  textAction: { flex: 1, minHeight: 46, alignItems: 'center', justifyContent: 'center' },
  list: { marginTop: Spacing.four, gap: Spacing.one },
  listRow: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 36 },
  num: { width: 22, fontFamily: BrandFonts.display, fontSize: 19 },
  primary: { minHeight: 52, borderRadius: Radius.control, alignItems: 'center', justifyContent: 'center' },
  buttonText: { fontFamily: BrandFonts.uiSemiBold, fontSize: 16 },
});
