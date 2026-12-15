import { StyleSheet, View } from 'react-native';

import { SurfaceLineColors } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import type { CourtSurface } from '@/lib/courts/types';

/**
 * A tennis court seen from above, drawn in the surface color (docs/design/visual-concepts.md
 * rule 1). Built from Views so it needs no SVG module. Proportions follow a doubles court:
 * alleys 4.5 of 36 ft, service lines 18 of 78 ft from each baseline.
 */
export const GLYPH_SIZES = {
  marker: { long: 22, short: 13, stroke: 1.25 },
  row: { long: 52, short: 30, stroke: 1.25 },
  card: { long: 76, short: 44, stroke: 1.5 },
} as const;

type Props = {
  surface: CourtSurface;
  size?: keyof typeof GLYPH_SIZES;
  /** Hero drawings pass an explicit width; height follows the court's shape. */
  width?: number;
  orientation?: 'portrait' | 'landscape';
  /** A surface not played yet: dashed outline, faint lines. */
  faint?: boolean;
  color?: string;
  testID?: string;
};

const ALLEY = 4.5 / 36;
const SERVICE = 18 / 78;

export function CourtGlyph({ surface, size = 'row', width, orientation = 'portrait', faint, color, testID }: Props) {
  const scheme = useColorScheme() === 'dark' ? 'dark' : 'light';
  const ink = color ?? SurfaceLineColors[scheme][surface];
  const base = GLYPH_SIZES[size];
  const landscape = orientation === 'landscape';
  const long = width ? (landscape ? width : width * (78 / 36)) : base.long;
  const short = width ? (landscape ? width * (36 / 78) : width) : base.short;
  const stroke = width ? Math.max(1.5, width / 180) : base.stroke;
  const w = landscape ? long : short;
  const h = landscape ? short : long;
  const line = { backgroundColor: ink, opacity: faint ? 0.45 : 1 };

  // Positions along the long axis (net, service lines) and the short axis (alleys).
  const across = [ALLEY, 1 - ALLEY];
  const along = [SERVICE, 1 - SERVICE];
  return (
    <View
      testID={testID}
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      style={{
        width: w,
        height: h,
        borderWidth: stroke,
        borderColor: ink,
        borderStyle: faint ? 'dashed' : 'solid',
      }}>
      {/* Net */}
      <View
        style={[
          styles.abs,
          line,
          landscape
            ? {
                left: '50%',
                width: stroke,
                marginLeft: -stroke / 2,
                top: 0,
                bottom: 0,
              }
            : {
                top: '50%',
                height: stroke,
                marginTop: -stroke / 2,
                left: 0,
                right: 0,
              },
        ]}
      />
      {/* Singles sidelines */}
      {across.map((f) => (
        <View
          key={`a${f}`}
          style={[
            styles.abs,
            line,
            landscape
              ? { top: `${f * 100}%`, height: stroke, left: 0, right: 0 }
              : { left: `${f * 100}%`, width: stroke, top: 0, bottom: 0 },
          ]}
        />
      ))}
      {/* Service lines, between the singles sidelines */}
      {along.map((f) => (
        <View
          key={`s${f}`}
          style={[
            styles.abs,
            line,
            landscape
              ? {
                  left: `${f * 100}%`,
                  width: stroke,
                  top: `${ALLEY * 100}%`,
                  bottom: `${ALLEY * 100}%`,
                }
              : {
                  top: `${f * 100}%`,
                  height: stroke,
                  left: `${ALLEY * 100}%`,
                  right: `${ALLEY * 100}%`,
                },
          ]}
        />
      ))}
      {/* Center service line */}
      <View
        style={[
          styles.abs,
          line,
          landscape
            ? {
                top: '50%',
                height: stroke,
                left: `${SERVICE * 100}%`,
                right: `${SERVICE * 100}%`,
              }
            : {
                left: '50%',
                width: stroke,
                top: `${SERVICE * 100}%`,
                bottom: `${SERVICE * 100}%`,
              },
        ]}
      />
    </View>
  );
}

const styles = StyleSheet.create({ abs: { position: 'absolute' } });
