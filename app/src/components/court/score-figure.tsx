import { StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { BrandFonts } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { SCORE_LABEL, scoreLine } from '@/lib/ratings/score-copy';
import { formatRecency } from '@/lib/time/recency';

/** Aggregate scores show only with at least this many players (docs/specs/ranking.md section 3). */
export const MIN_SCORE_PLAYERS = 10;

type Props = {
  /** 0 to 10, from the server. Null when there is no score yet. */
  score: number | null;
  /** Number of players behind the score. */
  n: number;
  lastRatedAt: string | null;
  /** The viewer's own rank of this court, if any. */
  yourRank?: number | null;
  /** A score from 10 to 24 players: shown, flagged new (docs/specs/ranking.md section 3). */
  isNew?: boolean;
  size?: 'large' | 'small';
  now?: Date;
};

/**
 * Players' preference for a court: the head-to-head score. An opinion with a count and
 * recency, never a fact (Rule 2): the number never appears without "of 10 from head-to-head
 * picks by N players", and below the minimum count it does not appear at all.
 */
export function ScoreFigure({ score, n, lastRatedAt, yourRank, isNew, size = 'large', now }: Props) {
  const theme = useTheme();
  const enough = score !== null && n >= MIN_SCORE_PLAYERS;
  const recency = lastRatedAt ? formatRecency(lastRatedAt, now) : '';

  if (size === 'small') {
    return (
      <View
        style={styles.small}
        testID="score-figure"
        accessible={enough}
        accessibilityLabel={enough ? `${SCORE_LABEL} ${scoreLine(score!, n)}` : undefined}>
        {enough ? (
          <>
            <ThemedText style={[styles.smallNumber, { color: theme.accent }]}>{score!.toFixed(1)}</ThemedText>
            <ThemedText type="caption" themeColor="textSecondary">
              of 10, {n} players
            </ThemedText>
          </>
        ) : (
          <ThemedText type="caption" themeColor="textSecondary">
            New
          </ThemedText>
        )}
      </View>
    );
  }

  const detail = [
    enough
      ? `${scoreLine(score!, n)}${isNew ? ', a new score' : ''}`
      : n > 0
        ? `${n} of ${MIN_SCORE_PLAYERS} players needed`
        : 'No rankings yet',
    enough && recency ? `latest ${recency}` : null,
  ]
    .filter(Boolean)
    .join(', ');
  const rank = yourRank ? `. You rank it #${yourRank}` : '';

  return (
    <View
      style={styles.large}
      testID="score-figure"
      accessible
      accessibilityLabel={
        enough ? `${SCORE_LABEL}, ${detail}${rank}` : `Not enough ratings yet, ${detail}`
      }>
      {enough ? (
        <ThemedText style={[styles.largeNumber, { color: theme.accent }]}>{score!.toFixed(1)}</ThemedText>
      ) : null}
      <View style={styles.flex}>
        <ThemedText type="smallBold" style={styles.label}>
          {enough ? SCORE_LABEL : 'Not enough ratings yet'}
        </ThemedText>
        <ThemedText type="caption" themeColor="textSecondary">
          {detail}
          {rank}
        </ThemedText>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  large: { flexDirection: 'row', alignItems: 'center', gap: 16 },
  largeNumber: { fontFamily: BrandFonts.display, fontSize: 46, lineHeight: 50 },
  label: { fontSize: 15 },
  flex: { flex: 1 },
  small: { alignItems: 'flex-end' },
  smallNumber: { fontFamily: BrandFonts.display, fontSize: 28, lineHeight: 32 },
});
