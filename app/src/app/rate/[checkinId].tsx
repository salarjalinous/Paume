import { useLocalSearchParams, useRouter, type Href } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { MeterBar } from '@/components/ratings/meter-bar';
import { ThemedText } from '@/components/themed-text';
import { ChoiceRow } from '@/components/ui/choice-row';
import { Icon } from '@/components/ui/icon';
import { BrandFonts, Radius, Spacing } from '@/constants/theme';
import { useCourt } from '@/hooks/use-courts';
import { useTheme } from '@/hooks/use-theme';
import { useVenues } from '@/hooks/use-venues';
import { track } from '@/lib/analytics';
import { answeredCount } from '@/lib/analytics/props';
import { SURFACE_LABELS, type CourtSurface } from '@/lib/courts/types';
import { loadMyCourtRating, loadRatingForm, rateCourt } from '@/lib/ratings/api';
import {
  AMENITIES,
  AMENITY_LABELS,
  draftFromRating,
  LEAD_CHOICES,
  LEAD_LABELS,
  meterApplies,
  profileFromCourt,
  scaleMetersFor,
  toMetersPayload,
  WAIT_CHOICES,
  WAIT_LABELS,
  type Amenity,
  type LeadChoice,
  type RatingContext,
  type RatingDraft,
  type RatingProfile,
  type ScaleMeter,
  type WaitChoice,
} from '@/lib/ratings/meters';
import { formatRecency } from '@/lib/time/recency';
import { isNightAt } from '@/lib/time/sunset';
import { venueOf } from '@/lib/venues/venues';

/**
 * Rate a court after a verified check-in (docs/specs/ratings.md). Under ten seconds,
 * every question optional, only the questions that fit this venue type, its access and
 * the session. The server's `rating_form` says what the court is; it validates the answers
 * with the same matrix (`rating_meters_allowed`).
 */
