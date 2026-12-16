import { StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { LinkRow } from '@/components/ui/link-row';
import { Screen } from '@/components/ui/screen';
import { Section } from '@/components/ui/section';
import { Spacing } from '@/constants/theme';
import { useCourts } from '@/hooks/use-courts';
import { useGuideCourts } from '@/hooks/use-guides';
import { useSavedCourts } from '@/hooks/use-saved-courts';
import type { Court } from '@/lib/courts/types';
import { courtHref, permitGuideHref, permitHref } from '@/lib/navigation';
import { SAVED_KINDS, savedList } from '@/lib/saved/saved';
import { bubbleSeasonRows, savedSeasonRows } from '@/lib/seasons/calendar';
import { parksSeasonLine } from '@/lib/seasons/parks';

/**
 * Season calendar (docs/specs/seasons-permits.md): when NYC Parks outdoor courts open and
 * close, which of your saved courts are open now, and when winter bubbles go up and come
 * down. Everything comes from the live catalog and the NYC Parks rule; nothing about the
 * player leaves the phone but the saved list they already keep.
 */
export default function SeasonsScreen() {
  const now = new Date();
  const saved = useSavedCourts();
  const all = [...saved.wantToPlay, ...saved.favorites];
  const ids = savedList(
    all.map((s) => ({ ...s, kind: SAVED_KINDS[0] })),
    SAVED_KINDS[0],
  ).map((s) => s.courtId);
  const lookup = useCourts(ids);
  const courts = ids.map((id) => lookup.get(id)).filter((c): c is Court => !!c);
  const savedRows = savedSeasonRows(courts, now);
  const guides = useGuideCourts();
  const bubbles = guides.data ? bubbleSeasonRows(guides.data.courts, now) : null;
  const credits = bubbles ? [...new Set(bubbles.map((b) => b.credit))] : [];

  return (
    <Screen underHeader testID="seasons-screen">
      <Section title="NYC Parks outdoor courts" rule={false} gap={Spacing.two} testID="seasons-parks">
        <ThemedText testID="seasons-parks-line">{parksSeasonLine(now)}</ThemedText>
        <ThemedText type="small" themeColor="textSecondary">
          The season runs from the first Saturday in April to the Sunday before Thanksgiving. In 2025, permits went on
          sale in March.
        </ThemedText>
        <View style={styles.rows}>
          <LinkRow
            href={permitGuideHref}
            title="How NYC permits work"
            subtitle="Prices, single play, where to buy"
            testID="seasons-permit-guide"
          />
          <LinkRow
            href={permitHref}
            title="Your permit"
            subtitle="Note when yours runs out and get one reminder"
            testID="seasons-permit-wallet"
          />
        </View>
      </Section>

      <Section title="Your saved courts" gap={Spacing.two} testID="seasons-saved">
        {saved.status === 'signed-out' ? (
          <ThemedText type="small" themeColor="textSecondary" testID="seasons-saved-signed-out">
            Sign in and save courts to see here which are open now.
          </ThemedText>
        ) : saved.status === 'loading' || (lookup.loading && savedRows.length === 0) ? (
          <ThemedText type="small" themeColor="textSecondary">
            Loading your courts
          </ThemedText>
        ) : savedRows.length === 0 ? (
          <ThemedText type="small" themeColor="textSecondary" testID="seasons-saved-empty">
            Save a court from its page to see here when it is open.
          </ThemedText>
        ) : (
          <View style={styles.rows}>
            {savedRows.map((r) => (
              <LinkRow
                key={r.courtId}
                href={courtHref(r.courtId)}
                title={r.name}
                subtitle={r.open ? 'Open now' : 'Not open now'}
                detail={r.line}
                testID={`seasons-saved-${r.courtId}`}
              />
            ))}
          </View>
        )}
      </Section>

      <Section title="Winter bubbles" gap={Spacing.two} testID="seasons-bubbles">
        {bubbles === null ? (
          <ThemedText type="small" themeColor="textSecondary">
            {guides.error ? 'Could not load the catalog. Check your connection.' : 'Reading the catalog'}
          </ThemedText>
        ) : bubbles.length === 0 ? (
          <ThemedText type="small" themeColor="textSecondary" testID="seasons-bubbles-empty">
            No bubble in the catalog lists its season yet.
          </ThemedText>
        ) : (
          <View style={styles.rows}>
            {bubbles.map((b) => (
              <LinkRow
                key={b.courtId}
                href={courtHref(b.courtId)}
                title={b.name}
                subtitle={b.dates}
                detail={b.state}
                testID={`seasons-bubble-${b.courtId}`}
              />
            ))}
          </View>
        )}
        {credits.length ? (
          <ThemedText type="caption" themeColor="textSecondary" testID="seasons-credits">
            {`Season dates from the catalog. ${credits.join('. ')}`}
          </ThemedText>
        ) : null}
      </Section>
    </Screen>
  );
}

const styles = StyleSheet.create({
  rows: { gap: Spacing.three, marginTop: Spacing.two },
});
