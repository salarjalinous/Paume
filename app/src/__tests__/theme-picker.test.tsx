import AsyncStorage from '@react-native-async-storage/async-storage';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import { ThemedText } from '@/components/themed-text';
import { ThemePicker } from '@/components/ui/theme-picker';
import { Themes } from '@/constants/theme';
import { getThemeName, resetThemeForTests, THEME_STORAGE_KEY } from '@/lib/theme/preference';

jest.mock('@react-native-async-storage/async-storage', () =>
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

beforeEach(async () => {
  resetThemeForTests();
  await AsyncStorage.clear();
});

function Screen() {
  return (
    <>
      <ThemedText type="linkPrimary" testID="sample">
        Check in
      </ThemedText>
      <ThemePicker />
    </>
  );
}

it('lists the four themes as a labelled radio group with Clay selected', async () => {
  await render(<Screen />);
  expect(screen.getByTestId('theme-picker').props.accessibilityRole).toBe('radiogroup');
  for (const [name, label] of [
    ['clay', 'Clay theme'],
    ['grass', 'Grass theme'],
    ['hardcourt', 'Hard court theme'],
    ['dark', 'Dark theme'],
  ]) {
    const radio = screen.getByTestId(`theme-${name}`);
    expect(radio.props.accessibilityRole).toBe('radio');
    expect(radio.props.accessibilityLabel).toBe(label);
    expect(radio.props.accessibilityState).toEqual({ checked: name === 'clay', selected: name === 'clay' });
  }
});

it.each(['grass', 'hardcourt', 'dark', 'clay'] as const)(
  'choosing %s applies it app-wide and saves it',
  async (name) => {
    await render(<Screen />);
    await fireEvent.press(screen.getByTestId(`theme-${name}`));
    await waitFor(() => expect(getThemeName()).toBe(name));
    expect(screen.getByTestId(`theme-${name}`).props.accessibilityState.checked).toBe(true);
    expect(screen.getByTestId('sample')).toHaveStyle({ color: Themes[name].colors.accent });
    await waitFor(async () => expect(await AsyncStorage.getItem(THEME_STORAGE_KEY)).toBe(name));
  },
);
