import { useSyncExternalStore } from 'react';

import { DEFAULT_THEME, Themes, type ThemeName } from '@/constants/theme';
import { getThemeName, subscribeTheme } from '@/lib/theme/preference';

/**
 * The theme the player picked in settings (Clay by default). The phone's light or dark
 * setting plays no part (founder decision 2026-12-15).
 */
export function useThemeName(): ThemeName {
  // The server render of the web build has no saved choice, so it draws the default.
  return useSyncExternalStore(subscribeTheme, getThemeName, () => DEFAULT_THEME);
}

export function useTheme() {
  return Themes[useThemeName()].colors;
}
