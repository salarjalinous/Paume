/**
 * Below are the colors that are used in the app. The colors are defined in the light and dark mode.
 * There are many other ways to style your app. For example, [Nativewind](https://www.nativewind.dev/), [Tamagui](https://tamagui.dev/), [unistyles](https://unistyl.es/), etc.
 */

import '@/global.css';

import { Platform } from 'react-native';

/**
 * Light mode is "Chalk" (founder pick, 2026-12-15): chalk-white paper, ink text, clay
 * orange as the one accent. Dark mode is "Night session": dark court green, chalk
 * lines, ball yellow for actions. Grass green, hard-court blue and the other surface
 * colors appear only as court drawings and map markers.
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
    /** Text and icons on an accent fill. */
    onAccent: '#F6F3EC',
    /** Hairlines between sections. */
    rule: '#DCD5C7',
    /** Unfilled steps of a meter, empty busyness ticks. */
    meterEmpty: '#DED7C9',
  },
  dark: {
    text: '#EEF0E8',
    textSecondary: '#A6B1A5',
    background: '#0F1A15',
    backgroundElement: '#1A2A22',
    backgroundSelected: '#24372D',
    drawing: '#6F8A78',
    accent: '#D9E14B',
    onAccent: '#0F1A15',
    rule: '#24372D',
    meterEmpty: '#2C4236',
  },
} as const;

/** Corner radius for buttons, cards, sheets and choice blocks. Never pill shaped. */
export const Radius = { control: 10, sheet: 22 } as const;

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

/** Surface colors for line drawings (court glyphs), readable on each background. */
export const SurfaceLineColors = {
  light: { ...SurfaceColors, unknown: '#737970' },
  dark: {
    clay: '#E08A63',
    green_clay: '#8DB27A',
    grass: '#7DB46A',
    artificial_grass: '#8FB873',
    hard: '#77A6DA',
    carpet: '#B497C4',
    other: '#93A396',
    unknown: '#93A396',
  },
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
  /** Left and right margin of every screen, so titles, rows and buttons share one edge. */
  gutter: 20,
} as const;

export const BottomTabInset = Platform.select({ ios: 50, android: 80 }) ?? 0;
/** The web preview draws its tab bar over the top of the page; native tabs sit at the bottom. */
export const TopTabInset = Platform.OS === 'web' ? 64 : 0;
export const MaxContentWidth = 800;
