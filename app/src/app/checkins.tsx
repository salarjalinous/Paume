import { router } from 'expo-router';
import { Alert, Pressable, StyleSheet, View } from 'react-native';
import { useEffect, useState } from 'react';

import { Sketch } from '@/components/illustrations/sketch';
import { CheckinPhotos } from '@/components/photos/checkin-photos';
import { ThemedText } from '@/components/themed-text';
import { LinkRow } from '@/components/ui/link-row';
import { Screen } from '@/components/ui/screen';
import { Spacing } from '@/constants/theme';
import { useHitLogs } from '@/hooks/use-hit-logs';
import { useMyPhotos } from '@/hooks/use-photos';
import { checkinSubtitle } from '@/lib/checkin/describe';
import { deleteCheckin } from '@/lib/checkin/manage';
import { checkinSurfaces, useMyRecord, type MyCheckin } from '@/lib/checkin/mine';
import { loadMutedCourts, muteCourt, setCheckinHidden, unmuteCourt } from '@/lib/social/api';
import { markerSurface } from '@/lib/courts/geojson';
import { hitLogLine } from '@/lib/hitlog/hitlog';
import { courtHref, hitLogHref } from '@/lib/navigation';
import { useRefreshOnFocus } from '@/lib/data/use-refresh';

const NO_CHECKINS: MyCheckin[] = [];

/**
 * Every check-in, newest first. Only you see this list. Each check-in can be hidden from
 * friends' activity, and each court muted: a muted court (a home court, say) never shows in
 * friends' activity, past or future (`activity_court_mutes`, Court Rule 1). A wrong check-in
 * can be deleted: it leaves the record, Stadium and friends' activity, and its points come off
 * (`delete_checkin`, docs/specs/checkin.md section 6).
 * Each check-in can carry a private hit log (partners, singles or doubles, score, notes;
 * docs/specs/hit-log.md), and up to two photos, added within two days (docs/specs/photos.md).
 */
