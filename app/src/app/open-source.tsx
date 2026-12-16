import { useState } from 'react';
import { Linking, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { TextButton } from '@/components/ui/button';
import { Screen } from '@/components/ui/screen';
import { Section } from '@/components/ui/section';
import { Spacing } from '@/constants/theme';
import { FONT_NOTICES, licenseCounts, OFL_TEXT, PACKAGE_NOTICES } from '@/lib/legal/notices';

/**
 * Open source notices, from Settings: the bundled fonts with their copyright and licence
 * (the full SIL Open Font License one tap away), then every npm package in the production
 * install by licence. The package list comes from `npm run licenses`.
 */
export default function OpenSourceScreen() {
  const [ofl, setOfl] = useState(false);
  const [all, setAll] = useState(false);
  const counts = licenseCounts();

  return (
    <Screen underHeader testID="open-source-screen">
      <ThemedText themeColor="textSecondary">
        Paume is built with open source software. Thank you to everyone who made it.
      </ThemedText>

      <Section title="Fonts" testID="open-source-fonts">
        {FONT_NOTICES.map((f) => (
          <View key={f.name} style={styles.item} testID={`open-source-font-${f.name}`}>
            <ThemedText type="smallBold">{f.name}</ThemedText>
            <ThemedText type="small" themeColor="textSecondary">
              {f.use}. {f.copyright}. {f.license}.
            </ThemedText>
          </View>
        ))}
        <TextButton
          label={ofl ? 'Hide the Open Font License' : 'Read the Open Font License'}
          onPress={() => setOfl((o) => !o)}
          testID="open-source-ofl-toggle"
        />
        {ofl ? (
          <ThemedText type="caption" themeColor="textSecondary" testID="open-source-ofl">
            {OFL_TEXT}
          </ThemedText>
        ) : null}
        <TextButton
          label="Read the Apache License 2.0"
          onPress={() => Linking.openURL('https://www.apache.org/licenses/LICENSE-2.0').catch(() => {})}
          testID="open-source-apache"
        />
      </Section>

      <Section title="Packages" testID="open-source-packages">
        <ThemedText type="small" themeColor="textSecondary" testID="open-source-counts">
          {`${PACKAGE_NOTICES.length} packages: ${counts.map((c) => `${c.license} ${c.count}`).join(', ')}.`}
        </ThemedText>
        <TextButton
          label={all ? 'Hide the packages' : `Show all ${PACKAGE_NOTICES.length} packages`}
          onPress={() => setAll((a) => !a)}
          testID="open-source-all"
        />
        {all ? (
          <View testID="open-source-list">
            {PACKAGE_NOTICES.map((p) => (
              <ThemedText key={`${p.name}@${p.version}`} type="caption" style={styles.row}>
                {p.name} {p.version}
                <ThemedText type="caption" themeColor="textSecondary">
                  {`  ${p.license}`}
                </ThemedText>
              </ThemedText>
            ))}
          </View>
        ) : null}
        <ThemedText type="caption" themeColor="textSecondary">
          Each package&apos;s full licence text is in its source, on npmjs.com.
        </ThemedText>
      </Section>
    </Screen>
  );
}

const styles = StyleSheet.create({
  item: { gap: Spacing.one, marginBottom: Spacing.three },
  row: { paddingVertical: 2 },
});
