import { Alert, Pressable, StyleSheet, View } from 'react-native';
import { useState } from 'react';

import { Sketch } from '@/components/illustrations/sketch';
import { ThemedText } from '@/components/themed-text';
import { LinkRow } from '@/components/ui/link-row';
import { Screen } from '@/components/ui/screen';
import { Spacing } from '@/constants/theme';
import { checkinSubtitle } from '@/lib/checkin/describe';
import { useMyRecord } from '@/lib/checkin/mine';
import { setCheckinHidden } from '@/lib/social/api';
import { markerSurface } from '@/lib/courts/geojson';
import { courtHref } from '@/lib/navigation';
import { useRefreshOnFocus } from '@/lib/data/use-refresh';

/** Every check-in, newest first. Each can be hidden from friends' activity. Only you see this list. */
export default function CheckinsScreen() {
  useRefreshOnFocus(['checkins']);
  const record = useMyRecord();
  const [hidden, setHidden] = useState<Record<string, boolean>>({});
  if (record.mode !== 'mine') return <Screen underHeader>{null}</Screen>;

  const toggle = (id: string, next: boolean) => {
    setHidden((h) => ({ ...h, [id]: next }));
    setCheckinHidden(id, next).catch(() => {
      setHidden((h) => ({ ...h, [id]: !next }));
      Alert.alert('Could not update', 'Check your connection and try again.');
    });
  };

  return (
    <Screen underHeader testID="checkins-screen">
      {!record.checkins.length ? (
        <View style={styles.empty} testID="checkins-empty">
          {/* A can still to open: the first check-in opens it. */}
          <Sketch name="ball-can" testID="checkins-empty-can" />
          <ThemedText type="default">No check-ins yet.</ThemedText>
        </View>
      ) : (
        <View style={styles.rows}>
          {record.checkins.map((c) => {
            const isHidden = hidden[c.id] ?? c.hidden;
            return (
              <View key={c.id} style={styles.item}>
                <LinkRow
                  href={c.courtId ? courtHref(c.courtId) : undefined}
                  surface={markerSurface(c.surfaces)}
                  title={c.courtName}
                  subtitle={checkinSubtitle({ ...c, hidden: isHidden })}
                />
                <Pressable
                  accessibilityRole="button"
                  onPress={() => toggle(c.id, !isHidden)}
                  hitSlop={8}
                  testID={`checkin-hide-${c.id}`}>
                  <ThemedText type="link" themeColor="textSecondary">
                    {isHidden ? 'Show to friends' : 'Hide from friends'}
                  </ThemedText>
                </Pressable>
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
});
