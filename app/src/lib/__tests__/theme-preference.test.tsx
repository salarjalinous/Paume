import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, render, screen } from '@testing-library/react-native';
import { Appearance, Text } from 'react-native';

import { Colors, Themes } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { useTheme, useThemeName } from '@/hooks/use-theme';
import {
  getThemeName,
  loadThemePreference,
  parseThemeName,
  resetThemeForTests,
  setThemePreference,
  THEME_STORAGE_KEY,
} from '@/lib/theme/preference';

jest.mock('@react-native-async-storage/async-storage', () =>
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

function Probe() {
  const name = useThemeName();
  const colors = useTheme();
  const scheme = useColorScheme();
  return <Text testID="probe">{`${name} ${scheme} ${colors.accent} ${colors.background}`}</Text>;
}

beforeEach(async () => {
  resetThemeForTests();
  await AsyncStorage.clear();
  jest.restoreAllMocks();
});

describe('parseThemeName', () => {
  it.each(['clay', 'grass', 'hardcourt', 'dark'])('keeps %s', (name) => {
    expect(parseThemeName(name)).toBe(name);
  });

  it.each([null, undefined, '', 'light', 'Dark', 'night', 42, {}])('reads %p as Clay', (raw) => {
    expect(parseThemeName(raw)).toBe('clay');
  });
});

describe('theme preference', () => {
  it('defaults to Clay with nothing saved', async () => {
    expect(getThemeName()).toBe('clay');
    await expect(loadThemePreference()).resolves.toBe('clay');
  });

  it('saves the choice on the phone and reads it back at the next launch', async () => {
    await setThemePreference('hardcourt');
    expect(await AsyncStorage.getItem(THEME_STORAGE_KEY)).toBe('hardcourt');
    resetThemeForTests();
    expect(getThemeName()).toBe('clay');
    await expect(loadThemePreference()).resolves.toBe('hardcourt');
    expect(getThemeName()).toBe('hardcourt');
  });

  it('falls back to Clay for an unknown saved value', async () => {
    await AsyncStorage.setItem(THEME_STORAGE_KEY, 'neon');
    await expect(loadThemePreference()).resolves.toBe('clay');
  });

  it('keeps Clay when storage fails', async () => {
    jest.spyOn(AsyncStorage, 'getItem').mockRejectedValueOnce(new Error('disk'));
    await expect(loadThemePreference()).resolves.toBe('clay');
  });

  it('still changes the theme for this session when saving fails', async () => {
    jest.spyOn(AsyncStorage, 'setItem').mockRejectedValueOnce(new Error('disk'));
    await setThemePreference('grass');
    expect(getThemeName()).toBe('grass');
  });
});

describe('useTheme', () => {
  it.each(['clay', 'grass', 'hardcourt', 'dark'] as const)('gives the %s colors when chosen', async (name) => {
    await setThemePreference(name);
    await render(<Probe />);
    const t = Themes[name];
    expect(screen.getByTestId('probe').props.children).toBe(
      `${name} ${t.scheme} ${t.colors.accent} ${t.colors.background}`,
    );
  });

  it('re-renders when the theme changes', async () => {
    await render(<Probe />);
    expect(screen.getByTestId('probe').props.children).toContain('clay light');
    await act(() => setThemePreference('dark'));
    expect(screen.getByTestId('probe').props.children).toBe(
      `dark dark ${Colors.dark.accent} ${Colors.dark.background}`,
    );
  });

  it('ignores the phone being in dark mode', async () => {
    jest.spyOn(Appearance, 'getColorScheme').mockReturnValue('dark');
    await render(<Probe />);
    expect(screen.getByTestId('probe').props.children).toBe(
      `clay light ${Colors.light.accent} ${Colors.light.background}`,
    );
  });
});
