import { Link } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';

import { CourtGlyph } from '@/components/court/court-glyph';
import { ThemedText } from '@/components/themed-text';
import { Icon } from '@/components/ui/icon';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { courtListOpenLine } from '@/lib/courts/describe';
import { markerSurface } from '@/lib/courts/geojson';
import type { Court, CourtSurface } from '@/lib/courts/types';
import { courtHref } from '@/lib/navigation';
import type { TopCourt } from '@/lib/ranking/top';
import { scoreLine } from '@/lib/ratings/score-copy';

/** Closed or out of season today: the players' top courts list grays it out and says so. */
export function closedNow(court: Pick<Court, 'status' | 'inSeason'> | null): boolean {
  return !!court && (court.status === 'closed' || !court.inSeason);
}

/**
 * One court of the players' top courts: its place, the score as an opinion with its count
 * (Rule 2), and, in winter, whether you can play it now. A court closed or out of season is
 * drawn faint, in the secondary color, with "Closed for the season, reopens Apr 7".
 */
export function TopCourtRow({
  rank,
  top,
  court,
  now,
}: {
  rank: number;
  top: TopCourt;
  court: Court | null;
  now?: Date;
}) {
  const closed = closedNow(court);
  const status = closed && court ? courtListOpenLine(court, now) : null;
  const subtitle = [scoreLine(top.score, top.players), top.borough].filter(Boolean).join(', ');
  return (
    <Link href={courtHref(top.courtId)} asChild>
      <Pressable
        style={styles.row}
        accessibilityRole="link"
        accessibilityLabel={[`${rank}. ${top.name}`, subtitle, status].filter(Boolean).join('. ')}
        testID={`ranked-top-${top.courtId}`}>
        <View style={styles.marker}>
          <CourtGlyph surface={markerSurface(top.surfaces)} size="list" faint={closed} />
        </View>
        <View style={styles.text}>
          <ThemedText type="courtNameSmall" numberOfLines={2} themeColor={closed ? 'textSecondary' : undefined}>
            {`${rank}. ${top.name}`}
          </ThemedText>
          <ThemedText type="caption" themeColor="textSecondary" numberOfLines={2}>
            {subtitle}
          </ThemedText>
          {status ? (
            <ThemedText type="caption" themeColor="textSecondary" testID={`ranked-top-${top.courtId}-closed`}>
              {status}
            </ThemedText>
          ) : null}
        </View>
        <Icon name="chevron.right" size={14} />
      </Pressable>
    </Link>
  );
}

/**
 * One court of your own list while editing: move it up or down, place it again with
 * head-to-head picks, or take it off. Every control is a 44 point target with a label that
 * names the court.
 */
export function EditableRankRow({
  rank,
  name,
  surface,
  first,
  last,
  busy,
  onMove,
  onRerank,
  onRemove,
  testID,
}: {
  rank: number;
  name: string;
  surface: CourtSurface | null;
  first: boolean;
  last: boolean;
  busy: boolean;
  onMove: (steps: -1 | 1) => void;
  onRerank: () => void;
  onRemove: () => void;
  testID?: string;
}) {
  const theme = useTheme();
  const control = (
    label: string,
    icon: 'chevron.up' | 'chevron.down' | 'xmark',
    onPress: () => void,
    disabled: boolean,
    id: string,
  ) => (
    <Pressable
      onPress={onPress}
      disabled={disabled || busy}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: disabled || busy }}
      hitSlop={4}
      testID={testID && `${testID}-${id}`}
      style={[styles.control, (disabled || busy) && styles.dim]}>
      <Icon name={icon} size={16} color={theme.text} />
    </Pressable>
  );
  return (
    <View style={styles.row} testID={testID}>
      {surface ? (
        <View style={styles.marker}>
          <CourtGlyph surface={surface} size="list" />
        </View>
      ) : null}
      <Pressable
        style={styles.text}
        onPress={onRerank}
        disabled={busy}
        accessibilityRole="button"
        accessibilityLabel={`${rank}. ${name}. Place it again with head-to-head picks`}
        testID={testID && `${testID}-rerank`}>
        <ThemedText type="courtNameSmall" numberOfLines={2}>
          {`${rank}. ${name}`}
        </ThemedText>
        <ThemedText type="caption" themeColor="accent">
          Place again
        </ThemedText>
      </Pressable>
      {control(`Move ${name} up`, 'chevron.up', () => onMove(-1), first, 'up')}
      {control(`Move ${name} down`, 'chevron.down', () => onMove(1), last, 'down')}
      {control(`Remove ${name} from your list`, 'xmark', onRemove, false, 'remove')}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.three, minHeight: 52 },
  marker: { width: 22, alignItems: 'center' },
  text: { flex: 1, gap: Spacing.half },
  control: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  dim: { opacity: 0.35 },
});
