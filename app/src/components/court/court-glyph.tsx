import type { ReactNode } from 'react';
import { PixelRatio, Platform, StyleSheet, View } from 'react-native';

import { SurfaceLineColors } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { COURT_M, dashSegment, layoutCourt, type CourtLayout, type LineId } from '@/lib/courts/geometry';
import type { CourtSurface } from '@/lib/courts/types';

/**
 * A tennis court seen from above, drawn in the surface color (docs/design/visual-concepts.md
 * rule 1). Built from Views so it needs no SVG module. Every line comes from the ITF
 * dimensions in lib/courts/geometry.ts and is snapped to the pixel grid, so strokes are
 * even and the service boxes are where players expect them.
 * Sizes give the short side (doubles width) in points.
 */
export const GLYPH_SIZES = {
  marker: { short: 13, stroke: 1 },
  list: { short: 20, stroke: 1 },
  row: { short: 30, stroke: 1 },
  card: { short: 44, stroke: 1.25 },
} as const;

type Props = {
  surface: CourtSurface;
  size?: keyof typeof GLYPH_SIZES;
  /** Hero drawings pass an explicit width (the long side in landscape); height follows the court. */
  width?: number;
  orientation?: 'portrait' | 'landscape';
  /** A surface not played yet: dashed, faint lines. */
  faint?: boolean;
  color?: string;
  /** Hero drawings: the net runs out to its posts. */
  posts?: boolean;
  /** Something drawn on top in court coordinates, such as a ball on the service line. */
  children?: (layout: CourtLayout) => ReactNode;
  testID?: string;
};

// Native layout snaps to device pixels. Browsers lay out in 1/64 px, so on web whole CSS
// pixels are the only grid that keeps every stroke the same width.
const snap = Platform.OS === 'web' ? (v: number) => Math.round(v) : (v: number) => PixelRatio.roundToNearestPixel(v);
const OUTLINE = new Set<LineId>(['baseline-far', 'baseline-near', 'doubles-left', 'doubles-right']);

export function courtLayoutFor({
  size = 'row',
  width,
  orientation = 'portrait',
  posts = false,
}: Pick<Props, 'size' | 'width' | 'orientation' | 'posts'>): CourtLayout {
  const landscape = orientation === 'landscape';
  const base = GLYPH_SIZES[size];
  // Ink lines stay fine: about 1.25 points for a phone-width hero, more only on large screens.
  const stroke = snap(width ? Math.max(1.25, Math.round((width / 280) * 4) / 4) : base.stroke) || base.stroke;
  const extent = width
    ? (width - stroke) / (landscape ? COURT_M.length : COURT_M.doublesWidth + (posts ? 2 * COURT_M.postsOutside : 0))
    : (base.short - stroke) / COURT_M.doublesWidth;
  return layoutCourt({
    scale: extent,
    stroke,
    orientation,
    posts,
    // 10 cm center marks are drawn at least two strokes long, and only where there is room.
    centerMarkMin: stroke * 2.5,
    centerMarkMinScale: 2.5,
    snap,
  });
}

export function CourtGlyph({
  surface,
  size = 'row',
  width,
  orientation = 'portrait',
  faint,
  color,
  posts,
  children,
  testID,
}: Props) {
  const scheme = useColorScheme() === 'dark' ? 'dark' : 'light';
  const ink = color ?? SurfaceLineColors[scheme][surface];
  const layout = courtLayoutFor({ size, width, orientation, posts });
  const first = layout.segments[0];
  const stroke = first ? Math.min(first.width, first.height) : 1;
  // Not played yet: the outline in dashes, like a court chalked out but not painted, and the
  // inner lines left as they are; the whole drawing sits back.
  const dash = Math.max(3, stroke * 3);
  const segments = faint
    ? layout.segments.flatMap((s) => (OUTLINE.has(s.id) ? dashSegment(s, dash, dash * 0.7) : [s]))
    : layout.segments;

  return (
    <View
      testID={testID}
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
      style={{ width: layout.width, height: layout.height, opacity: faint ? 0.5 : 1 }}>
      {segments.map((s, i) => (
        <View
          key={`${s.id}-${i}`}
          testID={testID && !faint ? `${testID}-${s.id}` : undefined}
          style={[styles.line, { left: s.left, top: s.top, width: s.width, height: s.height, backgroundColor: ink }]}
        />
      ))}
      {posts && !faint
        ? (['start', 'end'] as const).map((end) => {
            const net = layout.segments.find((s) => s.id === 'net')!;
            const d = stroke * 3;
            const vertical = net.height > net.width;
            const at =
              end === 'start'
                ? { left: net.left, top: net.top }
                : vertical
                  ? { left: net.left, top: net.top + net.height - stroke }
                  : { left: net.left + net.width - stroke, top: net.top };
            return (
              <View
                key={end}
                testID={testID ? `${testID}-post-${end}` : undefined}
                style={[
                  styles.line,
                  {
                    width: d,
                    height: d,
                    borderRadius: d / 2,
                    left: at.left + stroke / 2 - d / 2,
                    top: at.top + stroke / 2 - d / 2,
                    backgroundColor: ink,
                  },
                ]}
              />
            );
          })
        : null}
      {children ? children(layout) : null}
    </View>
  );
}

const styles = StyleSheet.create({ line: { position: 'absolute' } });
