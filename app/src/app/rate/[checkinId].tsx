import { useLocalSearchParams, useRouter, type Href } from 'expo-router';
import { useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { MeterBar } from '@/components/ratings/meter-bar';
import { ThemedText } from '@/components/themed-text';
import { ChoiceRow } from '@/components/ui/choice-row';
import { Icon } from '@/components/ui/icon';
import { BrandFonts, Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { findCourt } from '@/lib/courts/cache';
import { rateCourt } from '@/lib/ratings/api';
import {
  AMENITIES,
  AMENITY_LABELS,
  meterApplies,
  scaleMetersFor,
  toMetersPayload,
  WAIT_CHOICES,
  WAIT_LABELS,
  type Amenity,
  type RatingContext,
  type RatingDraft,
  type ScaleMeter,
  type WaitChoice,
} from '@/lib/ratings/meters';
import { isNightAt } from '@/lib/time/sunset';

/**
 * Rate a court after a verified check-in (docs/specs/ratings.md). Under ten seconds,
 * every question optional, only the meters that fit this court and session.
 */
export default function RateScreen() {
  const { checkinId, courtId, at } = useLocalSearchParams<{ checkinId: string; courtId?: string; at?: string }>();
  const router = useRouter();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const court = courtId ? findCourt(courtId) : null;
  const ctx: RatingContext = useMemo(() => {
    const when = at ? new Date(at) : new Date();
    return {
      court: { indoor: court?.indoor ?? null, lit: court?.lit ?? null, access: court?.access ?? 'unknown' },
      night: court ? isNightAt(when, court.location) : false,
    };
  }, [at, court]);
  const meters = scaleMetersFor(ctx);
  const [draft, setDraft] = useState<RatingDraft>({});
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const setScale = (id: ScaleMeter['id'], v: number | null) =>
    setDraft((d) => ({ ...d, scales: { ...d.scales, [id]: v ?? undefined } }));
  const toggleAmenity = (a: Amenity) =>
    setDraft((d) => ({ ...d, amenities: { ...d.amenities, [a]: !d.amenities?.[a] } }));
  const payload = toMetersPayload(draft, ctx);
  const lightingNote = court?.lit && !meterApplies('lighting', ctx) ? ' Lighting is asked after night sessions.' : '';

  /** Rating done or skipped: place the court in the player's list next (docs/specs/ranking.md). */
  const next = () =>
    courtId ? router.replace({ pathname: '/rank/[courtId]', params: { courtId } } as unknown as Href) : router.back();

  async function save() {
    if (!payload || !checkinId) return;
    setSaving(true);
    setMessage(null);
    const r = await rateCourt(checkinId, payload);
    setSaving(false);
    if (r.ok) next();
    else setMessage(r.message);
  }

  return (
    <View style={[styles.flex, { backgroundColor: theme.background }]} testID="rate-screen">
      <ScrollView
        contentContainerStyle={[styles.content, { paddingTop: insets.top + Spacing.two, paddingBottom: 140 }]}
        keyboardShouldPersistTaps="handled">
        <View style={styles.topRow}>
          <View />
          <Pressable onPress={next} accessibilityRole="button" hitSlop={10} style={styles.skip} testID="rate-skip">
            <ThemedText type="smallBold" style={{ fontSize: 15 }}>
              Skip
            </ThemedText>
          </Pressable>
        </View>
        <ThemedText type="title" accessibilityRole="header" style={styles.title}>
          {court ? `How was ${court.name} today?` : 'How was the court today?'}
        </ThemedText>
        <ThemedText type="caption" themeColor="textSecondary">
          Every question is optional.{lightingNote}
        </ThemedText>

        <View style={styles.group}>
          <ThemedText type="smallBold">Wait for a court</ThemedText>
          <ChoiceRow<WaitChoice>
            label="Wait for a court"
            testID="rate-wait"
            options={WAIT_CHOICES.map((id) => ({ id, label: WAIT_LABELS[id] }))}
            value={draft.wait ?? null}
            onChange={(v) => setDraft((d) => ({ ...d, wait: v ?? undefined }))}
          />
        </View>

        <View style={styles.meters}>
          {meters.map((m) => (
            <View key={m.id} style={[styles.meterRow, { borderTopColor: theme.rule }]}>
              <MeterBar
                mode="input"
                label={m.label}
                value={draft.scales?.[m.id] ?? null}
                onChange={(v) => setScale(m.id, v)}
                low={m.low}
                high={m.high}
              />
            </View>
          ))}
        </View>

        <View style={[styles.group, styles.ruled, { borderTopColor: theme.rule }]}>
          <ThemedText type="smallBold">What&apos;s there</ThemedText>
          <View style={styles.amenities}>
            {AMENITIES.map((a) => {
              const on = draft.amenities?.[a] === true;
              return (
                <Pressable
                  key={a}
                  onPress={() => toggleAmenity(a)}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: on }}
                  testID={`rate-amenity-${a}`}
                  style={styles.amenity}>
                  <View
                    style={[
                      styles.box,
                      {
                        borderColor: on ? theme.accent : theme.drawing,
                        backgroundColor: on ? theme.accent : 'transparent',
                      },
                    ]}>
                    {on ? <Icon name="checkmark" size={12} color={theme.onAccent} /> : null}
                  </View>
                  <ThemedText type="small">{AMENITY_LABELS[a]}</ThemedText>
                </Pressable>
              );
            })}
          </View>
        </View>
        {message ? (
          <ThemedText type="caption" themeColor="textSecondary" testID="rate-message">
            {message}
          </ThemedText>
        ) : null}
      </ScrollView>

      <View
        style={[
          styles.bar,
          { paddingBottom: insets.bottom + Spacing.three, backgroundColor: theme.background, shadowColor: '#000' },
        ]}>
        <Pressable
          onPress={save}
          disabled={!payload || saving}
          accessibilityRole="button"
          accessibilityState={{ disabled: !payload || saving }}
          testID="rate-save"
          style={[styles.primary, { backgroundColor: theme.accent, opacity: !payload ? 0.45 : 1 }]}>
          {saving ? (
            <ActivityIndicator color={theme.onAccent} />
          ) : (
            <ThemedText style={[styles.buttonText, { color: theme.onAccent }]}>Save rating</ThemedText>
          )}
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { paddingHorizontal: Spacing.four - 4, gap: Spacing.three - 2 },
  topRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  skip: { minHeight: 44, justifyContent: 'center' },
  title: { fontSize: 27, lineHeight: 31 },
  group: { gap: Spacing.two },
  meters: {},
  meterRow: { borderTopWidth: StyleSheet.hairlineWidth },
  ruled: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: Spacing.three - 4 },
  amenities: { flexDirection: 'row', flexWrap: 'wrap' },
  amenity: { width: '50%', flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 40 },
  box: { width: 20, height: 20, borderRadius: 4, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  bar: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: Spacing.four - 4,
    paddingTop: Spacing.three - 2,
    shadowOpacity: 0.08,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: -6 },
    elevation: 8,
  },
  primary: { minHeight: 52, borderRadius: Radius.control, alignItems: 'center', justifyContent: 'center' },
  buttonText: { fontFamily: BrandFonts.uiSemiBold, fontSize: 16 },
});
