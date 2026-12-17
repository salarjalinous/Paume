import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, StyleSheet, View } from 'react-native';

import { HitLogForm } from '@/components/hitlog/hit-log-form';
import { ThemedText } from '@/components/themed-text';
import { Screen } from '@/components/ui/screen';
import { Spacing } from '@/constants/theme';
import { useHitLogs } from '@/hooks/use-hit-logs';
import { useIsMinor } from '@/lib/age/band';
import { useMyRecord } from '@/lib/checkin/mine';
import { invalidate } from '@/lib/data/refresh';
import { deleteHitLog, HitLogError, saveHitLog } from '@/lib/hitlog/api';
import { draftFromLog, isEmptyDraft, mutualFriends, type HitLogDraft } from '@/lib/hitlog/hitlog';
import { loadConnections } from '@/lib/social/api';
import { shortDay } from '@/lib/social/friends';

/**
 * The hit log for one of the player's own check-ins (docs/specs/hit-log.md), opened from the
 * check-in result or the check-ins list. Private notes: partners, singles or doubles, score,
 * notes. Nothing here is shown to anyone else, and no location is asked for or sent.
 */
export default function HitLogScreen() {
  const { checkinId } = useLocalSearchParams<{ checkinId: string }>();
  const record = useMyRecord();
  const logs = useHitLogs();
  const [friends, setFriends] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const signedIn = record.mode === 'mine';
  // Teens have no Friends, so no friend picker (founder decision 2026-12-17).
  const minor = useIsMinor();

  useEffect(() => {
    if (!signedIn || minor) return;
    let live = true;
    loadConnections()
      .then((rows) => live && setFriends(mutualFriends(rows)))
      // No social setup (or offline): names can still be typed in.
      .catch(() => live && setFriends([]));
    return () => {
      live = false;
    };
  }, [signedIn, minor]);

  if (record.mode === 'loading' || (signedIn && logs.status === 'loading')) {
    return (
      <Screen underHeader>
        <ActivityIndicator accessibilityLabel="Loading" />
      </Screen>
    );
  }
  const checkin = record.mode === 'mine' ? record.checkins.find((c) => c.id === checkinId) : undefined;
  if (!checkin) {
    return (
      <Screen underHeader testID="hit-log-missing">
        <ThemedText type="default" style={styles.missing}>
          Only your own check-ins have a hit log.
        </ThemedText>
      </Screen>
    );
  }
  const existing = logs.byCheckin.get(checkin.id) ?? null;
  const close = () => (router.canGoBack() ? router.back() : router.replace('/checkins'));

  async function submit(d: HitLogDraft) {
    if (busy || !checkin) return;
    setBusy(true);
    setError(null);
    try {
      if (isEmptyDraft(d)) await deleteHitLog(checkin.id);
      else await saveHitLog(checkin.id, d);
      invalidate('hitlog');
      close();
    } catch (e) {
      setError(e instanceof HitLogError ? e.message : 'Could not save it. Check your connection and try again.');
      setBusy(false);
    }
  }

  function remove() {
    Alert.alert('Remove from your hit log?', 'The check-in stays on your record.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: () => void submit({ format: null, score: '', notes: '', partners: [], names: [] }),
      },
    ]);
  }

  return (
    <Screen underHeader testID="hit-log-screen">
      <HitLogForm
        key={existing ? `log-${checkin.id}` : `new-${checkin.id}`}
        title={existing ? 'Hit log' : 'Add to your hit log'}
        courtLine={`${checkin.venueId && checkin.venueName ? checkin.venueName : checkin.courtName}, ${shortDay(checkin.playedOn)}`}
        initial={draftFromLog(existing)}
        friends={minor ? [] : friends}
        friendsAllowed={!minor}
        busy={busy}
        canRemove={!!existing}
        onSubmit={submit}
        onRemove={remove}
      />
      {error ? (
        <View style={styles.error}>
          <ThemedText type="small" testID="hit-log-error">
            {error}
          </ThemedText>
        </View>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  missing: { marginTop: Spacing.three },
  error: { marginTop: Spacing.three },
});