export default function CheckinsScreen() {
  useRefreshOnFocus(['checkins', 'hitlog', 'photos']);
  const record = useMyRecord();
  const hitLogs = useHitLogs();
  const photosFor = useMyPhotos(record.mode === 'mine' ? record.checkins : NO_CHECKINS);
  const [hidden, setHidden] = useState<Record<string, boolean>>({});
  const [muted, setMuted] = useState<Record<string, boolean>>({});
  // Deleted here: gone from the list at once, before the record reloads.
  const [deleted, setDeleted] = useState<Record<string, boolean>>({});
  const signedIn = record.mode === 'mine';

  useEffect(() => {
    if (!signedIn) return;
    let live = true;
    loadMutedCourts()
      .then((ids) => {
        if (live) setMuted((m) => ({ ...Object.fromEntries(ids.map((id) => [id, true])), ...m }));
      })
      // Without the list every court reads unmuted; muting still works.
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [signedIn]);

  if (record.mode !== 'mine') return <Screen underHeader>{null}</Screen>;

  const toggle = (id: string, next: boolean) => {
    setHidden((h) => ({ ...h, [id]: next }));
    setCheckinHidden(id, next).catch(() => {
      setHidden((h) => ({ ...h, [id]: !next }));
      Alert.alert('Could not update', 'Check your connection and try again.');
    });
  };

  const setMute = (courtId: string, next: boolean) => {
    setMuted((m) => ({ ...m, [courtId]: next }));
    (next ? muteCourt(courtId) : unmuteCourt(courtId)).catch(() => {
      setMuted((m) => ({ ...m, [courtId]: !next }));
      Alert.alert('Could not update', 'Check your connection and try again.');
    });
  };

  const confirmMute = (courtId: string, courtName: string) => {
    Alert.alert(
      `Mute ${courtName}?`,
      'Friends will never see your check-ins here, past or future. Your record keeps them. You can unmute it here.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Mute', onPress: () => setMute(courtId, true) },
      ],
    );
  };

  const confirmDelete = (id: string, courtName: string) => {
    Alert.alert(
      'Delete this check-in?',
      `${courtName} comes off your record, Stadium and friends' activity, and so do its points. A rating from it is withdrawn. You can delete 3 check-ins a week.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: () => {
            setDeleted((d) => ({ ...d, [id]: true }));
            deleteCheckin(id).catch((e: unknown) => {
              setDeleted((d) => ({ ...d, [id]: false }));
              Alert.alert('Could not delete', e instanceof Error ? e.message : undefined);
            });
          },
        },
      ],
    );
  };

  const shown = record.checkins.filter((c) => !deleted[c.id]);

  return (
    <Screen underHeader testID="checkins-screen">
      {!shown.length ? (
        <View style={styles.empty} testID="checkins-empty">
          {/* A can still to open: the first check-in opens it. */}
          <Sketch name="ball-can" testID="checkins-empty-can" />
          <ThemedText type="default">No check-ins yet.</ThemedText>
        </View>
      ) : (
        <View style={styles.rows}>
          {shown.map((c) => {
            const isHidden = hidden[c.id] ?? c.hidden;
            const isMuted = c.courtId ? muted[c.courtId] === true : false;
            const log = hitLogs.byCheckin.get(c.id);
            const logLine = log ? hitLogLine(log) : '';
            const canLog = c.status === 'verified' || c.status === 'pending';
            return (
              <View key={c.id} style={styles.item}>
                <LinkRow
                  href={c.courtId ? courtHref(c.courtId) : undefined}
                  surface={markerSurface(checkinSurfaces(c))}
                  title={c.courtName}
                  subtitle={
                    isMuted
                      ? `${checkinSubtitle({ ...c, hidden: isHidden })}. Court muted for friends`
                      : checkinSubtitle({ ...c, hidden: isHidden })
                  }
                />
                {logLine ? (
                  <ThemedText type="caption" themeColor="textSecondary" testID={`checkin-log-line-${c.id}`}>
                    {logLine}
                  </ThemedText>
                ) : null}
                <CheckinPhotos checkinId={c.id} courtName={c.courtName} data={photosFor(c.id)} />
                <View style={styles.actions}>
                  {canLog ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={log ? `Edit hit log for ${c.courtName}` : `Add a hit log for ${c.courtName}`}
                      onPress={() => router.push(hitLogHref(c.id))}
                      hitSlop={8}
                      testID={`checkin-hit-log-${c.id}`}>
                      <ThemedText type="link" themeColor="textSecondary">
                        {log ? 'Edit hit log' : 'Add hit log'}
                      </ThemedText>
                    </Pressable>
                  ) : null}
                  {isMuted ? null : (
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => toggle(c.id, !isHidden)}
                      hitSlop={8}
                      testID={`checkin-hide-${c.id}`}>
                      <ThemedText type="link" themeColor="textSecondary">
                        {isHidden ? 'Show to friends' : 'Hide from friends'}
                      </ThemedText>
                    </Pressable>
                  )}
                  {c.courtId ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={
                        isMuted ? `Unmute ${c.courtName} for friends` : `Mute ${c.courtName} for friends`
                      }
                      onPress={() => (isMuted ? setMute(c.courtId!, false) : confirmMute(c.courtId!, c.courtName))}
                      hitSlop={8}
                      testID={`checkin-mute-${c.id}`}>
                      <ThemedText type="link" themeColor="textSecondary">
                        {isMuted ? 'Unmute court' : 'Mute this court'}
                      </ThemedText>
                    </Pressable>
                  ) : null}
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Delete check-in at ${c.courtName}`}
                    onPress={() => confirmDelete(c.id, c.courtName)}
                    hitSlop={8}
                    testID={`checkin-delete-${c.id}`}>
                    <ThemedText type="link" themeColor="textSecondary">
                      Delete check-in
                    </ThemedText>
                  </Pressable>
                </View>
              </View>
            );
          })}
        </View>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  empty: { gap: Spacing.four, marginTop: Spacing.three },
  rows: { gap: Spacing.four, marginTop: Spacing.three },
  item: { gap: Spacing.one },
  actions: { flexDirection: 'row', flexWrap: 'wrap', columnGap: Spacing.four, rowGap: Spacing.one },
});
