import { router, useLocalSearchParams } from 'expo-router';
import { useMemo, useRef, useState, type ComponentRef } from 'react';
import { ActivityIndicator, Alert, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { PrimaryButton, TextButton } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Screen } from '@/components/ui/screen';
import { YearCard } from '@/components/year/year-card';
import { Spacing } from '@/constants/theme';
import { useHitLogs } from '@/hooks/use-hit-logs';
import { useProfile } from '@/lib/auth/profile';
import { useMyRecord } from '@/lib/checkin/mine';
import { newYorkDate } from '@/lib/goals/goals';
import { shareStampImage } from '@/lib/share/stamp';
import { canShareMostPlayed, reviewYears, yearReview } from '@/lib/year/review';

/**
 * Year in review (docs/specs/hit-log.md): one calendar year of the player's verified
 * check-ins, as a card they can share. Only the player sees this screen. The card carries
 * counts only, plus the most played court when the player turns it on and it is a public
 * place. No times, no dates, no coordinates, no partners' names.
 */
export default function YearScreen() {
  const params = useLocalSearchParams<{ year?: string }>();
  const record = useMyRecord();
  const logs = useHitLogs();
  const { profile } = useProfile();
  const card = useRef<ComponentRef<typeof View>>(null);
  const [busy, setBusy] = useState(false);
  const [showCourt, setShowCourt] = useState(false);
  const thisYear = useMemo(() => Number(newYorkDate(new Date()).slice(0, 4)), []);

  if (record.mode === 'loading') {
    return (
      <Screen underHeader>
        <ActivityIndicator accessibilityLabel="Loading" />
      </Screen>
    );
  }
  if (record.mode === 'signed-out') {
    return (
      <Screen underHeader testID="year-signed-out">
        <EmptyState
          title="Your year on court"
          body="Sign in and check in where you play. Your year fills in as you go."
          action={{ label: 'Sign in', onPress: () => router.push('/sign-in'), testID: 'year-sign-in' }}
        />
      </Screen>
    );
  }

  const years = reviewYears(record.checkins);
  const asked = Number(params.year);
  const year = years.includes(asked) ? asked : years.includes(thisYear) ? thisYear : years[0];
  if (year === undefined) {
    return (
      <Screen underHeader testID="year-empty">
        <EmptyState
          title="Your year on court"
          body="No confirmed check-ins yet. Each one adds a court, a borough and a week to your year."
        />
      </Screen>
    );
  }

  const review = yearReview(record.checkins, logs.logs, year);
  const courtOk = canShareMostPlayed(review);
  const others = years.filter((y) => y !== year);

  async function share() {
    if (busy) return;
    setBusy(true);
    try {
      if ((await shareStampImage(card, `Share your ${year}`)) === 'unavailable') {
        Alert.alert('Sharing is not available on this phone');
      }
    } catch (e) {
      Alert.alert('That did not share', e instanceof Error ? e.message : undefined);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen underHeader testID="year-screen">
      <ThemedText type="title" accessibilityRole="header">
        {year === thisYear ? 'Your year so far' : `Your ${year}`}
      </ThemedText>
      <View style={styles.card}>
        <YearCard review={review} username={profile?.username ?? null} showCourt={showCourt && courtOk} ref={card} />
      </View>
      {review.mostPlayed ? (
        <ThemedText type="small" testID="year-most-played">
          {`Most played: ${review.mostPlayed.name}, ${review.mostPlayed.days} ${review.mostPlayed.days === 1 ? 'day' : 'days'}`}
        </ThemedText>
      ) : null}
      {courtOk ? (
        <View>
          <TextButton
            label={showCourt ? 'Take the court off the card' : 'Put this court on the card'}
            onPress={() => setShowCourt((s) => !s)}
            testID="year-toggle-court"
          />
          <ThemedText type="caption" themeColor="textSecondary" testID="year-court-warning">
            This shows where you play most.
          </ThemedText>
        </View>
      ) : review.mostPlayed ? (
        <ThemedText type="caption" themeColor="textSecondary" testID="year-court-private">
          Members clubs and schools never go on the card.
        </ThemedText>
      ) : null}
      <ThemedText type="caption" themeColor="textSecondary" style={styles.note} testID="year-note">
        Only you see this page. The card shows your counts, never a time, where you are, or who you played with.
      </ThemedText>
      <View style={styles.share}>
        <PrimaryButton label={busy ? 'Opening' : `Share your ${year}`} onPress={share} testID="year-share" />
      </View>
      {others.length ? (
        <View style={styles.years} testID="year-others">
          {others.map((y) => (
            <TextButton
              key={y}
              label={String(y)}
              accessibilityLabel={`Your ${y}`}
              onPress={() => router.setParams({ year: String(y) })}
              testID={`year-pick-${y}`}
            />
          ))}
        </View>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  card: { marginVertical: Spacing.four },
  note: { marginTop: Spacing.two },
  share: { marginTop: Spacing.four },
  years: { flexDirection: 'row', flexWrap: 'wrap', columnGap: Spacing.four, marginTop: Spacing.three },
});
