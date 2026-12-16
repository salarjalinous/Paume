import { router } from 'expo-router';
import { useState } from 'react';
import { Linking, Pressable, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { TextButton } from '@/components/ui/button';
import { CHALK_LINE } from '@/components/ui/chalk-line';
import { Section } from '@/components/ui/section';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useSession } from '@/lib/auth/session';
import {
  BRIEF_REPORT_REASONS,
  briefCredit,
  reportBrief,
  sourceLabel,
  THIN_LINE,
  thinSaysMore,
  type CourtBrief as Brief,
} from '@/lib/courts/brief';
import { sheet } from '@/lib/social/api';

type Props = {
  /** The newest brief, or null: then nothing renders. */
  brief: Brief | null;
  now?: Date;
};

type ReportState = { kind: 'idle' } | { kind: 'sending' } | { kind: 'sent' } | { kind: 'failed'; message: string };

/**
 * "Word on the court": what public pages and Paume players say about a court, with how many
 * sources, when it was researched, and a link to every source. The summary is written as
 * reports ("Players on Reddit say ..."); nothing here restates it as fact (Rule 2). A chalk
 * line down its left edge sets it apart as quoted word, not Paume's own. Anyone signed in
 * can report a brief (Rule 5).
 */
export function CourtBrief({ brief, now }: Props) {
  const theme = useTheme();
  const session = useSession();
  const [open, setOpen] = useState(false);
  const [report, setReport] = useState<ReportState>({ kind: 'idle' });
  if (!brief) return null;

  const thin = brief.state === 'thin';
  const showSummary = !thin || thinSaysMore(brief.summary);

  function onReport() {
    if (!brief || report.kind === 'sending') return;
    if (!session) {
      router.push({ pathname: '/sign-in', params: { next: 'court' } });
      return;
    }
    const id = brief.id;
    sheet(
      'Why are you reporting this brief?',
      BRIEF_REPORT_REASONS.map((r) => r.label),
      undefined,
      async (i) => {
        setReport({ kind: 'sending' });
        try {
          await reportBrief(id, BRIEF_REPORT_REASONS[i].value);
          setReport({ kind: 'sent' });
        } catch (e) {
          setReport({
            kind: 'failed',
            message: e instanceof Error ? e.message : 'That did not go through. Check your connection and try again.',
          });
        }
      },
    );
  }

  return (
    <Section title="Word on the court" gap={Spacing.two} testID="court-brief">
      {thin ? <ThemedText testID="court-brief-thin">{THIN_LINE}</ThemedText> : null}
      {showSummary ? (
        <View style={styles.quote}>
          <View style={[styles.bar, { backgroundColor: theme.chalk }]} />
          <ThemedText testID="court-brief-summary" style={styles.quoted}>
            {brief.summary}
          </ThemedText>
        </View>
      ) : null}
      {thin && brief.paumeRatings === 0 ? (
        <ThemedText type="small" themeColor="textSecondary" testID="court-brief-first-rating">
          No Paume ratings here yet. Play, check in, and leave the first one.
        </ThemedText>
      ) : null}

      {showSummary ? (
        <View style={styles.foot}>
          <ThemedText type="caption" themeColor="textSecondary" style={styles.credit} testID="court-brief-credit">
            {briefCredit(brief, now)}
          </ThemedText>
          {brief.sources.length ? (
            <TextButton
              label={open ? 'Hide sources' : 'Sources'}
              onPress={() => setOpen((o) => !o)}
              testID="court-brief-sources-toggle"
            />
          ) : null}
        </View>
      ) : null}
      {showSummary && open && brief.sources.length ? (
        <View testID="court-brief-sources">
          {brief.sources.map((s, i) => (
            <TextButton
              key={`${s.url}-${i}`}
              label={sourceLabel(s, now)}
              onPress={() => Linking.openURL(s.url).catch(() => {})}
              testID={`court-brief-source-${i}`}
            />
          ))}
        </View>
      ) : null}

      {report.kind === 'sent' ? (
        <ThemedText
          type="caption"
          themeColor="textSecondary"
          accessibilityLiveRegion="polite"
          testID="court-brief-reported">
          Thanks for the report. A moderator reviews every report within a day.
        </ThemedText>
      ) : (
        <>
          <Pressable
            onPress={onReport}
            disabled={report.kind === 'sending'}
            accessibilityRole="button"
            accessibilityLabel="Report this brief"
            accessibilityState={{ busy: report.kind === 'sending' }}
            hitSlop={8}
            testID="court-brief-report"
            style={styles.report}>
            <ThemedText type="caption" themeColor="textSecondary">
              Report this brief
            </ThemedText>
          </Pressable>
          {report.kind === 'failed' ? (
            <ThemedText type="caption" themeColor="textSecondary" testID="court-brief-report-error">
              {report.message}
            </ThemedText>
          ) : null}
        </>
      )}
    </Section>
  );
}

const styles = StyleSheet.create({
  quote: { flexDirection: 'row', gap: Spacing.three - 2 },
  bar: { width: CHALK_LINE, borderRadius: CHALK_LINE / 2 },
  quoted: { flex: 1, minWidth: 0 },
  foot: { flexDirection: 'row', alignItems: 'center', gap: Spacing.three },
  credit: { flex: 1, minWidth: 0 },
  report: { minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' },
});
