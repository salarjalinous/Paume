import { Image, Pressable, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

const SIZE = 104;

/** A square photo that opens larger. `badge` says where it stands, only when that matters. */
export function PhotoThumb({
  url,
  label,
  badge = null,
  onPress,
  testID,
}: {
  url: string | null;
  label: string;
  badge?: string | null;
  onPress: () => void;
  testID?: string;
}) {
  const theme = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="imagebutton"
      accessibilityLabel={badge ? `${label}. ${badge}` : label}
      testID={testID}
      style={({ pressed }) => [styles.thumb, { opacity: pressed ? 0.85 : 1 }]}>
      <View style={[styles.frame, { backgroundColor: theme.backgroundElement }]}>
        {url ? <Image source={{ uri: url }} style={styles.image} resizeMode="cover" accessible={false} /> : null}
      </View>
      {badge ? (
        <ThemedText type="caption" themeColor="textSecondary">
          {badge}
        </ThemedText>
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  thumb: { width: SIZE, gap: Spacing.one },
  frame: { width: SIZE, height: SIZE, borderRadius: Radius.control, overflow: 'hidden' },
  image: { width: '100%', height: '100%' },
});
