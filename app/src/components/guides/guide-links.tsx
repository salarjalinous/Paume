import type { Href } from 'expo-router';
import { StyleSheet, View } from 'react-native';

import { LinkRow } from '@/components/ui/link-row';
import { Spacing } from '@/constants/theme';
import { GUIDE_IDS, guideTitle, type Guide, type GuideId } from '@/lib/guides/guides';

/** What each guide is, for links shown before any catalog data has loaded (Home). */
export const GUIDE_SUBTITLES: Record<GuideId, string> = {
  bubbles: 'Winter domes over outdoor courts, open now or soon',
  'cheapest-indoor': 'Indoor court time anyone can book, lowest price first',
  lights: 'Places to play after dark, open now',
  clay: 'Every red and green clay court, open ones first',
};

export const guideHref = (id: GuideId): Href => ({ pathname: '/guides/[id]', params: { id } }) as unknown as Href;
export const guidesHref: Href = '/guides' as Href;

/**
 * The winter guides as rows. With built `guides`, each row says what the live catalog
 * holds ("4 bubbles open or opening soon"); without, a fixed line says what the guide is.
 */
export function GuideLinks({ guides, testID }: { guides?: readonly Guide[]; testID?: string }) {
  const byId = new Map((guides ?? []).map((g) => [g.id, g]));
  return (
    <View style={styles.rows} testID={testID}>
      {GUIDE_IDS.map((id) => (
        <LinkRow
          key={id}
          href={guideHref(id)}
          title={guideTitle(id)}
          subtitle={byId.get(id)?.blurb ?? GUIDE_SUBTITLES[id]}
          testID={`guide-link-${id}`}
        />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  rows: { gap: Spacing.three },
});
