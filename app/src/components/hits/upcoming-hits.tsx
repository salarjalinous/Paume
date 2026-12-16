import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { LinkRow } from '@/components/ui/link-row';
import { Section } from '@/components/ui/section';
import { Spacing } from '@/constants/theme';
import { loadMyHits, type MyHit } from '@/lib/hits/api';
import { hitPlace, timeRangeLabel } from '@/lib/hits/planner';
import { hitHref } from '@/lib/hits/routes';

/** "You're hosting, 1 of 2 in", "You're in", "Cancelled by the host". */
export function myHitDetail(h: Pick<MyHit, 'status' | 'role' | 'spots' | 'playersIn'>): string {
  if (h.status === 'cancelled') return h.role === 'host' ? 'You cancelled it' : 'Cancelled by the host';
  if (h.role === 'host') return `You're hosting, ${h.playersIn} of ${h.spots} in`;
  return "You're in";
}

/**
 * Stadium's upcoming hits: ones you host or said you're in for, soonest first. Only you see
 * this list. Reloads whenever Stadium comes into view, and shows nothing when there are none.
 */
export function UpcomingHits({ signedIn, load = loadMyHits }: { signedIn: boolean; load?: () => Promise<MyHit[]> }) {
  const [hits, setHits] = useState<MyHit[]>([]);
  useFocusEffect(
    useCallback(() => {
      if (!signedIn) {
        setHits([]);
        return;
      }
      let live = true;
      load().then(
        (rows) => live && setHits(rows),
        () => undefined,
      );
      return () => {
        live = false;
      };
    }, [signedIn, load]),
  );
  if (!signedIn || !hits.length) return null;
  return (
    <Section title="Upcoming hits" testID="profile-hits">
      <View style={styles.rows}>
        {hits.map((h) => (
          <LinkRow
            key={h.code}
            href={hitHref(h.code)}
            title={hitPlace(h)}
            subtitle={timeRangeLabel(h.startsAt, h.durationMin)}
            detail={myHitDetail(h)}
            testID={`profile-hit-${h.code}`}
          />
        ))}
      </View>
    </Section>
  );
}

const styles = StyleSheet.create({
  rows: { gap: Spacing.three },
});
