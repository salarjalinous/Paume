import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActionSheetIOS, Alert, Platform, Pressable, StyleSheet, View } from 'react-native';

import { PhotoQueue } from '@/components/moderation/photo-queue';
import { ThemedText } from '@/components/themed-text';
import { Screen } from '@/components/ui/screen';
import { Section } from '@/components/ui/section';
import { Spacing } from '@/constants/theme';
import {
  actionLabel,
  actionsFor,
  actOnReport,
  confirmBody,
  loadReports,
  reporterLabel,
  sortInbox,
  targetLabel,
  type ModAction,
  type ModReport,
  type ReportStatus,
} from '@/lib/moderation/api';

type Tab = ReportStatus | 'photos';

const VIEWS: { status: Tab; label: string }[] = [
  { status: 'open', label: 'Open' },
  { status: 'photos', label: 'Photos' },
  { status: 'actioned', label: 'Actioned' },
  { status: 'dismissed', label: 'Dismissed' },
];

/** Moderators only: reports from the community, and what was done about each. */
export default function ModerationScreen() {
  const [status, setStatus] = useState<Tab>('open');
  const [rows, setRows] = useState<ModReport[] | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(() => {
    if (status === 'photos') return;
    loadReports(status).then(
      (r) => {
        setRows(status === 'open' ? sortInbox(r) : r);
        setError(null);
      },
      (e) => {
        setRows([]);
        setError(e instanceof Error ? e.message : 'Could not load reports.');
      },
    );
  }, [status]);
  useFocusEffect(reload);

  function act(r: ModReport, action: ModAction) {
    const run = async () => {
      try {
        await actOnReport(r.id, action);
      } catch (e) {
        Alert.alert('That did not go through', e instanceof Error ? e.message : undefined);
      }
      reload();
    };
    if (action === 'dismiss') return run();
    Alert.alert(actionLabel(r, action), confirmBody(r, action), [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Confirm', style: action === 'unsuspend' ? 'default' : 'destructive', onPress: run },
    ]);
  }

  function openActions(r: ModReport) {
    // A photo is decided where it can be seen, with what the automatic check found.
    if (r.target_kind === 'photo' && r.status === 'open') {
      setRows(undefined);
      setStatus('photos');
      return;
    }
    const actions = actionsFor(r);
    if (!actions.length) return;
    const labels = actions.map((a) => actionLabel(r, a));
    if (Platform.OS === 'ios') {
      ActionSheetIOS.showActionSheetWithOptions(
        { title: targetLabel(r), options: [...labels, 'Cancel'], cancelButtonIndex: labels.length },
        (i) => i < labels.length && act(r, actions[i]),
      );
    } else {
      Alert.alert(targetLabel(r), undefined, [
        ...actions.map((a, i) => ({ text: labels[i], onPress: () => act(r, a) })),
        { text: 'Cancel', style: 'cancel' as const },
      ]);
    }
  }

  return (
    <Screen underHeader testID="moderation-screen">
      <View style={styles.views}>
        {VIEWS.map((v) => (
          <Pressable
            key={v.status}
            accessibilityRole="tab"
            accessibilityState={{ selected: v.status === status }}
            hitSlop={8}
            style={styles.view}
            testID={`moderation-view-${v.status}`}
            onPress={() => {
              setRows(undefined);
              setStatus(v.status);
            }}>
            <ThemedText type="default" themeColor={v.status === status ? 'text' : 'textSecondary'}>
              {v.label}
            </ThemedText>
          </Pressable>
        ))}
      </View>
      {status === 'photos' ? (
        <PhotoQueue />
      ) : (
        <Section title={VIEWS.find((v) => v.status === status)!.label} testID="moderation-list">
          {error ? (
            <ThemedText type="default">{error}</ThemedText>
          ) : !rows ? (
            <ThemedText type="caption" themeColor="textSecondary">
              Opening
            </ThemedText>
          ) : rows.length === 0 ? (
            <ThemedText type="default">{status === 'open' ? 'Nothing waiting. Thank you.' : 'None yet.'}</ThemedText>
          ) : (
            rows.map((r) => (
              <Pressable
                key={r.id}
                style={styles.row}
                accessibilityRole="button"
                onPress={() => openActions(r)}
                testID={`report-${r.id}`}>
                <ThemedText type="default">{targetLabel(r)}</ThemedText>
                <ThemedText type="caption" themeColor="textSecondary">
                  {reasonLine(r)}
                </ThemedText>
                {r.details ? <ThemedText type="caption">“{r.details}”</ThemedText> : null}
              </Pressable>
            ))
          )}
        </Section>
      )}
      <ThemedText type="caption" themeColor="textSecondary" style={styles.note}>
        Every action is recorded with your username. Reports involving someone under 18 come first, then stalking or
        someone’s whereabouts: suspend when in doubt, then look closer. Hold an account after a CyberTipline report or a
        request from law enforcement.
      </ThemedText>
    </Screen>
  );
}

const REASON_LABELS: Record<string, string> = { child_safety: 'involves someone under 18' };

function reasonLine(r: ModReport): string {
  const when = new Date(r.created_at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  const parts = [`${REASON_LABELS[r.reason] ?? r.reason} · ${when}`, `from ${reporterLabel(r)}`];
  if (r.open_reports_on_target > 1) parts.push(`${r.open_reports_on_target} open on this person`);
  if (r.target_minor) parts.push('under 18');
  if (r.target_held_until)
    parts.push(`on hold until ${new Date(r.target_held_until).toLocaleDateString(undefined, { dateStyle: 'medium' })}`);
  if (r.target_suspended) parts.push('suspended');
  if (r.removed) parts.push('taken down');
  return parts.join(', ');
}

const styles = StyleSheet.create({
  views: { flexDirection: 'row', gap: Spacing.four, marginBottom: Spacing.two },
  view: { minHeight: 44, justifyContent: 'center' },
  row: { paddingVertical: Spacing.two, gap: Spacing.half },
  note: { marginTop: Spacing.three },
});
