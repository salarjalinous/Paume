import { Themes } from '@/constants/theme';
import { useThemeName } from '@/hooks/use-theme';

/**
 * Light or dark for native pieces (status bar, map style, the Apple button), taken from
 * the chosen theme, never from the phone's appearance setting.
 */
export function useColorScheme(): 'light' | 'dark' {
  return Themes[useThemeName()].scheme;
}
