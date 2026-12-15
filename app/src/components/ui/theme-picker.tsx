import { Pressable, StyleSheet, View } from 'react-native';

import { CourtGlyph } from '@/components/court/court-glyph';
import { ThemedText } from '@/components/themed-text';
import { Icon } from '@/components/ui/icon';
import { Spacing, ThemeNames, Themes } from '@/constants/theme';
import { useTheme, useThemeName } from '@/hooks/use-theme';
import { setThemePreference } from '@/lib/theme/preference';

/**
 * Theme in settings: Clay, Grass, Hard court or Dark (founder decision 2026-12-15).
 * Each choice shows a small court drawn in that theme's accent on that theme's paper.
 * The choice stays on this phone.
 */
export function ThemePicker() {
  const theme = useTheme();
  const selected = useThemeName();
  return (
    <View style={styles.section}>
      <ThemedText type="courtNameSmall" accessibilityRole="header">
        Theme
      </ThemedText>
      <View accessibilityRole="radiogroup" accessibilityLabel="Theme" testID="theme-picker">
        {ThemeNames.map((name) => {
          const option = Themes[name];
          const on = name === selected;
          return (
            <Pressable
              key={name}
              accessibilityRole="radio"
              accessibilityState={{ checked: on, selected: on }}
              accessibilityLabel={`${option.label} theme`}
              testID={`theme-${name}`}
              onPress={() => setThemePreference(name)}
              style={styles.row}>
              <View style={[styles.swatch, { backgroundColor: option.colors.backgroundElement }]}>
                <CourtGlyph surface="unknown" size="list" orientation="landscape" color={option.colors.accent} />
              </View>
              <ThemedText style={styles.label}>{option.label}</ThemedText>
              {on ? <Icon name="checkmark" size={16} color={theme.accent} /> : null}
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: Spacing.one, paddingTop: Spacing.two },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.three, minHeight: 48 },
  swatch: { width: 52, height: 32, borderRadius: 6, alignItems: 'center', justifyContent: 'center' },
  label: { flex: 1 },
});
