import { StyleSheet, View } from 'react-native';

import { CourtGlyph } from '@/components/court/court-glyph';
import { BallYellow, Colors } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { COURT_M } from '@/lib/courts/geometry';
import type { CourtSurface } from '@/lib/courts/types';

/**
 * Line drawings for empty and signed-out screens (docs/decisions.md, line drawings from
 * Views). Each is one tennis idea drawn to real proportions where it matters, in the
 * drawing ink, with at most one spot of color. Decorative: hidden from screen readers,
 * the text beside them says everything.
 */

const hidden = {
  accessible: false,
  importantForAccessibility: 'no-hide-descendants',
  accessibilityElementsHidden: true,
} as const;

/** Four courts still to play, dashed, one per surface family: an empty Stadium. */
export function SurfacesToPlay({ testID }: { testID?: string }) {
  const surfaces: CourtSurface[] = ['clay', 'hard', 'grass', 'carpet'];
  return (
    <View {...hidden} testID={testID} style={styles.row}>
      {surfaces.map((s) => (
        <CourtGlyph key={s} surface={s} size="card" faint />
      ))}
    </View>
  );
}

/** Two courts side by side: which did you like more? */
export function CourtPair({ testID }: { testID?: string }) {
  return (
    <View {...hidden} testID={testID} style={[styles.row, { gap: 28, alignItems: 'flex-end' }]}>
      <CourtGlyph surface="clay" size="card" />
      <CourtGlyph surface="hard" size="card" />
    </View>
  );
}

/** A court from above with a player standing at the center mark, ready to serve. */
export function CourtWithPlayer({ width = 220, testID }: { width?: number; testID?: string }) {
  const theme = useTheme();
  const d = 9;
  return (
    <View {...hidden} testID={testID}>
      <CourtGlyph surface="hard" width={width} orientation="landscape">
        {(layout) => {
          // Just behind the near baseline, at the center mark.
          const p = layout.point(COURT_M.doublesWidth / 2, COURT_M.length + 0.6);
          return (
            <View
              style={[
                styles.dot,
                { width: d, height: d, borderRadius: d / 2, left: p.x - d / 2, top: p.y - d / 2 },
                { backgroundColor: theme.accent },
              ]}
            />
          );
        }}
      </CourtGlyph>
    </View>
  );
}

/**
 * Half a net seen from the side, from the post to the center strap, to scale: 1.07 m at
 * the post, 0.914 m at the strap, 6.40 m apart. The tape sags in a straight line, the
 * mesh stays under it, and a ball rests on the ground.
 */
export function NetDrawing({ width = 280, testID }: { width?: number; testID?: string }) {
  const theme = useTheme();
  const stroke = 1.5;
  const span = COURT_M.postsOutside + COURT_M.doublesWidth / 2;
  const scale = (width - stroke * 4) / span;
  const postH = 1.07 * scale;
  const strapH = 0.914 * scale;
  const ground = postH + stroke * 2;
  const tapeDrop = postH - strapH;
  const tape = stroke * 2;
  const postX = stroke * 1.5;
  const strapX = width - stroke * 2.5;
  const run = strapX + stroke - postX;
  const tapeLen = Math.hypot(run, tapeDrop);
  const angle = Math.atan2(tapeDrop, run);
  const tapeTopAt = (x: number) => ground - postH + ((x - postX) / run) * tapeDrop;
  const cell = 9;
  const verticals: number[] = [];
  for (let x = postX + cell; x < strapX - 2; x += cell) verticals.push(x);
  const horizontals: number[] = [];
  for (let y = ground - cell; y > tapeTopAt(strapX) + tape + 2; y -= cell) horizontals.push(y);
  const ball = 11;
  const height = ground + stroke;

  return (
    <View {...hidden} testID={testID} style={{ width, height }}>
      {verticals.map((x) => (
        <View
          key={`v${x}`}
          style={[
            styles.abs,
            { left: x, top: tapeTopAt(x), width: 1, height: ground - tapeTopAt(x), backgroundColor: theme.rule },
          ]}
        />
      ))}
      {horizontals.map((y) => (
        <View
          key={`h${y}`}
          style={[styles.abs, { left: postX, top: y, width: run, height: 1, backgroundColor: theme.rule }]}
        />
      ))}
      {/* Tape */}
      <View
        style={[
          styles.abs,
          {
            left: postX + run / 2 - tapeLen / 2,
            top: ground - postH + tapeDrop / 2 - tape / 2,
            width: tapeLen,
            height: tape,
            backgroundColor: theme.drawing,
            transform: [{ rotate: `${angle}rad` }],
          },
        ]}
      />
      {/* Post */}
      <View
        style={[
          styles.abs,
          {
            left: postX - stroke * 1.5,
            top: ground - postH - stroke,
            width: stroke * 3,
            height: postH + stroke,
            backgroundColor: theme.drawing,
          },
        ]}
      />
      {/* Center strap */}
      <View
        style={[
          styles.abs,
          { left: strapX, top: ground - strapH, width: stroke * 2, height: strapH, backgroundColor: theme.drawing },
        ]}
      />
      {/* Ground */}
      <View style={[styles.abs, { left: 0, right: 0, top: ground, height: stroke, backgroundColor: theme.drawing }]} />
      <View
        style={[
          styles.dot,
          {
            width: ball,
            height: ball,
            borderRadius: ball / 2,
            left: width * 0.62,
            top: ground - ball,
            backgroundColor: BallYellow,
          },
        ]}
      />
    </View>
  );
}

/**
 * A tennis ball in line: outline and the two seam curves. Filled with ball yellow, the
 * app's one bright accent, so use it once per screen at most.
 */
export function BallDrawing({
  size = 56,
  filled = true,
  testID,
}: {
  size?: number;
  filled?: boolean;
  testID?: string;
}) {
  const theme = useTheme();
  // Ink on yellow stays dark in both modes; unfilled balls use the drawing ink.
  const ink = filled ? Colors.light.text : theme.drawing;
  const stroke = Math.max(1.5, size / 32);
  const seam = { width: size, height: size, borderRadius: size / 2, borderWidth: stroke, borderColor: ink };
  return (
    <View
      {...hidden}
      testID={testID}
      style={[
        seam,
        styles.clip,
        { backgroundColor: filled ? BallYellow : 'transparent', borderColor: filled ? ink : theme.drawing },
      ]}>
      <View style={[styles.abs, seam, { left: -size * 0.66 - stroke, top: -stroke }]} />
      <View style={[styles.abs, seam, { left: size * 0.66 - stroke, top: -stroke }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  abs: { position: 'absolute' },
  dot: { position: 'absolute' },
  row: { flexDirection: 'row', gap: 20, alignItems: 'center' },
  clip: { overflow: 'hidden' },
});
