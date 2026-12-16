import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { useTheme } from '@/hooks/use-theme';

/** Line weight of a chalk court line, in points. */
export const CHALK_LINE = 1.5;
/** Length of the center mark: short, like a real one, but long enough to read as drawn. */
const MARK = 9;

/**
 * A chalk court line between sections: a baseline with its center mark, the short tick a
 * real baseline has where the server stands, pointing down into the section it opens.
 * Drawn with views, so it stays crisp at any width and takes the theme's chalk color.
 * Decoration only: hidden from screen readers.
 */
export function ChalkLine({ style, testID }: { style?: StyleProp<ViewStyle>; testID?: string }) {
  const theme = useTheme();
  return (
    <View
      style={[styles.wrap, style]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      pointerEvents="none"
      testID={testID}>
      <View style={[styles.line, { backgroundColor: theme.chalk }]} />
      <View style={[styles.mark, { backgroundColor: theme.chalk }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { height: MARK, width: '100%' },
  line: { height: CHALK_LINE, borderRadius: CHALK_LINE / 2 },
  mark: {
    position: 'absolute',
    top: 0,
    left: '50%',
    marginLeft: -CHALK_LINE / 2,
    width: CHALK_LINE,
    height: MARK,
    borderRadius: CHALK_LINE / 2,
  },
});
