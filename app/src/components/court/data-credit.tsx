import { Linking, Pressable, type StyleProp, type TextStyle } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { OSM_COPYRIGHT_URL } from '@/lib/legal/links';

/** True when a credit line names OpenStreetMap, so it must link to its copyright page. */
export const isOsmCredit = (text: string) => /OpenStreetMap/.test(text);

/**
 * A data source credit in caption type. One that names OpenStreetMap opens
 * openstreetmap.org/copyright (ODbL attribution asks for the link); any other stays text.
 */
export function DataCredit({ text, style, testID }: { text: string; style?: StyleProp<TextStyle>; testID?: string }) {
  const line = (
    <ThemedText type="caption" themeColor="textSecondary" style={style} testID={testID}>
      {text}
    </ThemedText>
  );
  if (!isOsmCredit(text)) return line;
  return (
    <Pressable
      onPress={() => Linking.openURL(OSM_COPYRIGHT_URL).catch(() => {})}
      accessibilityRole="link"
      accessibilityLabel={text}
      accessibilityHint="Opens the OpenStreetMap copyright page"
      hitSlop={6}
      testID={testID ? `${testID}-link` : 'osm-credit-link'}>
      {line}
    </Pressable>
  );
}
