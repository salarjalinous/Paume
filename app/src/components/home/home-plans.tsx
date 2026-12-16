import { Link } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Icon } from '@/components/ui/icon';
import { LinkRow } from '@/components/ui/link-row';
import { Section } from '@/components/ui/section';
import { Spacing } from '@/constants/theme';
import { useCourts } from '@/hooks/use-courts';
import type { SavedCourts } from '@/hooks/use-saved-courts';
import { useVenues } from '@/hooks/use-venues';
import { courtListOpenLine } from '@/lib/courts/describe';
import { markerSurface } from '@/lib/courts/geojson';
import type { MyHit } from '@/lib/hits/api';
import { hitPlace, timeRangeLabel } from '@/lib/hits/planner';
import { hitHref } from '@/lib/hits/routes';
import { HOME_SAVED_LIMIT, playableSaved } from '@/lib/home/plans';
import { courtHref } from '@/lib/navigation';

/**
 * "Upcoming": one line for the player's next hit, near the top of Home. Only they see it;
 * it opens the hit. Nothing renders without a hit.
 */
export function UpcomingHitLine({ hit }: { hit: MyHit | null }) {
  if (!hit) return null;
  const when = timeRangeLabel(hit.startsAt, hit.durationMin);
  const place = hitPlace(hit);
  return (
    <Link href={hitHref(hit.code)} asChild>
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={`Upcoming hit: ${when}, ${place}`}
        accessibilityHint="Opens the hit"
        style={styles.upcoming}
        testID="home-upcoming">
        <View style={styles.upcomingText}>
          <ThemedText type="small" themeColor="textSecondary">
            Upcoming
          </ThemedText>
          <ThemedText type="smallBold" testID="home-upcoming-when">
            {when}
          </ThemedText>
          <ThemedText type="small" numberOfLines={2}>
            {place}
          </ThemedText>
        </View>
        <Icon name="chevron.right" size={14} />
      </Pressable>
    </Link>
  );
}

/**
 * "Want to play" on Home: up to three of the player's saved courts that are open this
 * week, so a saved court turns into a plan. Private (own rows only), hidden signed out and
 * when none of the saved courts can be played this week. The full list stays in Stadium.
 */
export function HomeWantToPlay({ saved }: { saved: SavedCourts }) {
  const ids = saved.wantToPlay.map((s) => s.courtId);
  const courts = useCourts(ids);
  const venues = useVenues(ids);
  if (saved.status !== 'ready') return null;
  const playable = playableSaved(saved.wantToPlay, courts.get, venues);
  if (!playable.length) return null;
  const more = playable.length - HOME_SAVED_LIMIT;
  return (
    <Section
      title="Want to play"
      note={more > 0 ? `${more} more open this week on your list in Stadium` : undefined}
      testID="home-want-to-play">
      <View style={styles.rows}>
        {playable.slice(0, HOME_SAVED_LIMIT).map((p) => (
          <LinkRow
            key={p.saved.courtId}
            href={courtHref(p.court.id)}
            surface={markerSurface(p.court.surfaces)}
            title={p.name}
            subtitle={p.saved.note ?? p.court.borough}
            detail={courtListOpenLine(p.court)}
            testID={`home-want-${p.saved.courtId}`}
          />
        ))}
      </View>
    </Section>
  );
}

const styles = StyleSheet.create({
  upcoming: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three,
    minHeight: 52,
    marginTop: Spacing.four,
  },
  upcomingText: { flex: 1, minWidth: 0, gap: Spacing.half },
  rows: { gap: Spacing.three },
});
