import { Pressable, StyleSheet, View } from 'react-native';

import { CourtFactsRow } from '@/components/court/court-facts';
import { CourtGlyph } from '@/components/court/court-glyph';
import { ScoreFigure } from '@/components/court/score-figure';
import { ThemedText } from '@/components/themed-text';
import { Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { courtStatusLine } from '@/lib/courts/describe';
import { markerSurface } from '@/lib/courts/geojson';
import type { NearbyCourt } from '@/lib/courts/nearby';

export type CourtSheetScore = { score: number | null; n: number; lastRatedAt: string | null };

type Props = {
  court: NearbyCourt;
  distance: string | null;
  score?: CourtSheetScore | null;
  onCheckIn: () => void;
  onOpen: () => void;
  onClose: () => void;
};

/**
 * The selected court on the map: name, how many courts and what surface (set bold, players
 * choose by them), players' score (with its count), status, and the two things a player
 * does next.
 */
export function CourtSheet({ court, distance, score, onCheckIn, onOpen, onClose }: Props) {
  const theme = useTheme();
  return (
    <View
      testID="court-sheet"
      accessibilityViewIsModal={false}
      style={[styles.sheet, { backgroundColor: theme.background, shadowColor: '#000' }]}>
      <Pressable
        onPress={onClose}
        accessibilityRole="button"
        accessibilityLabel="Close court"
        hitSlop={12}
        style={styles.handleHit}>
        <View style={[styles.handle, { backgroundColor: theme.meterEmpty }]} />
      </Pressable>
      <View style={styles.top}>
        <CourtGlyph surface={markerSurface(court.surfaces)} size="row" />
        <View style={styles.flex}>
          <ThemedText type="courtName" style={styles.name} numberOfLines={2}>
            {court.name}
          </ThemedText>
          <CourtFactsRow court={court} size="compact" distance={distance} />
        </View>
        <ScoreFigure
          size="small"
          score={score?.score ?? null}
          n={score?.n ?? 0}
          lastRatedAt={score?.lastRatedAt ?? null}
        />
      </View>
      <ThemedText type="smallBold" style={styles.status}>
        {courtStatusLine(court)}
      </ThemedText>
      <View style={styles.actions}>
        <Pressable
          onPress={onCheckIn}
          accessibilityRole="button"
          testID="court-sheet-checkin"
          style={({ pressed }) => [styles.action, { backgroundColor: theme.accent, opacity: pressed ? 0.85 : 1 }]}>
          <ThemedText type="smallBold" style={{ color: theme.onAccent, fontSize: 15 }}>
            Check in here
          </ThemedText>
        </Pressable>
        <Pressable
          onPress={onOpen}
          accessibilityRole="button"
          testID="court-sheet-open"
          style={({ pressed }) => [
            styles.action,
            { backgroundColor: theme.backgroundElement, opacity: pressed ? 0.85 : 1 },
          ]}>
          <ThemedText type="smallBold" style={{ fontSize: 15 }}>
            Court page
          </ThemedText>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  sheet: {
    borderTopLeftRadius: Radius.sheet,
    borderTopRightRadius: Radius.sheet,
    paddingHorizontal: Spacing.four - 4,
    paddingBottom: Spacing.three,
    gap: Spacing.three - 2,
    shadowOpacity: 0.1,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: -6 },
    elevation: 8,
  },
  handleHit: { alignSelf: 'center', paddingVertical: Spacing.two },
  handle: { width: 36, height: 4, borderRadius: 2 },
  top: { flexDirection: 'row', gap: 14, alignItems: 'flex-start' },
  flex: { flex: 1, minWidth: 0, gap: Spacing.one },
  name: { fontSize: 23, lineHeight: 26 },
  status: { fontSize: 15 },
  actions: { flexDirection: 'row', gap: 12 },
  action: { flex: 1, minHeight: 48, borderRadius: Radius.control, alignItems: 'center', justifyContent: 'center' },
});
