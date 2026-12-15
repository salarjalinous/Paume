import { Image, type ImageSourcePropType, StyleSheet, View } from 'react-native';

import { BallYellow } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

/**
 * Spot line drawings of tennis kit (racket, ball hopper, bag, towel, bands, a court corner,
 * a ball can) for empty, waiting and finished moments. The sources are SVGs in
 * docs/design/drawings/, rendered by scripts/render-drawings.js to black PNG layers that are
 * tinted here: the ink to the theme's drawing color, the optional accent (one ball) to ball
 * yellow, drawn under the ink. So they follow every theme with no SVG module (docs/decisions.md,
 * tennis kit drawings). The small size is ink only, with strokes that stay readable.
 * Decorative: hidden from screen readers, the words beside them say everything.
 */

export type SketchName = 'ball-can' | 'ball-hopper' | 'bands' | 'court-corner' | 'racket' | 'tennis-bag' | 'towel';
export type SketchSize = 'natural' | 'small';

type Entry = {
  width: number;
  height: number;
  small: { width: number; height: number };
  ink: ImageSourcePropType;
  inkSmall: ImageSourcePropType;
  accent?: ImageSourcePropType;
};

/** Sizes in points, as in app/assets/images/drawings/manifest.json (a test keeps them equal). */
export const SKETCHES: Record<SketchName, Entry> = {
  'ball-can': {
    width: 80,
    height: 99,
    small: { width: 48, height: 59 },
    ink: require('../../../assets/images/drawings/ball-can.png'),
    inkSmall: require('../../../assets/images/drawings/ball-can-small.png'),
    accent: require('../../../assets/images/drawings/ball-can-accent.png'),
  },
  'ball-hopper': {
    width: 83,
    height: 140,
    small: { width: 50, height: 84 },
    ink: require('../../../assets/images/drawings/ball-hopper.png'),
    inkSmall: require('../../../assets/images/drawings/ball-hopper-small.png'),
    accent: require('../../../assets/images/drawings/ball-hopper-accent.png'),
  },
  bands: {
    width: 118,
    height: 83,
    small: { width: 71, height: 50 },
    ink: require('../../../assets/images/drawings/bands.png'),
    inkSmall: require('../../../assets/images/drawings/bands-small.png'),
  },
  'court-corner': {
    width: 148,
    height: 79,
    small: { width: 89, height: 47 },
    ink: require('../../../assets/images/drawings/court-corner.png'),
    inkSmall: require('../../../assets/images/drawings/court-corner-small.png'),
  },
  racket: {
    width: 122,
    height: 108,
    small: { width: 73, height: 65 },
    ink: require('../../../assets/images/drawings/racket.png'),
    inkSmall: require('../../../assets/images/drawings/racket-small.png'),
  },
  'tennis-bag': {
    width: 158,
    height: 77,
    small: { width: 95, height: 46 },
    ink: require('../../../assets/images/drawings/tennis-bag.png'),
    inkSmall: require('../../../assets/images/drawings/tennis-bag-small.png'),
  },
  towel: {
    width: 149,
    height: 98,
    small: { width: 89, height: 59 },
    ink: require('../../../assets/images/drawings/towel.png'),
    inkSmall: require('../../../assets/images/drawings/towel-small.png'),
  },
};

const hidden = {
  accessible: false,
  importantForAccessibility: 'no-hide-descendants',
  accessibilityElementsHidden: true,
} as const;

export function Sketch({ name, size = 'natural', testID }: { name: SketchName; size?: SketchSize; testID?: string }) {
  const theme = useTheme();
  const entry = SKETCHES[name];
  const small = size === 'small';
  const box = small ? entry.small : { width: entry.width, height: entry.height };
  return (
    <View {...hidden} testID={testID} style={box}>
      {!small && entry.accent ? (
        <Image
          source={entry.accent}
          style={[styles.layer, box, { tintColor: BallYellow }]}
          testID={testID ? `${testID}-accent` : undefined}
        />
      ) : null}
      <Image
        source={small ? entry.inkSmall : entry.ink}
        style={[styles.layer, box, { tintColor: theme.drawing }]}
        testID={testID ? `${testID}-ink` : undefined}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  layer: { position: 'absolute', left: 0, top: 0 },
});
