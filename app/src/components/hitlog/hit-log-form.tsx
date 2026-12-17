import { useState } from 'react';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';

import { GoalTick } from '@/components/goals/goal-list';
import { ThemedText } from '@/components/themed-text';
import { PrimaryButton, TextButton } from '@/components/ui/button';
import { ChoiceRow } from '@/components/ui/choice-row';
import { Section } from '@/components/ui/section';
import { BrandFonts, Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import {
  draftProblem,
  isFirstName,
  NAME_MAX,
  NOTES_MAX,
  partnerLimit,
  SCORE_MAX,
  type HitFormat,
  type HitLogDraft,
} from '@/lib/hitlog/hitlog';

const FORMATS: readonly { id: HitFormat; label: string }[] = [
  { id: 'singles', label: 'Singles' },
  { id: 'doubles', label: 'Doubles' },
];

/**
 * The hit log form (docs/specs/hit-log.md): singles or doubles, partners (friends who follow
 * you back, or a first name typed in), the score as text, a note. Every field is optional.
 * Says plainly that only the player sees it and that a tagged friend is never told.
 */
export function HitLogForm({
  title,
  courtLine,
  initial,
  friends,
  friendsAllowed = true,
  busy = false,
  canRemove = false,
  onSubmit,
  onRemove,
}: {
  title: string;
  /** "Sutton East, Dec 14". */
  courtLine: string;
  initial: HitLogDraft;
  /** Mutual friends who can be tagged; empty when there are none or social is not set up. */
  friends: readonly string[];
  /**
   * False for a teen: no friends to tag, so the friend picker is hidden and only first names can
   * be added (founder decision 2026-12-17; save_hit_log refuses tagged partners without Friends).
   */
  friendsAllowed?: boolean;
  busy?: boolean;
  canRemove?: boolean;
  onSubmit: (d: HitLogDraft) => void;
  onRemove?: () => void;
}) {
  const theme = useTheme();
  const [draft, setDraft] = useState<HitLogDraft>(initial);
  const [name, setName] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const count = draft.partners.length + draft.names.length;
  const full = count >= partnerLimit(draft.format);
  // Friends tagged before but no longer friends stay listed so they can be taken off.
  const friendRows = [...new Set([...friends, ...draft.partners])].sort();
  const set = (patch: Partial<HitLogDraft>) => {
    setProblem(null);
    setDraft((d) => ({ ...d, ...patch }));
  };

  const toggleFriend = (u: string) => {
    if (draft.partners.includes(u)) set({ partners: draft.partners.filter((p) => p !== u) });
    else if (!full) set({ partners: [...draft.partners, u] });
    else setProblem(draft.format === 'singles' ? 'Singles has one partner.' : 'Three other players at most.');
  };

  const addName = () => {
    const t = name.trim();
    if (!t) return;
    if (!isFirstName(t)) {
      setProblem('A first name, letters only.');
      return;
    }
    if (full) {
      setProblem(draft.format === 'singles' ? 'Singles has one partner.' : 'Three other players at most.');
      return;
    }
    set({ names: [...draft.names, t] });
    setName('');
  };

  const input = [styles.input, { color: theme.text, backgroundColor: theme.backgroundElement }];

  return (
    <View testID="hit-log-form">
      <ThemedText type="title" accessibilityRole="header">
        {title}
      </ThemedText>
      <ThemedText type="courtNameSmall" style={styles.court} testID="hit-log-court">
        {courtLine}
      </ThemedText>

      <Section title="Singles or doubles" rule={false} gap={Spacing.three} testID="hit-log-format">
        <ChoiceRow
          label="Singles or doubles"
          options={FORMATS}
          value={draft.format}
          onChange={(v) => set({ format: v })}
          testID="hit-log-format-choice"
        />
      </Section>

      <Section title="Played with" gap={Spacing.two} testID="hit-log-partners">
        {!friendsAllowed ? null : friendRows.length ? (
          friendRows.map((u) => {
            const on = draft.partners.includes(u);
            return (
              <Pressable
                key={u}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: on }}
                accessibilityLabel={`Played with ${u}`}
                onPress={() => toggleFriend(u)}
                style={[styles.friend, { borderBottomColor: theme.rule }]}
                testID={`hit-log-friend-${u}`}>
                <View style={styles.mark}>{on ? <GoalTick /> : null}</View>
                <ThemedText type="small" style={styles.flex}>
                  {u}
                </ThemedText>
              </Pressable>
            );
          })
        ) : (
          <ThemedText type="caption" themeColor="textSecondary" testID="hit-log-no-friends">
            Friends who follow you back show here. Anyone else, add by first name.
          </ThemedText>
        )}
        {draft.names.map((n, i) => (
          <View key={`${n}-${i}`} style={[styles.friend, { borderBottomColor: theme.rule }]}>
            <View style={styles.mark}>
              <GoalTick />
            </View>
            <ThemedText type="small" style={styles.flex}>
              {n}
            </ThemedText>
            <TextButton
              label="Remove"
              accessibilityLabel={`Remove ${n}`}
              onPress={() => set({ names: draft.names.filter((_, j) => j !== i) })}
              testID={`hit-log-name-remove-${i}`}
            />
          </View>
        ))}
        <View style={styles.addRow}>
          <TextInput
            value={name}
            onChangeText={setName}
            maxLength={NAME_MAX}
            placeholder="A first name"
            placeholderTextColor={theme.textSecondary}
            autoCapitalize="words"
            autoCorrect={false}
            returnKeyType="done"
            onSubmitEditing={addName}
            accessibilityLabel="Partner's first name"
            style={[input, styles.flex]}
            testID="hit-log-name-input"
          />
          <TextButton label="Add" accessibilityLabel="Add this name" onPress={addName} testID="hit-log-name-add" />
        </View>
      </Section>

      <Section title="Score" gap={Spacing.two} testID="hit-log-score">
        <TextInput
          value={draft.score}
          onChangeText={(score) => set({ score })}
          maxLength={SCORE_MAX}
          placeholder="Optional, like 6-4, 3-6, 10-8"
          placeholderTextColor={theme.textSecondary}
          autoCorrect={false}
          accessibilityLabel="Score"
          style={input}
          testID="hit-log-score-input"
        />
      </Section>

      <Section title="Notes" gap={Spacing.two} testID="hit-log-notes">
        <TextInput
          value={draft.notes}
          onChangeText={(notes) => set({ notes })}
          maxLength={NOTES_MAX}
          multiline
          placeholder="Optional, like what worked on serve"
          placeholderTextColor={theme.textSecondary}
          accessibilityLabel="Notes about this session"
          style={[input, styles.notes]}
          testID="hit-log-notes-input"
        />
      </Section>

      <ThemedText type="caption" themeColor="textSecondary" style={styles.explain} testID="hit-log-explain">
        Only you see your hit log. Friends you add are never told and never see it. It earns no points.
      </ThemedText>

      {problem ? (
        <ThemedText type="small" style={styles.problem} accessibilityLiveRegion="polite" testID="hit-log-problem">
          {problem}
        </ThemedText>
      ) : null}

      <View style={styles.submit}>
        <PrimaryButton
          label={busy ? 'Saving' : 'Save'}
          onPress={() => {
            if (busy) return;
            const p = draftProblem(draft);
            if (p) {
              setProblem(p);
              return;
            }
            onSubmit(draft);
          }}
          testID="hit-log-save"
        />
        {canRemove && onRemove ? (
          <View style={styles.center}>
            <TextButton label="Remove from hit log" onPress={onRemove} testID="hit-log-remove" />
          </View>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  court: { marginTop: Spacing.two },
  flex: { flex: 1 },
  friend: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three,
    minHeight: 44,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  mark: { width: 22, alignItems: 'center' },
  addRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.three, marginTop: Spacing.one },
  input: {
    minHeight: 44,
    borderRadius: Radius.control,
    paddingHorizontal: 12,
    fontFamily: BrandFonts.ui,
    fontSize: 15,
  },
  notes: { minHeight: 96, paddingTop: 12, textAlignVertical: 'top' },
  explain: { marginTop: Spacing.four },
  problem: { marginTop: Spacing.three },
  submit: { marginTop: Spacing.four, gap: Spacing.two },
  center: { alignItems: 'center' },
});
