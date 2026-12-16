import { useMemo, useState } from "react";
import { Pressable, StyleSheet, TextInput, View } from "react-native";

import { ThemedText } from "@/components/themed-text";
import { PrimaryButton } from "@/components/ui/button";
import { ChoiceRow } from "@/components/ui/choice-row";
import { Section } from "@/components/ui/section";
import { BrandFonts, Radius, Spacing } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";
import {
  FIRST_YEAR,
  LOGGED_NOTE_MAX,
  monthName,
  monthValue,
  nowMonth,
  stepMonth,
} from "@/lib/logged/logged";

type When = "while" | "month";
const WHEN_OPTIONS: readonly { id: When; label: string }[] = [
  { id: "while", label: "A while ago" },
  { id: "month", label: "Pick a month" },
];

/**
 * "When did you play?" for a logged session (docs/specs/logged-sessions.md): "A while ago" by
 * default, or a month and year between January 1990 and this month (New York). An optional
 * note to self. Says plainly that a logged court earns nothing.
 */
export function LogSessionForm({
  courtName,
  now,
  busy = false,
  onSubmit,
}: {
  courtName: string;
  now: Date;
  busy?: boolean;
  onSubmit: (values: { playedOn: string | null; note: string | null }) => void;
}) {
  const theme = useTheme();
  const latest = useMemo(() => nowMonth(now), [now]);
  const [when, setWhen] = useState<When>("while");
  const [pick, setPick] = useState(latest);
  const [note, setNote] = useState("");
  const step = (delta: number) => setPick((p) => stepMonth(p, delta, now));
  const atStart = pick.year * 12 + pick.month - 1 <= FIRST_YEAR * 12;
  const atEnd = pick.year * 12 + pick.month >= latest.year * 12 + latest.month;
  const atStartYear = pick.year <= FIRST_YEAR;
  const atEndYear = pick.year >= latest.year;

  return (
    <View testID="log-form">
      <ThemedText type="title" accessibilityRole="header">
        Add a court you&apos;ve played
      </ThemedText>
      <ThemedText
        type="courtNameSmall"
        style={styles.court}
        testID="log-court-name"
      >
        {courtName}
      </ThemedText>

      <Section title="When did you play?" gap={Spacing.three} testID="log-when">
        <ChoiceRow
          label="When did you play?"
          options={WHEN_OPTIONS}
          value={when}
          onChange={(v) => setWhen(v ?? "while")}
          testID="log-when-choice"
        />
        {when === "month" ? (
          <View style={styles.steppers}>
            <Stepper
              label={monthName(pick.month)}
              earlier={() => step(-1)}
              later={() => step(1)}
              canEarlier={!atStart}
              canLater={!atEnd}
              unit="month"
              testID="log-month"
            />
            <Stepper
              label={String(pick.year)}
              earlier={() => step(-12)}
              later={() => step(12)}
              canEarlier={!atStartYear}
              canLater={!atEndYear}
              unit="year"
              testID="log-year"
            />
          </View>
        ) : null}
      </Section>

      <Section title="Note to self" gap={Spacing.two} testID="log-note">
        <TextInput
          value={note}
          onChangeText={setNote}
          maxLength={LOGGED_NOTE_MAX}
          placeholder="Optional, like who you played with"
          placeholderTextColor={theme.textSecondary}
          accessibilityLabel="Note to self about this session"
          style={[
            styles.input,
            { color: theme.text, backgroundColor: theme.backgroundElement },
          ]}
          testID="log-note-input"
        />
      </Section>

      <ThemedText
        type="caption"
        themeColor="textSecondary"
        style={styles.explain}
        testID="log-explain"
      >
        It goes in your Stadium as logged, not checked in. Only you see it.
        Logged courts earn no points and do not count toward your streak, goals,
        ratings or rankings. Check in next time you play for all of that.
      </ThemedText>

      <View style={styles.submit}>
        <PrimaryButton
          label={busy ? "Adding" : "Add to my Stadium"}
          onPress={() => {
            if (busy) return;
            onSubmit({
              playedOn: when === "month" ? monthValue(pick) : null,
              note: note.trim() ? note : null,
            });
          }}
          testID="log-submit"
        />
      </View>
    </View>
  );
}

function Stepper({
  label,
  earlier,
  later,
  canEarlier,
  canLater,
  unit,
  testID,
}: {
  label: string;
  earlier: () => void;
  later: () => void;
  canEarlier: boolean;
  canLater: boolean;
  unit: "month" | "year";
  testID: string;
}) {
  const theme = useTheme();
  const arrow = (
    text: string,
    on: boolean,
    press: () => void,
    a11y: string,
    id: string,
  ) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={a11y}
      accessibilityState={{ disabled: !on }}
      disabled={!on}
      onPress={press}
      hitSlop={8}
      testID={id}
      style={[
        styles.arrow,
        { backgroundColor: theme.backgroundElement, opacity: on ? 1 : 0.35 },
      ]}
    >
      <ThemedText type="smallBold">{text}</ThemedText>
    </Pressable>
  );
  return (
    <View style={styles.stepper} accessibilityLabel={`${unit}: ${label}`}>
      {arrow("‹", canEarlier, earlier, `Earlier ${unit}`, `${testID}-earlier`)}
      <ThemedText type="default" style={styles.stepLabel} testID={testID}>
        {label}
      </ThemedText>
      {arrow("›", canLater, later, `Later ${unit}`, `${testID}-later`)}
    </View>
  );
}

const styles = StyleSheet.create({
  court: { marginTop: Spacing.two },
  steppers: { gap: Spacing.two },
  stepper: { flexDirection: "row", alignItems: "center", gap: Spacing.three },
  stepLabel: { flex: 1, textAlign: "center" },
  arrow: {
    width: 44,
    height: 44,
    borderRadius: Radius.control,
    alignItems: "center",
    justifyContent: "center",
  },
  input: {
    minHeight: 44,
    borderRadius: Radius.control,
    paddingHorizontal: 12,
    fontFamily: BrandFonts.ui,
    fontSize: 15,
  },
  explain: { marginTop: Spacing.four },
  submit: { marginTop: Spacing.four },
});
