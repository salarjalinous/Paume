import { useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo } from 'react';
import { Linking, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { TextButton } from '@/components/ui/button';
import { ChalkLine } from '@/components/ui/chalk-line';
import { LinkRow } from '@/components/ui/link-row';
import { Panel, PanelRow } from '@/components/ui/panel';
import { Screen } from '@/components/ui/screen';
import { Spacing } from '@/constants/theme';
import { useGuideCourts } from '@/hooks/use-guides';
import { track } from '@/lib/analytics';
import { buildGuide, guideTitle, isGuideId, type GuideId, type GuideSection } from '@/lib/guides/guides';
import { checkedLine, editorialGuide, isEditorialGuideId, type EditorialGuide } from '@/lib/guides/permits';
import { courtHref, permitHref } from '@/lib/navigation';

/**
 * One winter guide (docs/specs/guides.md): a short intro, then venues from the live
 * catalog with their open line and price, each opening its court page. Built on render,
 * so "open now" means now. Analytics learn which guide opened, never a court in it.
 */
export default function GuideScreen() {
  const params = useLocalSearchParams<{ id?: string }>();
  if (isEditorialGuideId(params.id)) return <EditorialGuideScreen guide={editorialGuide(params.id)} />;
  return <CatalogGuideScreen id={isGuideId(params.id) ? params.id : null} />;
}

/**
 * An editorial guide ("How NYC permits work"): written text with the NYC Parks pages it was
 * checked against and the date, not a list built from the catalog.
 */
function EditorialGuideScreen({ guide }: { guide: EditorialGuide }) {
  useEffect(() => {
    track('guide_opened', { guide: guide.id });
  }, [guide.id]);
  return (
    <Screen underHeader title={guide.title} testID="guide-screen">
      <ThemedText type="default" style={styles.intro} testID="guide-intro">
        {guide.intro}
      </ThemedText>
      {guide.sections.map((s, i) => (
        <View key={s.title} style={styles.section} testID={`guide-section-${i}`}>
          <ChalkLine />
          <ThemedText type="heading" accessibilityRole="header" style={styles.heading}>
            {s.title}
          </ThemedText>
          {s.paragraphs.map((p) => (
            <ThemedText key={p} type="default" style={styles.paragraph}>
              {p}
            </ThemedText>
          ))}
          {s.rows ? (
            <Panel style={styles.paragraph} testID={`guide-prices-${i}`}>
              {s.rows.map((r, j) => (
                <PanelRow key={r.label} first={j === 0} style={styles.priceRow} accessible accessibilityLabel={`${r.label}: ${r.value}`}>
                  <ThemedText type="small" style={styles.priceLabel}>
                    {r.label}
                  </ThemedText>
                  <ThemedText type="smallBold">{r.value}</ThemedText>
                </PanelRow>
              ))}
            </Panel>
          ) : null}
        </View>
      ))}
      {guide.id === 'permits' ? (
        <View style={styles.after}>
          <LinkRow href={permitHref} title="Your permit" subtitle="Add yours and get one reminder" testID="guide-permit-wallet" />
        </View>
      ) : null}
      <View style={styles.section} testID="guide-sources">
        <ChalkLine />
        <ThemedText type="caption" themeColor="textSecondary" style={styles.heading} testID="guide-checked">
          {checkedLine(guide)}
        </ThemedText>
        {guide.sources.map((src) => (
          <TextButton key={src.url} label={src.label} onPress={() => Linking.openURL(src.url)} testID={`guide-source-${src.url}`} />
        ))}
      </View>
    </Screen>
  );
}

function CatalogGuideScreen({ id }: { id: GuideId | null }) {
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
  paragraph: { marginTop: Spacing.three },
  priceRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.three, paddingVertical: Spacing.two },
  priceLabel: { flex: 1 },
  after: { marginTop: Spacing.four },
});
