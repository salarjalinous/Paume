/**
 * Below are the colors that are used in the app. The colors are defined in the light and dark mode.
 * There are many other ways to style your app. For example, [Nativewind](https://www.nativewind.dev/), [Tamagui](https://tamagui.dev/), [unistyles](https://unistyl.es/), etc.
 */

import '@/global.css';

import { Platform } from 'react-native';

/**
 * "Chalk" palette (default direction from the project brief until the founder picks one):
 * chalk-white paper, ink text, clay orange as the one accent. Grass green, hard-court
 * blue and ball yellow appear only as surface markers on the map and in Stadium.
 * Dark mode is a night session: dark court, chalk lines, lifted clay.
 * Contrast is tested in lib/__tests__/theme.test.ts.
 */
export const Colors = {
  light: {
    text: '#1E2320',
    textSecondary: '#555B55',
    background: '#F6F3EC',
    backgroundElement: '#ECE7DC',
    backgroundSelected: '#E2DCCF',
    drawing: '#8A8F86',
    accent: '#A4471F',
  },
  dark: {
    text: '#EEECE5',
    textSecondary: '#B4B7AE',
    background: '#141816',
    backgroundElement: '#1E2320',
    backgroundSelected: '#2A302C',
    drawing: '#6E746B',
    accent: '#E58A5C',
  },
} as const;

/** Court surface colors: markers only, never large fills (docs/design/brand-direction.md). */
export const SurfaceColors = {
  clay: '#B5532A',
  green_clay: '#5E7F4E',
  grass: '#3E6B3A',
  artificial_grass: '#5C7F45',
  hard: '#2F5D8A',
  carpet: '#6B4F7A',
  other: '#6E746B',
  unknown: '#8A8F86',
} as const;

/** Ball yellow: sparing accent for a single highlight (a new court, a streak week). */
export const BallYellow = '#D9E14B';

/**
 * Brand typefaces, loaded in app/_layout.tsx. Display: titles and the stamp. UI:
 * everything you tap or read in passing. Italics are rare (project design rules).
 */
export const BrandFonts = {
  display: 'EBGaramond_500Medium',
  displayRegular: 'EBGaramond_400Regular',
  displayItalic: 'EBGaramond_400Regular_Italic',
  ui: 'HankenGrotesk_400Regular',
  uiMedium: 'HankenGrotesk_500Medium',
  uiSemiBold: 'HankenGrotesk_600SemiBold',
} as const;

export type ThemeColor = keyof typeof Colors.light & keyof typeof Colors.dark;

export const Fonts = Platform.select({
  ios: {
    /** iOS `UIFontDescriptorSystemDesignDefault` */
    sans: 'system-ui',
    /** iOS `UIFontDescriptorSystemDesignSerif` */
    serif: 'ui-serif',
    /** iOS `UIFontDescriptorSystemDesignRounded` */
    rounded: 'ui-rounded',
    /** iOS `UIFontDescriptorSystemDesignMonospaced` */
    mono: 'ui-monospace',
  },
  default: {
    sans: 'normal',
    serif: 'serif',
    rounded: 'normal',
    mono: 'monospace',
  },
  web: {
    sans: 'var(--font-display)',
    serif: 'var(--font-serif)',
    rounded: 'var(--font-rounded)',
    mono: 'var(--font-mono)',
  },
});

export const Spacing = {
  half: 2,
  one: 4,
  two: 8,
  three: 16,
  four: 24,
  five: 32,
  six: 64,
} as const;

export const BottomTabInset = Platform.select({ ios: 50, android: 80 }) ?? 0;
export const MaxContentWidth = 800;
