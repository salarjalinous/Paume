import { Platform, StyleSheet, Text, type TextProps } from 'react-native';

import { BrandFonts, Fonts, ThemeColor } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

export type ThemedTextProps = TextProps & {
  type?:
    | 'default'
    | 'title'
    | 'small'
    | 'smallBold'
    | 'subtitle'
    | 'link'
    | 'linkPrimary'
    | 'code'
    | 'heading'
    | 'courtName'
    | 'courtNameSmall'
    | 'quote'
    | 'caption';
  themeColor?: ThemeColor;
};

export function ThemedText({ style, type = 'default', themeColor, ...rest }: ThemedTextProps) {
  const theme = useTheme();

  const color = type === 'linkPrimary' ? theme.accent : theme[themeColor ?? 'text'];
  return <Text style={[{ color }, styles[type], style]} {...rest} />;
}

const styles = StyleSheet.create({
  small: {
    fontFamily: BrandFonts.uiMedium,
    fontSize: 14,
    lineHeight: 20,
  },
  smallBold: {
    fontFamily: BrandFonts.uiSemiBold,
    fontSize: 14,
    lineHeight: 20,
  },
  default: {
    fontFamily: BrandFonts.ui,
    fontSize: 16,
    lineHeight: 24,
  },
  title: {
    fontFamily: BrandFonts.display,
    fontSize: 34,
    lineHeight: 40,
  },
  subtitle: {
    fontFamily: BrandFonts.display,
    fontSize: 24,
    lineHeight: 30,
  },
  link: {
    fontFamily: BrandFonts.uiMedium,
    lineHeight: 30,
    fontSize: 14,
  },
  linkPrimary: {
    fontFamily: BrandFonts.uiMedium,
    lineHeight: 30,
    fontSize: 14,
  },
  /** Section headings: display face, no trailing period. */
  heading: {
    fontFamily: BrandFonts.display,
    fontSize: 22,
    lineHeight: 28,
  },
  /** Court names: display face, upright. */
  courtName: {
    fontFamily: BrandFonts.display,
    fontSize: 22,
    lineHeight: 28,
  },
  courtNameSmall: {
    fontFamily: BrandFonts.display,
    fontSize: 17,
    lineHeight: 22,
  },
  quote: {
    fontFamily: BrandFonts.displayRegular,
    fontSize: 21,
    lineHeight: 29,
  },
  caption: {
    fontFamily: BrandFonts.ui,
    fontSize: 13,
    lineHeight: 19,
  },
  code: {
    fontFamily: Fonts.mono,
    fontWeight: Platform.select({ android: 700 }) ?? 500,
    fontSize: 12,
  },
});
