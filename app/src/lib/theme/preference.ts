import { DEFAULT_THEME, ThemeNames, type ThemeName } from '@/constants/theme';

/**
 * The player's theme, kept on this phone only (founder decision 2026-12-15). It never
 * goes to the server or to analytics. The app opens in Clay until the saved choice is
 * read, which the root layout waits for behind the splash screen.
 */
export const THEME_STORAGE_KEY = 'paume.theme.v1';

type Storage = typeof import('@react-native-async-storage/async-storage').default;

/** Loaded lazily: every screen reads the theme, and Jest has no native AsyncStorage. */
function storage(): Storage | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('@react-native-async-storage/async-storage') as { default?: Storage } & Storage;
    return mod.default ?? mod;
  } catch {
    return null;
  }
}

/** Anything that is not one of the four themes (an old value, a typo, nothing) reads as Clay. */
export function parseThemeName(raw: unknown): ThemeName {
  return (ThemeNames as readonly unknown[]).includes(raw) ? (raw as ThemeName) : DEFAULT_THEME;
}

let current: ThemeName = DEFAULT_THEME;
const listeners = new Set<() => void>();

function publish(next: ThemeName) {
  if (next === current) return;
  current = next;
  listeners.forEach((l) => l());
}

export function getThemeName(): ThemeName {
  return current;
}

export function subscribeTheme(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Reads the saved theme once at launch. Never throws; a failed read leaves Clay. */
export async function loadThemePreference(): Promise<ThemeName> {
  try {
    const raw = await storage()?.getItem(THEME_STORAGE_KEY);
    publish(parseThemeName(raw));
  } catch {
    // Keep the current theme.
  }
  return current;
}

/** Applies the theme at once, then saves it. A failed save still changes this session. */
export async function setThemePreference(name: ThemeName): Promise<void> {
  const next = parseThemeName(name);
  publish(next);
  try {
    await storage()?.setItem(THEME_STORAGE_KEY, next);
  } catch {
    // Not saved; the choice lasts until the app closes.
  }
}

/** Test hook. */
export function resetThemeForTests(): void {
  current = DEFAULT_THEME;
  listeners.clear();
}
