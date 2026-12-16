import { StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { LinkRow } from '@/components/ui/link-row';
import { Section } from '@/components/ui/section';
import { Spacing } from '@/constants/theme';
import { useCourts } from '@/hooks/use-courts';
import type { SavedCourts } from '@/hooks/use-saved-courts';
import { useVenues } from '@/hooks/use-venues';
import { courtListOpenLine } from '@/lib/courts/describe';
import { markerSurface } from '@/lib/courts/geojson';
import { courtHref } from '@/lib/navigation';
import type { SavedCourt } from '@/lib/saved/saved';
import { listName } from '@/lib/venues/venues';

/** Rows shown per list in Stadium. */
const MAX_ROWS = 10;

/**
 * Stadium's "Want to play" and "Favorites" (docs/specs/saved-courts.md). Only the player
 * sees them. A court leaves "Want to play" once they check in there (it shows under "Your
 * courts" instead); favorites stay. Courts that left the public catalog are not listed.
 */
export function SavedSections({ saved }: { saved: SavedCourts }) {
  const ids = [...saved.wantToPlay, ...saved.favorites].map((s) => s.courtId);
  const courts = useCourts(ids);
  const venues = useVenues(ids);

  if (saved.status !== 'ready') return null;

  const rows = (list: SavedCourt[], kind: string) =>
    list.slice(0, MAX_ROWS).flatMap((s) => {
      const court = courts.get(s.courtId);
      if (!court) return [];
      return [
        <LinkRow
          key={s.courtId}
          href={courtHref(s.courtId)}
          surface={markerSurface(court.surfaces)}
          title={listName(court, venues)}
          subtitle={s.note ?? court.borough}
          detail={courtListOpenLine(court)}
          testID={`stadium-${kind}-${s.courtId}`}
        />,
      ];
    });

  return (
    <>
      <Section title="Want to play" testID="stadium-want-to-play">
        {saved.wantToPlay.length ? (
          <View style={styles.rows}>{rows(saved.wantToPlay, 'want-to-play')}</View>
        ) : (
          <ThemedText type="caption" themeColor="textSecondary" testID="stadium-want-to-play-empty">
            Courts you mean to try. Tap Want to play on any court page. A court moves off this list when you check in
            there.
          </ThemedText>
        )}
      </Section>
      {saved.favorites.length ? (
        <Section title="Favorites" note="Only you see your saved courts." testID="stadium-favorites">
          <View style={styles.rows}>{rows(saved.favorites, 'favorite')}</View>
        </Section>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  rows: { gap: Spacing.three },
});