export default function RateScreen() {
  const params = useLocalSearchParams<{
    checkinId: string;
    courtId?: string;
    at?: string;
    /** The surface the player picked on the check-in result, so it is not asked twice. */
    surface?: string;
  }>();
  const { checkinId, at, surface } = params;
  const router = useRouter();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const [form, setForm] = useState<RatingProfile | null>(null);
  // A rate nudge opens /rate/<check-in id> alone; the server's form names the court.
  const courtId = params.courtId ?? form?.courtId;
  const { court } = useCourt(courtId);
  const venues = useVenues(courtId ? [courtId] : []);
  useEffect(() => {
    if (!checkinId) return;
    let live = true;
    loadRatingForm(checkinId).then((p) => live && setForm(p));
    return () => {
      live = false;
    };
  }, [checkinId]);
  const [draft, setDraft] = useState<RatingDraft>(() =>
    surface && surface in SURFACE_LABELS ? { surfacePlayed: surface as CourtSurface } : {},
  );
  // The player's last rating of this same court fills the sheet in (only what describes the
  // court, never today's wait or wind), until they touch an answer.
  const [prefilledOn, setPrefilledOn] = useState<string | null>(null);
  const touched = useRef(false);
  useEffect(() => {
    if (!courtId) return;
    let live = true;
    loadMyCourtRating(courtId).then(
      (mine) => {
        if (!live || !mine.rating || mine.rating.courtId !== courtId) return;
        const previous = draftFromRating(mine.rating.meters);
        if (!previous.scales && !previous.amenities) return;
        if (touched.current) return;
        // Keep the surface picked on the check-in result; it describes today, not the court.
        setDraft((d) => (d.surfacePlayed ? { ...previous, surfacePlayed: d.surfacePlayed } : previous));
        setPrefilledOn(mine.rating.ratedOn);
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [courtId]);
  const profile: RatingProfile = useMemo(() => {
    if (form) return form;
    // No server form (offline or an older backend): the court and its venue's rows say enough.
    const venue = court ? venueOf(venues, court.id) : null;
    const row = venue?.rows.find((r) => r.id === court?.id);
    const surfaces = venue ? venue.rows.flatMap((r) => r.surfaces) : (court?.surfaces ?? []);
    return profileFromCourt(
      {
        indoor: court?.indoor ?? null,
        lit: court?.lit ?? null,
        access: court?.access ?? 'unknown',
        seasonOpenMd: row?.seasonOpenMd ?? court?.seasonOpenMd ?? null,
      },
      surfaces,
    );
  }, [form, court, venues]);
  const ctx: RatingContext = useMemo(() => {
    const when = at ? new Date(at) : new Date();
    return { profile, night: court ? isNightAt(when, court.location) : false, paid: draft.paid ?? null };
  }, [at, court, profile, draft.paid]);
  const meters = scaleMetersFor(ctx);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const edit = (f: (d: RatingDraft) => RatingDraft) => {
    touched.current = true;
    setDraft(f);
  };
  const setScale = (id: ScaleMeter['id'], v: number | null) =>
    edit((d) => ({ ...d, scales: { ...d.scales, [id]: v ?? undefined } }));
  const toggleAmenity = (a: Amenity) => edit((d) => ({ ...d, amenities: { ...d.amenities, [a]: !d.amenities?.[a] } }));
  const payload = toMetersPayload(draft, ctx);
  const lightingNote =
    profile.lit === true && !meterApplies('lighting', ctx) ? ' Lighting is asked after night sessions.' : '';

  /** Rating done or skipped: place the court in the player's list next (docs/specs/ranking.md). */
  const next = () =>
    courtId ? router.replace({ pathname: '/rank/[courtId]', params: { courtId } } as unknown as Href) : router.back();

  async function save() {
    if (!payload || !checkinId) return;
    setSaving(true);
    setMessage(null);
    const r = await rateCourt(checkinId, payload);
    setSaving(false);
    if (r.ok) {
      // Which questions were asked (the venue kind) and how many were answered; never the court or the answers.
      track('rating_submitted', { kind: profile.kind, answered: answeredCount(payload) });
      next();
    }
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
          {court
            ? at
              ? `How was ${court.name} today?`
              : `How was ${court.name}?`
            : at
              ? 'How was the court today?'
              : 'How was the court?'}
        </ThemedText>
        <ThemedText type="caption" themeColor="textSecondary">
          Every question is optional.{lightingNote}
        </ThemedText>
        {prefilledOn ? (
          <ThemedText type="caption" themeColor="textSecondary" testID="rate-prefilled">
            {/* A New York day; noon keeps "today" and "yesterday" right. */}
            {`Filled in from your rating ${formatRecency(`${prefilledOn}T12:00:00`)}. Change what was different today.`}
          </ThemedText>
        ) : null}

        {meterApplies('paid', ctx) ? (
          <View style={styles.group}>
            <ThemedText type="smallBold">Did you pay for court time?</ThemedText>
            <ChoiceRow<'yes' | 'no'>
              label="Did you pay for court time?"
              testID="rate-paid"
              options={[
                { id: 'yes', label: 'Yes' },
                { id: 'no', label: 'No, I was a guest' },
              ]}
              value={draft.paid === undefined ? null : draft.paid ? 'yes' : 'no'}
              onChange={(v) => edit((d) => ({ ...d, paid: v === null ? undefined : v === 'yes' }))}
            />
          </View>
        ) : null}

        {meterApplies('surface_played', ctx) ? (
          <View style={styles.group}>
            <ThemedText type="smallBold">Which surface did you play?</ThemedText>
            <ChoiceRow<CourtSurface>
              label="Which surface did you play?"
              testID="rate-surface-played"
              options={profile.surfaces.map((id) => ({ id, label: SURFACE_LABELS[id] }))}
              value={draft.surfacePlayed ?? null}
              onChange={(v) => edit((d) => ({ ...d, surfacePlayed: v ?? undefined }))}
            />
          </View>
        ) : null}

        {meterApplies('wait', ctx) ? (
          <View style={styles.group}>
            <ThemedText type="smallBold">Wait for a court</ThemedText>
            <ChoiceRow<WaitChoice>
              label="Wait for a court"
              testID="rate-wait"
              options={WAIT_CHOICES.map((id) => ({ id, label: WAIT_LABELS[id] }))}
              value={draft.wait ?? null}
              onChange={(v) => edit((d) => ({ ...d, wait: v ?? undefined }))}
            />
          </View>
        ) : null}

        {meterApplies('lead_time', ctx) ? (
          <View style={styles.group}>
            <ThemedText type="smallBold">How far ahead did you book?</ThemedText>
            <ChoiceRow<LeadChoice>
              label="How far ahead did you book?"
              testID="rate-lead"
              options={LEAD_CHOICES.map((id) => ({ id, label: LEAD_LABELS[id] }))}
              value={draft.lead ?? null}
              onChange={(v) => edit((d) => ({ ...d, lead: v ?? undefined }))}
            />
          </View>
        ) : null}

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
