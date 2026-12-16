import { useEffect, useState } from 'react';
import { StyleSheet } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Spacing } from '@/constants/theme';
import { loadPlayedWith } from '@/lib/hits/api';
import { playedWithLine } from '@/lib/hits/planner';

/**
 * Under a check-in after a planned hit: "Played with nadia and sam" (docs/specs/hits.md).
 * Only the other players of a hit you hosted or joined at that court or venue; nothing for
 * anyone else, and no points. Shows nothing until the answer lands, and nothing on error.
 */
export function PlayedWithNote({
  checkinId,
  load = loadPlayedWith,
}: {
  checkinId: string | null;
  load?: (checkinId: string) => Promise<string[]>;
}) {
  const [names, setNames] = useState<{ id: string; list: string[] } | null>(null);
  useEffect(() => {
    if (!checkinId) return;
    let live = true;
    load(checkinId).then(
      (list) => live && setNames({ id: checkinId, list }),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [checkinId, load]);
  const line = names && names.id === checkinId ? playedWithLine(names.list) : null;
  if (!line) return null;
  return (
    <ThemedText type="smallBold" style={styles.line} testID="checkin-played-with">
      {line}
    </ThemedText>
  );
}

const styles = StyleSheet.create({
  line: { textAlign: 'center', marginTop: Spacing.two },
});
