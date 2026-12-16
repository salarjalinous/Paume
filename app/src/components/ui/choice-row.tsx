import { Pressable, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Radius } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

type Option<T extends string> = { id: T; label: string };

/**
 * One choice from a short row of flat blocks (wait time, courts free). Never pill shaped.
 * Tapping the chosen block again clears it.
 */
export function ChoiceRow<T extends string>({
  label,
  options,
  value,
  onChange,
  testID,
}: {
  label: string;
  options: readonly Option<T>[];
  value: T | null;
  onChange: (v: T | null) => void;
  testID?: string;
}) {
  const theme = useTheme();
  return (
    <View style={styles.row} accessibilityRole="radiogroup" accessibilityLabel={label} testID={testID}>
      {options.map((o) => {
        const on = o.id === value;
        return (
          <Pressable
            key={o.id}
            accessibilityRole="radio"
            accessibilityState={{ checked: on }}
            accessibilityLabel={o.label}
            testID={testID ? `${testID}-${o.id}` : undefined}
            onPress={() => onChange(on ? null : o.id)}
            style={[styles.block, { backgroundColor: on ? theme.text : theme.backgroundElement }]}>
            <ThemedText
              type="small"
              style={{
                color: on ? theme.background : theme.text,
                fontSize: 13,
                textAlign: 'center',
              }}
              // Two lines, so "Under 15 min" fits a 390 pt screen instead of cutting off.
              numberOfLines={2}>
              {o.label}
            </ThemedText>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: 6 },
  block: {
    flex: 1,
    minHeight: 44,
    borderRadius: Radius.control,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
});
