import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { ChoiceRow } from '@/components/ui/choice-row';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { loadSurfaceForm, setCheckinSurface, type SurfaceForm } from '@/lib/checkin/manage';
import { SURFACE_LABELS, type CourtSurface } from '@/lib/courts/types';

/**
 * "Which surface did you play?" under the stamp, only at a venue with more than one surface
 * family (hard outdoor courts and a clay bubble, or a club with both). The answer is what
 * Stadium and the check-in list count, so a mixed venue never counts for both surfaces.
 * Nothing shows when the server has no question (one surface, or offline).
 */
export function SurfaceQuestion({
  checkinId,
  onAnswer,
}: {
  checkinId: string | null;
  /** The surface picked, for the rate screen to start from. */
  onAnswer?(surface: CourtSurface | null): void;
}) {
  const theme = useTheme();
  const [form, setForm] = useState<SurfaceForm | null>(null);
  const [value, setValue] = useState<CourtSurface | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!checkinId) return;
    let alive = true;
    loadSurfaceForm(checkinId).then((f) => {
      if (!alive || !f) return;
      setForm(f);
      setValue(f.played);
    });
    return () => {
      alive = false;
    };
  }, [checkinId]);

  if (!checkinId || !form || form.choices.length < 2) return null;

  const pick = (s: CourtSurface | null) => {
    // Tapping the chosen block again clears the row on screen; the saved answer stays.
    if (!s) return;
    const before = value;
    setValue(s);
    setError(null);
    onAnswer?.(s);
    setCheckinSurface(checkinId, s).catch((e: unknown) => {
      setValue(before);
      onAnswer?.(before);
      setError(e instanceof Error ? e.message : 'That did not save.');
    });
  };

  return (
    <View style={[styles.box, { borderTopColor: theme.rule }]} testID="checkin-surface">
      <ThemedText type="smallBold">Which surface did you play?</ThemedText>
      <ChoiceRow<CourtSurface>
        label="Surface played"
        testID="checkin-surface-choice"
        options={form.choices.map((s) => ({ id: s, label: SURFACE_LABELS[s] }))}
        value={value}
        onChange={pick}
      />
      <ThemedText type="caption" themeColor="textSecondary">
        This venue has more than one surface. Stadium counts the one you played.
      </ThemedText>
      {error ? (
        <ThemedText type="small" themeColor="textSecondary" testID="checkin-surface-error">
          {error}
        </ThemedText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    gap: Spacing.two,
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: Spacing.three,
    marginTop: Spacing.two,
  },
});
