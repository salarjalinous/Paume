import { Linking, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { TextButton } from '@/components/ui/button';
import { Spacing } from '@/constants/theme';
import { NYC_311_PARKS_URL, shows311 } from '@/lib/courts/reports';

/**
 * On NYC Parks courts, a link to the city's 311 park maintenance page (docs/specs/court-reports.md).
 * Paume only opens the page in the browser: nothing about the player or the court is sent.
 */
export function Report311({ court }: { court: { sourceName: string } }) {
  if (!shows311(court)) return null;
  return (
    <View style={styles.wrap} testID="court-311">
      <TextButton
        label="Report a problem to NYC 311"
        accessibilityLabel="Report a problem to NYC 311. Opens the city's park maintenance page"
        onPress={() => Linking.openURL(NYC_311_PARKS_URL).catch(() => {})}
        testID="court-311-link"
      />
      <ThemedText type="caption" themeColor="textSecondary">
        Broken nets, cracked surface, or lights out? NYC Parks fixes these through 311. Opens the city&apos;s page; Paume sends
        nothing.
      </ThemedText>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { marginTop: Spacing.four, gap: Spacing.one },
});
