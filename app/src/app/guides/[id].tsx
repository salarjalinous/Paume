import { useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { TextButton } from '@/components/ui/button';
import { ChalkLine } from '@/components/ui/chalk-line';
import { LinkRow } from '@/components/ui/link-row';
import { Screen } from '@/components/ui/screen';
import { Spacing } from '@/constants/theme';
import { useGuideCourts } from '@/hooks/use-guides';
import { track } from '@/lib/analytics';
import { buildGuide, guideTitle, isGuideId, type GuideSection } from '@/lib/guides/guides';
import { courtHref } from '@/lib/navigation';

/**
 * One winter guide (docs/specs/guides.md): a short intro, then venues from the live
 * catalog with their open line and price, each opening its court page. Built on render,
 * so "open now" means now. Analytics learn which guide opened, never a court in it.
 */
export default function GuideScreen() {
  const params = useLocalSearchParams<{ id?: string }>();
  const id = isGuideId(params.id) ? params.id : null;
  const { data, error, reload } = useGuideCourts();
  const guide = useMemo(() => (id && data ? buildGuide(id, data.courts, new Date()) : null), [id, data]);

  useEffect(() => {
    if (id) track('guide_opened', { guide: id });
  }, [id]);

  if (!id) {
    return (
      <Screen underHeader testID="guide-screen">
        <ThemedText type="default" testID="guide-unknown">
          This guide is not available.
        </ThemedText>
      </Screen>
    );
  }

  return (
    <Screen underHeader title={guideTitle(id)} testID="guide-screen">
      <ThemedText type="default" style={styles.intro} testID="guide-intro">
        {guide?.intro ?? ''}
      </ThemedText>
      {!guide ? (
        error ? (
          <View style={styles.block}>
            <ThemedText type="small" themeColor="textSecondary" testID="guide-error">
              Could not load the catalog. Check your connection and try again.
            </ThemedText>
            <TextButton label="Try again" onPress={reload} testID="guide-retry" />
          </View>
        ) : (
          <ThemedText type="small" themeColor="textSecondary" testID="guide-loading">
            Reading the catalog
          </ThemedText>
        )
      ) : (
        <>
          {guide.sections.map((s, i) => (
            <GuideSectionView key={s.title ?? i} section={s} index={i} />
          ))}
          {guide.note ? (
            <ThemedText type="caption" themeColor="textSecondary" style={styles.after} testID="guide-note">
              {guide.note}
            </ThemedText>
          ) : null}
          {guide.credits.length ? (
            <ThemedText type="caption" themeColor="textSecondary" style={styles.after} testID="guide-credits">
              {guide.credits.join('. ')}
            </ThemedText>
          ) : null}
          {data?.source === 'sample' ? (
            <ThemedText type="caption" themeColor="textSecondary" style={styles.after}>
              Example courts in this preview build, not the live catalog
            </ThemedText>
          ) : null}
        </>
      )}
    </Screen>
  );
}

function GuideSectionView({ section, index }: { section: GuideSection; index: number }) {
  return (
    <View style={styles.section} testID={`guide-section-${index}`}>
      <ChalkLine />
      {section.title ? (
        <ThemedText type="heading" accessibilityRole="header" style={styles.heading}>
          {section.title}
        </ThemedText>
      ) : null}
      {section.entries.length ? (
        <View style={styles.rows}>
          {section.entries.map((e) => (
            <LinkRow
              key={e.courtId}
              href={courtHref(e.courtId)}
              surface={e.surface}
              title={e.name}
              subtitle={e.facts}
              detail={e.open}
              note={e.price}
              testID={`guide-court-${e.courtId}`}
            />
          ))}
        </View>
      ) : section.empty ? (
        <ThemedText type="small" themeColor="textSecondary" style={styles.empty} testID={`guide-empty-${index}`}>
          {section.empty}
        </ThemedText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  intro: { marginTop: Spacing.three },
  block: { marginTop: Spacing.four, gap: Spacing.two },
  section: { marginTop: Spacing.five },
  heading: { marginTop: Spacing.four },
  rows: { marginTop: Spacing.three, gap: Spacing.three },
  empty: { marginTop: Spacing.three },
  after: { marginTop: Spacing.four },
});
