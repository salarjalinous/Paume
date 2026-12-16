import { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { PrimaryButton } from '@/components/ui/button';
import { ChoiceRow } from '@/components/ui/choice-row';
import { Section } from '@/components/ui/section';
import { BrandFonts, Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import {
  dayWarning,
  DURATIONS,
  durationWarning,
  HIT_SAFETY_LINE,
  LEVEL_NOTE,
  LEVELS,
  NOTE_MAX,
  planDays,
  slotsForDay,
  SPOTS,
  timeRangeLabel,
  type HitLevel,
  type PlanCourtFacts,
} from '@/lib/hits/planner';

export type PlanValues = {
  startsAt: Date;
  durationMin: number;
  spots: number;
  level: HitLevel | null;
  note: string | null;
};

type Props = {
  courtName: string;
  /** Status, season and hours, when loaded; the planner warns from them and never blocks. */
  facts: PlanCourtFacts | null;
  now: Date;
  busy?: boolean;
  onSubmit(values: PlanValues): void;
};

const DURATION_OPTIONS = DURATIONS.map((d) => ({ id: String(d), label: d === 60 ? '1 hour' : d === 90 ? '1.5 hours' : '2 hours' }));
const SPOT_OPTIONS = SPOTS.map((n) => ({ id: String(n), label: n === 1 ? '1 player' : `${n} players` }));

/**
 * The planner (docs/specs/hits.md section 6): a day in the next 14, a start in 30 minute
 * steps inside the court's hours when known, how long, how many players, an optional level
 * and note. Warnings for a closed or out-of-season day never block: a closed Parks site can
 * have an open bubble, and listed hours can be wrong.
 */
export function PlanHitForm({ courtName, facts, now, busy = false, onSubmit }: Props) {
  const theme = useTheme();
  const days = useMemo(() => planDays(now), [now]);
  const [dayKey, setDayKey] = useState(days[0].key);
  const [slotMs, setSlotMs] = useState<number | null>(null);
  const [duration, setDuration] = useState(90);
  const [spots, setSpots] = useState(1);
  const [level, setLevel] = useState<HitLevel | null>(null);
  const [note, setNote] = useState('');

  const day = days.find((d) => d.key === dayKey) ?? days[0];
  const slots = slotsForDay(day, facts?.hours ?? null, now);
  const slot = slots.find((s) => s.startsAt.getTime() === slotMs) ?? null;
  const warning = facts ? dayWarning(facts, day) : null;
  const late = facts && slot ? durationWarning(facts, day, slot.minutes, duration) : null;

  return (
    <View testID="plan-form">
      <ThemedText type="title" accessibilityRole="header">
        Plan a hit
      </ThemedText>
      <ThemedText type="small" themeColor="textSecondary" testID="plan-court">
        {courtName}
      </ThemedText>

      <Section title="Day" rule={false} testID="plan-days">
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.dayRow}>
          {days.map((d) => (
            <Block
              key={d.key}
              label={d.label}
              on={d.key === day.key}
              testID={`plan-day-${d.key}`}
              onPress={() => {
                setDayKey(d.key);
                setSlotMs(null);
              }}
            />
          ))}
        </ScrollView>
        {warning ? (
          <ThemedText type="smallBold" style={styles.warning} testID="plan-day-warning">
            {warning}
          </ThemedText>
        ) : null}
      </Section>

      <Section title="Start" testID="plan-times">
        {slots.length ? (
          <View style={styles.grid} accessibilityRole="radiogroup" accessibilityLabel="Start time">
            {slots.map((s) => (
              <Block
                key={s.startsAt.getTime()}
                label={s.label}
                on={s.startsAt.getTime() === slotMs}
                testID={`plan-time-${s.minutes}`}
                onPress={() => setSlotMs(s.startsAt.getTime())}
                grid
              />
            ))}
          </View>
        ) : (
          <ThemedText type="small" themeColor="textSecondary" testID="plan-no-times">
            {day.key === days[0].key ? 'No start times left today. Pick another day.' : 'No listed hours that day.'}
          </ThemedText>
        )}
        {facts?.hours ? null : (
          <ThemedText type="caption" themeColor="textSecondary">
            Opening hours not confirmed, so times run 7:00 am to 10:00 pm.
          </ThemedText>
        )}
      </Section>

      <Section title="How long" testID="plan-duration">
        <ChoiceRow
          label="How long"
          testID="plan-duration-choice"
          options={DURATION_OPTIONS}
          value={String(duration)}
          onChange={(v) => v && setDuration(Number(v))}
        />
        {late ? (
          <ThemedText type="smallBold" style={styles.warning} testID="plan-late-warning">
            {late}
          </ThemedText>
        ) : null}
      </Section>

      <Section title="Players to invite" testID="plan-spots">
        <ChoiceRow
          label="Players to invite"
          testID="plan-spots-choice"
          options={SPOT_OPTIONS}
          value={String(spots)}
          onChange={(v) => v && setSpots(Number(v))}
        />
        <ThemedText type="caption" themeColor="textSecondary" style={styles.caption}>
          Besides you. One for singles, three for doubles.
        </ThemedText>
      </Section>

      <Section title="Level" testID="plan-level">
        <View style={styles.grid} accessibilityRole="radiogroup" accessibilityLabel="Level">
          <Block label="Any level" on={level === null} testID="plan-level-any" onPress={() => setLevel(null)} grid />
          {LEVELS.map((l) => (
            <Block
              key={l.id}
              label={l.label}
              on={level === l.id}
              testID={`plan-level-${l.id}`}
              onPress={() => setLevel(l.id)}
              grid
            />
          ))}
        </View>
        <ThemedText type="caption" themeColor="textSecondary" style={styles.caption} testID="plan-level-note">
          {LEVEL_NOTE}
        </ThemedText>
      </Section>

      <Section title="Note" testID="plan-note">
        <TextInput
          value={note}
          onChangeText={(t) => setNote(t.slice(0, NOTE_MAX))}
          placeholder="Optional: bring balls, court 4, warm up first"
          placeholderTextColor={theme.textSecondary}
          maxLength={NOTE_MAX}
          multiline
          accessibilityLabel="Note for the players who join"
          testID="plan-note-input"
          style={[styles.input, { color: theme.text, borderColor: theme.rule }]}
        />
        <ThemedText type="caption" themeColor="textSecondary" style={styles.caption}>
          Only players who say they&apos;re in see the note. {NOTE_MAX - note.length} characters left.
        </ThemedText>
      </Section>

      <View style={styles.submit}>
        {slot ? (
          <ThemedText type="small" testID="plan-summary">
            {timeRangeLabel(slot.startsAt, duration)}
          </ThemedText>
        ) : (
          <ThemedText type="small" themeColor="textSecondary" testID="plan-summary">
            Pick a start time.
          </ThemedText>
        )}
        <PrimaryButton
          label={busy ? 'Planning' : 'Plan and share the link'}
          testID="plan-submit"
          onPress={() => {
            if (!slot || busy) return;
            onSubmit({ startsAt: slot.startsAt, durationMin: duration, spots, level, note: note.trim() || null });
          }}
        />
        <ThemedText type="caption" themeColor="textSecondary">
          Anyone with the link sees the court, the time, the spots left and your username. It never appears on the
          court page or in friends&apos; activity.
        </ThemedText>
        <ThemedText type="caption" themeColor="textSecondary" testID="plan-safety">
          {HIT_SAFETY_LINE}
        </ThemedText>
      </View>
    </View>
  );
}

/** A flat choice block, never pill shaped; the chosen one fills with the text color. */
function Block({
  label,
  on,
  onPress,
  testID,
  grid = false,
}: {
  label: string;
  on: boolean;
  onPress: () => void;
  testID?: string;
  grid?: boolean;
}) {
  const theme = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityState={{ checked: on }}
      accessibilityLabel={label}
      testID={testID}
      style={[styles.block, grid && styles.gridBlock, { backgroundColor: on ? theme.text : theme.backgroundElement }]}>
      <ThemedText type="small" style={{ color: on ? theme.background : theme.text, fontSize: 13, textAlign: 'center' }}>
        {label}
      </ThemedText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  dayRow: { gap: 6 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  block: {
    minHeight: 44,
    minWidth: 76,
    borderRadius: Radius.control,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: Spacing.two,
  },
  gridBlock: { width: '23.5%', minWidth: 0 },
  warning: { marginTop: Spacing.two },
  caption: { marginTop: Spacing.two },
  input: {
    fontFamily: BrandFonts.ui,
    fontSize: 16,
    minHeight: 72,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: Radius.control,
    padding: Spacing.three,
    textAlignVertical: 'top',
  },
  submit: { marginTop: Spacing.five + Spacing.two, gap: Spacing.three },
});
