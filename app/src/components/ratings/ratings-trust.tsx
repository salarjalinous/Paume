import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { TextButton } from '@/components/ui/button';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useSession } from '@/lib/auth/session';
import {
  comparedMeters,
  RATINGS_REPORT_REASONS,
  reportRatings,
  type MeterSpread,
  type RatingTrust,
  type TrustGroup,
} from '@/lib/ratings/trust';
import { sheet } from '@/lib/social/api';

type ReportState = { kind: 'idle' } | { kind: 'sending' } | { kind: 'sent' } | { kind: 'failed'; message: string };

const BAR_HEIGHT = 28;

/** "3 players chose 5, 1 chose 3": the spread in words for screen readers. */
export function spreadLabel(s: MeterSpread): string {
  const parts = [5, 4, 3, 2, 1]
    .map((v) => ({ v, n: s.counts[v - 1] }))
    .filter((x) => x.n > 0)
    .map((x, i) => `${x.n} ${i === 0 ? (x.n === 1 ? 'player chose' : 'players chose') : 'chose'} ${x.v}`);
  return `${s.label}, ${s.n} players: ${parts.join(', ')}`;
}

/** "Regulars (3 visits or more, 5 players) say surface 4.2 of 5 from 5": when only one group has enough. */
export function groupLine(name: string, qualifier: string | null, g: TrustGroup): string {
  const meters = g.meters.map((m) => `${m.label.toLowerCase()} ${m.mean.toFixed(1)} of 5 from ${m.n}`).join(', ');
  return `${name} (${[qualifier, `${g.players} players`].filter(Boolean).join(', ')}) say ${meters}`;
}

/**
 * Under a court's meters: how players answered (the spread from 1 to 5 per meter, drawn as
 * five plain bars), what regulars say beside first visits, and a way to report the court's
 * ratings (Rule 5). Aggregates only, each from 3 answers or more (Rule 2). The figures stay
 * folded away until asked for, so the page leads with the meters themselves.
 */
export function RatingsTrust({
  trust,
  courtId,
  courtName,
}: {
  trust: RatingTrust;
  courtId: string;
  courtName: string;
}) {
  const theme = useTheme();
  const session = useSession();
  const [open, setOpen] = useState(false);
  const [report, setReport] = useState<ReportState>({ kind: 'idle' });
  const compared = comparedMeters(trust);
  const hasFigures = trust.spread.length > 0 || !!trust.regulars || !!trust.firstVisits;

  function onReport() {
    if (report.kind === 'sending') return;
    if (!session) {
      router.push({ pathname: '/sign-in', params: { next: 'court' } });
      return;
    }
    sheet(
      'Why are you reporting these ratings?',
      RATINGS_REPORT_REASONS.map((r) => r.label),
      undefined,
      async (i) => {
        setReport({ kind: 'sending' });
        try {
          await reportRatings(courtId, courtName, RATINGS_REPORT_REASONS[i].value);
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
    <View style={styles.wrap} testID="ratings-trust">
      {hasFigures ? (
        <TextButton
          label={open ? 'Hide how players answered' : 'How players answered'}
          onPress={() => setOpen((o) => !o)}
          testID="ratings-trust-toggle"
        />
      ) : null}
      {open && hasFigures ? (
        <View style={styles.body} testID="ratings-trust-body">
          {trust.spread.map((s) => {
            const max = Math.max(...s.counts, 1);
            return (
              <View
                key={s.id}
                style={styles.spread}
                accessible
                accessibilityLabel={spreadLabel(s)}
                testID={`ratings-spread-${s.id}`}>
                <ThemedText type="small" style={styles.flex}>
                  {s.label}
                </ThemedText>
                <View style={styles.bars}>
                  {s.counts.map((n, i) => (
                    <View key={i} style={styles.barCol}>
                      <View style={[styles.barTrack, { height: BAR_HEIGHT }]}>
                        <View
                          style={{
                            height: n ? Math.max(2, Math.round((n / max) * BAR_HEIGHT)) : 0,
                            backgroundColor: theme.accent,
                          }}
                        />
                      </View>
                      <View style={[styles.base, { backgroundColor: theme.meterEmpty }]} />
                      <ThemedText type="caption" themeColor="textSecondary" style={styles.barLabel}>
                        {i + 1}
                      </ThemedText>
                    </View>
                  ))}
                </View>
              </View>
            );
          })}

          {compared.length ? (
            <View style={styles.groups} testID="ratings-regulars">
              <ThemedText type="caption" themeColor="textSecondary">
                {`Regulars have ${trust.regularVisits} visits or more (${trust.regulars!.players} players); first visits are ${trust.firstVisits!.players} players.`}
              </ThemedText>
              {compared.map((c) => (
                <ThemedText key={c.id} type="small" testID={`ratings-regulars-${c.id}`}>
                  {`${c.label}: regulars ${c.regulars.mean.toFixed(1)}, first visits ${c.firstVisits.mean.toFixed(1)} of 5`}
                </ThemedText>
              ))}
            </View>
          ) : trust.regulars || trust.firstVisits ? (
            <ThemedText type="small" testID="ratings-regulars">
              {trust.regulars
                ? groupLine('Regulars', `${trust.regularVisits} visits or more`, trust.regulars)
                : groupLine('First visits', null, trust.firstVisits!)}
            </ThemedText>
          ) : null}
        </View>
      ) : null}

      {report.kind === 'sent' ? (
        <ThemedText type="caption" themeColor="textSecondary" accessibilityLiveRegion="polite" testID="ratings-reported">
          Thanks for the report. A moderator looks at every report within a day.
        </ThemedText>
      ) : (
        <>
          <Pressable
            onPress={onReport}
            disabled={report.kind === 'sending'}
            accessibilityRole="button"
            accessibilityLabel="Report these ratings"
            accessibilityState={{ busy: report.kind === 'sending' }}
            hitSlop={8}
            testID="ratings-report"
            style={styles.report}>
            <ThemedText type="caption" themeColor="textSecondary">
              Report these ratings
            </ThemedText>
          </Pressable>
          {report.kind === 'failed' ? (
            <ThemedText type="caption" themeColor="textSecondary" testID="ratings-report-error">
              {report.message}
            </ThemedText>
          ) : null}
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: Spacing.one },
  flex: { flex: 1 },
  body: { gap: Spacing.two },
  spread: { flexDirection: 'row', alignItems: 'flex-end', gap: Spacing.three, minHeight: 44 },
  bars: { flexDirection: 'row', gap: 6 },
  barCol: { width: 16, alignItems: 'stretch' },
  barTrack: { justifyContent: 'flex-end' },
  base: { height: 1 },
  barLabel: { textAlign: 'center', fontSize: 11, lineHeight: 14 },
  groups: { gap: Spacing.one, marginTop: Spacing.one },
  report: { minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' },
});
